import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '';
export const db = getFirestore(app, FIREBASE_DATABASE_ID);
export const FIREBASE_AUTH_DOMAIN = firebaseConfig.authDomain || '';

let resolvedAuth: Auth;
try {
  // Ordered fallback prevents auth boot failures on iOS Safari Private Browsing,
  // Apple Lockdown Mode, and strict in-app WebViews that block IndexedDB/localStorage.
  resolvedAuth = initializeAuth(app, {
    persistence: [
      indexedDBLocalPersistence,
      browserLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence,
    ],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
} catch {
  resolvedAuth = getAuth(app);
}
export const auth = resolvedAuth;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code?: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function extractRawErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code.toLowerCase();
  }
  return '';
}

function extractRawErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  // Unwrap JSON produced by handleFirestoreError so UI displays readable details
  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) return parsed.error;
    } catch {
      // fall through
    }
  }
  return raw;
}

export function isQuotaExceededError(error: unknown): boolean {
  const msg = extractRawErrorMessage(error).toLowerCase();
  return msg.includes('quota exceeded') || msg.includes('free daily');
}

export function isTransientFirestoreError(error: unknown): boolean {
  const code = extractRawErrorCode(error);
  if (
    code === 'unavailable' ||
    code === 'aborted' ||
    code === 'deadline-exceeded' ||
    code === 'resource-exhausted' ||
    code === 'internal' ||
    code === 'unknown'
  ) {
    return !isQuotaExceededError(error);
  }
  const lower = extractRawErrorMessage(error).toLowerCase();
  if (isQuotaExceededError(error)) return false;
  return (
    lower.includes('unavailable') ||
    lower.includes('deadline-exceeded') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('network') ||
    lower.includes('aborted') ||
    lower.includes('failed to fetch') ||
    lower.includes('client is offline') ||
    lower.includes('connection reset')
  );
}

export function getQuotaUpgradeUrl(): string {
  if (!FIREBASE_PROJECT_ID || !FIREBASE_DATABASE_ID) return '';
  return `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIREBASE_DATABASE_ID}/data?openUpgradeDialog=true`;
}

export function getFirestoreErrorMessage(error: unknown, fallback = 'Database request failed. Please try again.'): string {
  const code = extractRawErrorCode(error);
  const msg = extractRawErrorMessage(error);
  const lower = msg.toLowerCase();

  if (isQuotaExceededError(error)) {
    const upgradeUrl = getQuotaUpgradeUrl();
    return upgradeUrl
      ? `Daily database free-tier quota exceeded. Quota resets at midnight Pacific, or upgrade here: ${upgradeUrl}`
      : 'Daily database free-tier quota exceeded. Quota resets at midnight Pacific.';
  }
  if (code === 'permission-denied' || lower.includes('permission_denied') || lower.includes('missing or insufficient permissions')) {
    return 'Access denied by database security rules. Confirm you are signed in with the right verified account and refresh the page.';
  }
  if (lower.includes('client is offline') || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return 'You appear to be offline. Check your Wi-Fi or mobile data and tap Retry.';
  }
  if (code === 'unavailable' || lower.includes('unavailable') || lower.includes('failed to fetch')) {
    return 'Cloud database is temporarily unreachable. Check your connection (or disable strict VPN/firewall filters) and retry.';
  }
  if (code === 'deadline-exceeded' || lower.includes('timeout') || lower.includes('timed out')) {
    return 'Database request timed out on a slow connection. Please retry in a moment.';
  }
  if (code === 'aborted' || lower.includes('aborted')) {
    return 'Another update happened at the same time. Please refresh and try again.';
  }
  if (code === 'resource-exhausted' || lower.includes('resource-exhausted')) {
    return 'Too many database requests at once. Wait a few seconds and retry.';
  }
  if (code === 'failed-precondition' || lower.includes('requires an index')) {
    return 'Database query is missing a required index or precondition. Contact the administrator.';
  }
  return msg || fallback;
}

export interface ConnectionProbeResult {
  ok: boolean;
  latencyMs?: number;
  reason?: 'offline' | 'timeout' | 'permission-denied' | 'unavailable' | 'quota' | 'error';
  message?: string;
}

/**
 * Verifies live server reachability against the already-public non-PII wish_sparks doc.
 * Uses getDocFromServer so cached offline reads never mask a broken connection.
 */
export async function testFirestoreConnection(timeoutMs = 8000): Promise<ConnectionProbeResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      reason: 'offline',
      message: 'No internet connection detected. Check Wi-Fi or mobile data to sync with Result Vault.',
    };
  }

  const startedAt = Date.now();
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error('Connection probe timed out'));
      }, timeoutMs);
    });
    await Promise.race([
      getDocFromServer(doc(db, 'public_stats', 'wish_sparks')),
      timeoutPromise,
    ]);
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (err) {
    const code = extractRawErrorCode(err);
    const lower = extractRawErrorMessage(err).toLowerCase();
    if (isQuotaExceededError(err)) {
      return {
        ok: false,
        reason: 'quota',
        message: getFirestoreErrorMessage(err),
      };
    }
    if (lower.includes('timed out')) {
      return {
        ok: false,
        reason: 'timeout',
        message: 'Could not reach the cloud database in time. Your network may be slow or filtering Google Cloud.',
      };
    }
    if (code === 'permission-denied' || lower.includes('permission_denied')) {
      return {
        ok: false,
        reason: 'permission-denied',
        message: 'Cloud database rejected the connection check. Rules may need updating.',
      };
    }
    if (
      code === 'unavailable' ||
      lower.includes('client is offline') ||
      lower.includes('failed to fetch') ||
      lower.includes('network')
    ) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Cloud database is temporarily unreachable. Check your network or VPN and retry.',
      };
    }
    return {
      ok: false,
      reason: 'error',
      message: getFirestoreErrorMessage(err, 'Could not connect to the cloud database.'),
    };
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code = extractRawErrorCode(error) || undefined;
  const errInfo: FirestoreErrorInfo = {
    error: extractRawErrorMessage(error),
    code,
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
