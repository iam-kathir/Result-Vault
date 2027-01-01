/**
 * Bounded-timeout fetch wrapper for external Google Cloud API calls.
 * Prevents requests from hanging indefinitely on flaky mobile/campus networks
 * and produces plain-language errors for timeouts and offline states.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  options?: { timeoutMs?: number; serviceLabel?: string }
): Promise<Response> {
  const timeoutMs = options?.timeoutMs ?? 20000;
  const serviceLabel = options?.serviceLabel || 'Google API';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(`You appear to be offline. Reconnect to the internet before calling ${serviceLabel}.`);
  }

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`${serviceLabel} timed out after ${Math.round(timeoutMs / 1000)}s. Check your connection and retry.`);
    }
    throw new Error(`Could not reach ${serviceLabel}. Check your internet connection or VPN and retry.`);
  } finally {
    clearTimeout(timerId);
  }
}
