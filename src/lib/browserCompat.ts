/**
 * Cross-browser & Apple iOS/iPadOS compatibility utilities.
 * Helps hardened browsers, Safari Private Browsing, Lockdown Mode, and
 * in-app WebViews (Gmail, WhatsApp, Instagram, etc.) open and sign in reliably.
 */

export interface BrowserEnvironment {
  isAppleMobile: boolean;
  isSafari: boolean;
  isInAppBrowser: boolean;
  inAppName: string | null;
  shouldPreferRedirectFallback: boolean;
}

export function detectBrowserEnvironment(): BrowserEnvironment {
  if (typeof navigator === 'undefined') {
    return {
      isAppleMobile: false,
      isSafari: false,
      isInAppBrowser: false,
      inAppName: null,
      shouldPreferRedirectFallback: false,
    };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  // Detect iPhone, iPad, iPod, plus iPadOS 13+ reporting as MacIntel with touch support
  const isAppleMobile =
    /iPad|iPhone|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);

  const isSafari =
    /Safari/i.test(ua) &&
    !/Chrome|CriOS|Chromium|Edg|EdgiOS|FxiOS|Firefox|OPR|OPiOS|Brave/i.test(ua);

  // Detect embedded in-app browsers that frequently block Google OAuth popups
  let inAppName: string | null = null;
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) inAppName = 'Facebook';
  else if (/Instagram/i.test(ua)) inAppName = 'Instagram';
  else if (/WhatsApp/i.test(ua)) inAppName = 'WhatsApp';
  else if (/Telegram/i.test(ua)) inAppName = 'Telegram';
  else if (/Line\//i.test(ua)) inAppName = 'Line';
  else if (/LinkedInApp/i.test(ua)) inAppName = 'LinkedIn';
  else if (/Snapchat/i.test(ua)) inAppName = 'Snapchat';
  else if (/Twitter|X-Client/i.test(ua)) inAppName = 'X';
  else if (/GSA\//i.test(ua) || /GoogleApp/i.test(ua)) inAppName = 'Google / Gmail app';
  else if (/MicroMessenger/i.test(ua)) inAppName = 'WeChat';
  else if (isAppleMobile && /AppleWebKit/i.test(ua) && !/Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua)) {
    inAppName = 'an in-app browser';
  } else if (/; wv\)/i.test(ua) && /Android/i.test(ua)) {
    inAppName = 'an in-app browser';
  }

  const isInAppBrowser = inAppName !== null;
  return {
    isAppleMobile,
    isSafari,
    isInAppBrowser,
    inAppName,
    shouldPreferRedirectFallback: isInAppBrowser || isAppleMobile,
  };
}

export function prefersReducedMotionSafe(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function isTemporaryPreviewUrl(rawUrlOrHost: string): boolean {
  const trimmed = (rawUrlOrHost || '').trim();
  if (!trimmed) return false;
  let hostname = trimmed.toLowerCase();
  try {
    if (trimmed.includes('://')) {
      hostname = new URL(trimmed).hostname.toLowerCase();
    } else {
      hostname = trimmed.split('/')[0].split(':')[0].toLowerCase();
    }
  } catch {
    hostname = trimmed.toLowerCase();
  }
  return (
    hostname.startsWith('ais-dev-') ||
    hostname.startsWith('ais-pre-') ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1'
  );
}

/**
 * Returns true only when the app is served from the same Firebase Hosting origin
 * that hosts /__/auth/handler (matching authDomain or its .web.app counterpart).
 * Calling signInWithRedirect on other origins (e.g. Cloud Run preview URLs) often
 * hits a 404 handler page or breaks cross-origin storage.
 */
export function canUseFirebaseRedirectAuth(authDomain: string): boolean {
  if (typeof window === 'undefined' || !authDomain) return false;
  const host = window.location.hostname.toLowerCase();
  const normalizedAuth = authDomain.trim().toLowerCase();
  if (!host || !normalizedAuth) return false;
  if (host === normalizedAuth) return true;
  if (normalizedAuth.endsWith('.firebaseapp.com')) {
    const projectSub = normalizedAuth.slice(0, -'.firebaseapp.com'.length);
    if (host === `${projectSub}.web.app`) return true;
  }
  return false;
}

export interface FriendlyAuthError {
  code: string;
  message: string;
  suggestRedirect: boolean;
  suggestExternalBrowser: boolean;
}

export function formatFriendlyAuthError(
  err: unknown,
  options?: { allowRedirect?: boolean }
): FriendlyAuthError {
  const allowRedirect = options?.allowRedirect ?? false;
  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const lower = rawMessage.toLowerCase();

  if (rawCode === 'auth/popup-blocked' || lower.includes('popup-blocked')) {
    return {
      code: rawCode || 'auth/popup-blocked',
      message: allowRedirect
        ? 'Your browser blocked the Google sign-in pop-up. Tap "Sign in with redirect" below, or allow pop-ups for this page.'
        : 'Your browser blocked the Google sign-in pop-up. Allow pop-ups for this site (or open the link directly in Safari/Chrome) and tap Continue with Google again.',
      suggestRedirect: allowRedirect,
      suggestExternalBrowser: true,
    };
  }

  if (rawCode === 'auth/popup-closed-by-user') {
    return {
      code: rawCode,
      message: allowRedirect
        ? 'Sign-in was closed before finishing. If your browser closed it automatically on iPhone/iPad, try "Sign in with redirect" below.'
        : 'Sign-in was closed before finishing. Keep the Google sign-in window open until it finishes, or open this link directly in Safari/Chrome.',
      suggestRedirect: allowRedirect,
      suggestExternalBrowser: !allowRedirect,
    };
  }

  if (rawCode === 'auth/cancelled-popup-request') {
    return {
      code: rawCode,
      message: 'Another sign-in window is already open. Close it and tap Continue with Google again.',
      suggestRedirect: allowRedirect,
      suggestExternalBrowser: false,
    };
  }

  if (
    rawCode === 'auth/web-storage-unsupported' ||
    rawCode === 'auth/operation-not-supported-in-this-environment' ||
    lower.includes('third-party cookies') ||
    lower.includes('storage')
  ) {
    return {
      code: rawCode || 'auth/web-storage-unsupported',
      message:
        'Your browser is blocking temporary site data needed for Google sign-in. Open this link directly in Safari or Chrome (outside Private/Incognito mode).',
      suggestRedirect: allowRedirect,
      suggestExternalBrowser: true,
    };
  }

  if (lower.includes('disallowed_useragent') || lower.includes('secure browsers')) {
    return {
      code: 'disallowed_useragent',
      message:
        'Google blocks sign-in inside embedded apps (like Gmail or WhatsApp). Copy the link below and open it directly in Safari or Chrome.',
      suggestRedirect: false,
      suggestExternalBrowser: true,
    };
  }

  if (rawCode === 'auth/unauthorized-domain') {
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      code: rawCode,
      message: `This web address (${currentHost}) is not approved for Google sign-in yet. Open the published class portal link, or ask the admin to add this domain under Firebase Authentication → Authorized domains.`,
      suggestRedirect: false,
      suggestExternalBrowser: true,
    };
  }

  if (rawCode === 'auth/network-request-failed') {
    return {
      code: rawCode,
      message:
        'Network connection was interrupted. Check Wi-Fi or mobile data and try again (turn off strict VPN/tracker blockers if enabled).',
      suggestRedirect: false,
      suggestExternalBrowser: false,
    };
  }

  return {
    code: rawCode || 'auth/unknown',
    message:
      rawMessage ||
      'Google sign-in could not start. Try opening this link directly in Safari or Chrome.',
    suggestRedirect: allowRedirect,
    suggestExternalBrowser: true,
  };
}
