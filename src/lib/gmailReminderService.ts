import { GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup } from 'firebase/auth';
import { auth } from './firebase';
import { fetchWithTimeout } from './fetchWithTimeout';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

// Strict in-memory token cache — NEVER persisted to localStorage or sessionStorage.
let cachedGmailToken: string | null = null;
let cachedGmailExpiresAt = 0;

export function clearGmailAccessToken(): void {
  cachedGmailToken = null;
  cachedGmailExpiresAt = 0;
}

export function hasActiveGmailToken(): boolean {
  return Boolean(cachedGmailToken && Date.now() < cachedGmailExpiresAt);
}

/**
 * Requests incremental Gmail sending authorization for the admin only,
 * preserving the existing Google Sheets scope on the same Google account.
 */
export async function requestGmailSendToken(forcePrompt = false): Promise<string> {
  if (!forcePrompt && cachedGmailToken && Date.now() < cachedGmailExpiresAt) {
    return cachedGmailToken;
  }

  const provider = new GoogleAuthProvider();
  provider.addScope(SHEETS_SCOPE);
  provider.addScope(GMAIL_SEND_SCOPE);
  provider.setCustomParameters({
    include_granted_scopes: 'true',
    login_hint: auth.currentUser?.email || '',
    prompt: forcePrompt ? 'consent' : 'select_account',
  });

  const result = auth.currentUser
    ? await reauthenticateWithPopup(auth.currentUser, provider)
    : await signInWithPopup(auth, provider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Gmail permission was not granted. Approve the Gmail prompt and retry.');
  }

  cachedGmailToken = accessToken;
  // Refresh safely at 50 minutes.
  cachedGmailExpiresAt = Date.now() + 50 * 60 * 1000;
  return accessToken;
}

/**
 * Validates that an editable application link uses http:// or https:// so emails always contain a safe clickable URL.
 */
export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildHtmlEmailBody(plainText: string): string {
  const urlPattern = /https?:\/\/[^\s<>]+/gi;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = urlPattern.exec(plainText)) !== null) {
    result += escapeHtml(plainText.slice(lastIndex, match.index));
    const rawUrl = match[0].replace(/[.,;:!?)]+$/, '');
    const trailing = match[0].slice(rawUrl.length);
    if (isValidHttpUrl(rawUrl)) {
      const safeHref = escapeHtml(rawUrl);
      result += `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#0b57d0;text-decoration:underline;font-weight:600;">${safeHref}</a>`;
    } else {
      result += escapeHtml(rawUrl);
    }
    if (trailing) result += escapeHtml(trailing);
    lastIndex = match.index + match[0].length;
  }
  result += escapeHtml(plainText.slice(lastIndex));

  const htmlLines = result.replace(/\r?\n/g, '<br>');
  return `<!DOCTYPE html><html><body style="margin:0;padding:12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111827;">${htmlLines}</body></html>`;
}

function sanitizeHeader(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim();
}

function encodeBase64UrlUtf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeSubjectRfc2047(subject: string): string {
  const clean = sanitizeHeader(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export async function sendPersonalizedGmail(params: {
  to: string;
  subject: string;
  body: string;
  accessToken: string;
}): Promise<{ id: string }> {
  const recipient = sanitizeHeader(params.to);
  if (!recipient || !recipient.includes('@')) {
    throw new Error(`Invalid recipient email: ${params.to}`);
  }

  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const boundary = `rv_boundary_${randomPart}`;
  const plainPart = params.body.replace(/\r?\n/g, '\r\n');
  const htmlPart = buildHtmlEmailBody(params.body);

  const mime = [
    `To: ${recipient}`,
    `Subject: ${encodeSubjectRfc2047(params.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    plainPart,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    htmlPart,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetchWithTimeout(
    GMAIL_SEND_ENDPOINT,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        raw: encodeBase64UrlUtf8(mime),
      }),
    },
    { serviceLabel: 'Gmail' }
  );

  if (res.status === 401 || res.status === 403) {
    clearGmailAccessToken();
    throw new Error('Gmail authorization expired or missing. Please reconnect Gmail and try again.');
  }

  if (res.status === 429) {
    throw new Error('Gmail sending rate limit reached. Wait a moment and retry remaining emails.');
  }

  if (!res.ok) {
    let errText = `Gmail API error (${res.status})`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) errText = json.error.message;
    } catch {
      // keep fallback message
    }
    throw new Error(errText);
  }

  const data = (await res.json()) as { id?: string };
  return { id: data.id || 'sent' };
}
