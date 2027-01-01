import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, WifiOff, AlertTriangle } from 'lucide-react';
import { ConnectionProbeResult, testFirestoreConnection } from '../lib/firebase';

export function ConnectionBanner() {
  const [browserOffline, setBrowserOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [probe, setProbe] = useState<ConnectionProbeResult | null>(null);
  const [checking, setChecking] = useState(false);

  const runProbe = useCallback(async () => {
    setChecking(true);
    try {
      const result = await testFirestoreConnection(8000);
      setProbe(result);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void runProbe();

    const handleOnline = () => {
      setBrowserOffline(false);
      void runProbe();
    };
    const handleOffline = () => {
      setBrowserOffline(true);
      setProbe({
        ok: false,
        reason: 'offline',
        message: 'No internet connection detected. Reconnect Wi-Fi or mobile data and retry.',
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [runProbe]);

  const showBanner = browserOffline || (probe !== null && !probe.ok);
  if (!showBanner) return null;

  const isOffline = browserOffline || probe?.reason === 'offline';
  const message =
    probe?.message ||
    'Cloud database is unreachable right now. Check your connection and retry.';

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative z-30 border-b border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] px-4 py-2.5 text-xs text-[var(--color-ink)]"
    >
      <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {isOffline ? (
            <WifiOff className="h-3.5 w-3.5 text-[var(--color-bad)] shrink-0" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5 text-[var(--color-warn)] shrink-0" />
          )}
          <p className="leading-snug break-words">{message}</p>
        </div>
        <button
          type="button"
          disabled={checking}
          onClick={() => void runProbe()}
          className="btn-motion inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-bad-border)] bg-[#050E0B]/80 px-3 py-1.5 text-[11px] font-semibold text-[var(--color-ink)] hover:border-[var(--color-accent-border)] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? 'Checking…' : 'Retry connection'}</span>
        </button>
      </div>
    </div>
  );
}
