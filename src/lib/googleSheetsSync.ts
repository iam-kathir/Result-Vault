import { GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup } from 'firebase/auth';
import { auth } from './firebase';
import { fetchWithTimeout } from './fetchWithTimeout';
import {
  buildAllRevisionsTable,
  buildFinalResultsTable,
  ExportDataset,
  filterDatasetForExport,
} from './exportService';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

// Strict in-memory token cache — NEVER persisted to localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;

export function clearSheetsAccessToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
}

export function hasActiveSheetsToken(): boolean {
  return Boolean(cachedAccessToken && Date.now() < cachedTokenExpiresAt);
}

/**
 * Extracts a Google Spreadsheet ID from either a raw ID or a full Google Sheets URL.
 */
export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
  if (urlMatch) return urlMatch[1];
  return /^[a-zA-Z0-9_-]{15,}$/.test(trimmed) ? trimmed : '';
}

/**
 * Requests incremental Google Sheets authorization strictly for the current admin action.
 * Students signing into the main portal never see this permission prompt.
 */
export async function requestSheetsAccessToken(forcePrompt = false): Promise<string> {
  if (!forcePrompt && cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }

  const provider = new GoogleAuthProvider();
  provider.addScope(SHEETS_SCOPE);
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
    throw new Error('Google Sheets access was not granted. Please approve the Google Sheets prompt and retry.');
  }

  cachedAccessToken = accessToken;
  // Google OAuth access tokens typically expire after 60 minutes; refresh safely at 50 min.
  cachedTokenExpiresAt = Date.now() + 50 * 60 * 1000;
  return accessToken;
}

interface SheetTabPayload {
  title: string;
  headers: string[];
  rows: string[][];
}

function toRawStringMatrix(headers: string[], rows: Array<Array<unknown>>): string[][] {
  return [
    headers.map((h) => String(h ?? '')),
    ...rows.map((r) =>
      r.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
    ),
  ];
}

export function buildSheetsTabPayloads(
  dataset: ExportDataset,
  includeSynthetic = false
): SheetTabPayload[] {
  const filtered = filterDatasetForExport(dataset, includeSynthetic);
  const finalTable = buildFinalResultsTable(filtered.derivedRows, filtered.subjectMaster);
  const allRevisionsTable = buildAllRevisionsTable(filtered);

  return [
    {
      title: 'Final_Results',
      headers: finalTable.headers,
      rows: finalTable.rows,
    },
    {
      title: 'All_Revisions',
      headers: allRevisionsTable.headers,
      rows: allRevisionsTable.rows,
    },
    {
      title: 'Roster',
      headers: [
        'Register_Number_Text',
        'Official_Name',
        'College_Email_Lowercase',
        'Google_Linked',
        'Active',
        'Identity_Status',
        'Register_Format_Exception',
        'Exception_Reason',
        'Is_Synthetic_Sample',
      ],
      rows: filtered.roster.map((r) => [
        r.registerNumberText,
        r.officialName,
        r.collegeEmailLowercase,
        r.googleSub ? 'LINKED' : 'UNLINKED',
        String(r.active),
        r.identityStatus,
        String(r.registerFormatException),
        r.exceptionReason,
        r.isSyntheticSample ? 'TRUE' : 'FALSE',
      ]),
    },
    {
      title: 'OCR_Audit',
      headers: [
        'Submission_ID',
        'Register_Number_Text',
        'Field_Key',
        'Course_Code',
        'Original_OCR_Value',
        'Normalized_OCR_Value',
        'Final_Verified_Value',
        'Was_Corrected',
        'Confidence',
        'Extraction_Method',
        'Review_State',
      ],
      rows: filtered.audits.map((a) => [
        a.submissionId,
        a.registerNumberText,
        a.fieldKey,
        a.courseCode,
        a.originalOcrValue,
        a.normalizedOcrValue,
        a.finalVerifiedValue,
        String(a.wasCorrected),
        a.confidence,
        a.extractionMethod,
        a.reviewState,
      ]),
    },
    {
      title: 'Admin_Corrections',
      headers: [
        'Correction_ID',
        'Old_Submission_ID',
        'New_Submission_ID',
        'Register_Number_Text',
        'Field_Key',
        'Previous_Value',
        'Corrected_Value',
        'Reason',
        'Admin_Email',
        'Created_At_UTC',
      ],
      rows: filtered.corrections.map((c) => [
        c.correctionId,
        c.oldSubmissionId,
        c.newSubmissionId,
        c.registerNumberText,
        c.fieldKey,
        c.previousValue,
        c.correctedValue,
        c.reason,
        c.adminEmail,
        c.createdAtUtc?.toISOString() || '',
      ]),
    },
  ];
}

async function parseSheetsError(res: Response): Promise<string> {
  if (res.status === 401) {
    clearSheetsAccessToken();
    return 'Google Sheets session expired. Click sync again to reconnect.';
  }
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    const msg = body?.error?.message || `HTTP ${res.status}`;
    if (res.status === 403) {
      clearSheetsAccessToken();
      return `Access denied by Google Sheets (${msg}). Confirm you have edit permission on this spreadsheet and retry.`;
    }
    if (res.status === 404) {
      return 'Spreadsheet not found. Verify the Spreadsheet ID or URL and ensure your account can access it.';
    }
    if (res.status === 429) {
      return 'Google Sheets rate limit reached. Wait a moment and try syncing again.';
    }
    return `Google Sheets API error: ${msg}`;
  } catch {
    return `Google Sheets request failed (HTTP ${res.status}).`;
  }
}

export interface SheetsSyncMetadata {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  existingTabs: string[];
  existingTabRowCounts: Record<string, number>;
}

export interface SheetsSyncResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  syncedAtIso: string;
  includeSynthetic: boolean;
  tabCounts: Array<{ title: string; rows: number }>;
}

/**
 * Fetches spreadsheet metadata (title + existing tabs) without mutating anything.
 */
export async function fetchSpreadsheetMetadata(
  spreadsheetIdInput: string,
  accessToken: string
): Promise<SheetsSyncMetadata> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdInput);
  if (!spreadsheetId) {
    throw new Error('Enter a valid Google Spreadsheet ID or full Google Sheets URL.');
  }
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(title,gridProperties.rowCount)`;
  const res = await fetchWithTimeout(
    url,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    { serviceLabel: 'Google Sheets' }
  );
  if (!res.ok) {
    throw new Error(await parseSheetsError(res));
  }
  const meta = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string; gridProperties?: { rowCount?: number } } }>;
  };
  const existingTabRowCounts: Record<string, number> = {};
  const existingTabs: string[] = [];
  for (const s of meta.sheets || []) {
    const t = s.properties?.title || '';
    if (!t) continue;
    existingTabs.push(t);
    existingTabRowCounts[t] = s.properties?.gridProperties?.rowCount ?? 0;
  }
  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetUrl: meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
    title: meta.properties?.title || spreadsheetId,
    existingTabs,
    existingTabRowCounts,
  };
}

/**
 * Synchronizes all 5 portal tabs into an existing Google Spreadsheet using RAW input
 * so 16-digit register numbers and IDs stay exact strings with formula injection neutralized.
 */
export async function syncDatasetToExistingSpreadsheet(params: {
  spreadsheetId: string;
  dataset: ExportDataset;
  includeSynthetic?: boolean;
}): Promise<SheetsSyncResult> {
  const includeSynthetic = Boolean(params.includeSynthetic);
  const spreadsheetId = extractSpreadsheetId(params.spreadsheetId);
  if (!spreadsheetId) {
    throw new Error('Enter a valid Google Spreadsheet ID or full Google Sheets URL.');
  }

  const token = await requestSheetsAccessToken(false);
  const meta = await fetchSpreadsheetMetadata(spreadsheetId, token);
  const tabs = buildSheetsTabPayloads(params.dataset, includeSynthetic);

  // Create any missing target tabs without deleting unrelated user tabs
  const missingTabs = tabs.filter((t) => !meta.existingTabs.includes(t.title));
  if (missingTabs.length > 0) {
    const createRes = await fetchWithTimeout(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: missingTabs.map((t) => ({
            addSheet: {
              properties: {
                title: t.title,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          })),
        }),
      },
      { serviceLabel: 'Google Sheets' }
    );
    if (!createRes.ok) {
      throw new Error(await parseSheetsError(createRes));
    }
  }

  // Write fresh values FIRST using RAW so a failed write never leaves existing tabs wiped blank
  const valueRes = await fetchWithTimeout(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: tabs.map((t) => ({
          range: `'${t.title}'!A1`,
          values: toRawStringMatrix(t.headers, t.rows),
        })),
      }),
    },
    { serviceLabel: 'Google Sheets', timeoutMs: 25000 }
  );
  if (!valueRes.ok) {
    throw new Error(await parseSheetsError(valueRes));
  }

  // Only after the write succeeds, clear any trailing stale rows below the new data
  const trailingClearRanges: string[] = [];
  for (const t of tabs) {
    const existingRows = meta.existingTabRowCounts[t.title] || 0;
    const writtenRows = t.rows.length + 1; // header + data rows
    if (existingRows > writtenRows) {
      trailingClearRanges.push(`'${t.title}'!${writtenRows + 1}:${existingRows}`);
    }
  }
  if (trailingClearRanges.length > 0) {
    const clearRes = await fetchWithTimeout(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ranges: trailingClearRanges,
        }),
      },
      { serviceLabel: 'Google Sheets' }
    );
    if (!clearRes.ok) {
      throw new Error(await parseSheetsError(clearRes));
    }
  }

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetUrl: meta.spreadsheetUrl,
    title: meta.title,
    syncedAtIso: new Date().toISOString(),
    includeSynthetic,
    tabCounts: tabs.map((t) => ({ title: t.title, rows: t.rows.length })),
  };
}

/**
 * Creates a brand-new Google Spreadsheet with all 5 structured tabs and syncs the dataset immediately.
 */
export async function createAndSyncNewSpreadsheet(params: {
  title: string;
  dataset: ExportDataset;
  includeSynthetic?: boolean;
}): Promise<SheetsSyncResult> {
  const includeSynthetic = Boolean(params.includeSynthetic);
  const token = await requestSheetsAccessToken(false);
  const tabs = buildSheetsTabPayloads(params.dataset, includeSynthetic);

  const createRes = await fetchWithTimeout(
    SHEETS_API_BASE,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: params.title.trim() || 'Academic Provisional Results' },
        sheets: tabs.map((t, index) => ({
          properties: {
            title: t.title,
            index,
            gridProperties: { frozenRowCount: 1 },
          },
        })),
      }),
    },
    { serviceLabel: 'Google Sheets' }
  );
  if (!createRes.ok) {
    throw new Error(await parseSheetsError(createRes));
  }

  const created = (await createRes.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
  };

  const valueRes = await fetchWithTimeout(
    `${SHEETS_API_BASE}/${encodeURIComponent(created.spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: tabs.map((t) => ({
          range: `'${t.title}'!A1`,
          values: toRawStringMatrix(t.headers, t.rows),
        })),
      }),
    },
    { serviceLabel: 'Google Sheets', timeoutMs: 25000 }
  );
  if (!valueRes.ok) {
    throw new Error(await parseSheetsError(valueRes));
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl: created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    title: created.properties?.title || params.title,
    syncedAtIso: new Date().toISOString(),
    includeSynthetic,
    tabCounts: tabs.map((t) => ({ title: t.title, rows: t.rows.length })),
  };
}
