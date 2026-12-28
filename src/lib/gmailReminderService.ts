import { GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup } from 'firebase/auth';
import { auth } from './firebase';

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
 * Detects URLs, domains, or app brand names so admins can keep reminder emails
 * strictly personal and holiday-themed with zero website links.
 */
export function detectLinkOrSiteName(text: string): string | null {
  if (/https?:\/\/|www\./i.test(text)) return 'Contains a website URL';
  if (/\.(app|com|edu|in|org|net|io)\b/i.test(text.replace(/@cit\.edu\.in/gi, ''))) {
    return 'Contains a website domain name';
  }
  if (/result\s*vault/i.test(text)) return 'Contains the portal brand name ("Result Vault")';
  return null;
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

  const mime = [
    `To: ${recipient}`,
    `Subject: ${encodeSubjectRfc2047(params.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.body.replace(/\r?\n/g, '\r\n'),
  ].join('\r\n');

  const res = await fetch(GMAIL_SEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw: encodeBase64UrlUtf8(mime),
    }),
  });

  if (res.status === 401 || res.status === 403) {
    clearGmailAccessToken();
    throw new Error('Gmail authorization expired or missing. Please reconnect Gmail and try again.');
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
