import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import {
  Bell,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  LogOut,
  Music,
  ShieldAlert,
  Snowflake,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ConnectionBanner } from './components/ConnectionBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole }))
);
import { FairyBulbGarland, GreetingCurtainOverlay } from './components/HolidayShowcase';
import { LandingView } from './components/LandingView';
import {
  AmbientAtmosphere,
  LUXURY_EASE,
  LUXURY_SPRING,
  ScrollProgressBar,
  SlidingTabs,
} from './components/MotionPrimitives';
import { StudentPortal } from './components/StudentPortal';
import { WinterMagicCanvas } from './components/WinterMagicCanvas';
import { auth, FIREBASE_AUTH_DOMAIN, getFirestoreErrorMessage, googleProvider } from './lib/firebase';
import {
  fetchConfigs,
  fetchStudentLatestSnapshot,
  fetchSubjectMaster,
  ResolvedAccess,
  resolveUserAccess,
} from './lib/firestoreService';
import { clearSheetsAccessToken } from './lib/googleSheetsSync';
import { clearGmailAccessToken } from './lib/gmailReminderService';
import { copyTextToClipboard } from './lib/adminAnalytics';
import {
  canUseFirebaseRedirectAuth,
  detectBrowserEnvironment,
  formatFriendlyAuthError,
  FriendlyAuthError,
} from './lib/browserCompat';
import {
  getHolidaySoundTheme,
  HOLIDAY_SOUND_THEME_LABELS,
  HolidaySoundTheme,
  playSoftHolidayChime,
  setHolidaySoundTheme,
} from './lib/holidayAudio';
import { evaluateLaunchGates, formatUtcInTimezone } from './lib/validation';
import { ConfigRecord, LatestStudentSnapshot, SemesterCode, SubjectMasterRecord } from './types/domain';

type WorkspaceMode = 'student' | 'admin';

function PortalShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorMeta, setAuthErrorMeta] = useState<FriendlyAuthError | null>(null);
  const browserEnv = useMemo(() => detectBrowserEnvironment(), []);
  const canRedirectAuth = useMemo(() => canUseFirebaseRedirectAuth(FIREBASE_AUTH_DOMAIN), []);
  const [inAppBannerDismissed, setInAppBannerDismissed] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const [access, setAccess] = useState<ResolvedAccess | null>(null);
  const [resolving, setResolving] = useState(false);
  const [configs, setConfigs] = useState<ConfigRecord[]>([]);
  const [subjectMaster, setSubjectMaster] = useState<SubjectMasterRecord[]>([]);
  const [latestSnapshot, setLatestSnapshot] = useState<LatestStudentSnapshot | null>(null);
  const [latestBySemester, setLatestBySemester] = useState<Partial<Record<SemesterCode, LatestStudentSnapshot>>>({});
  const [mode, setMode] = useState<WorkspaceMode>('student');
  const [effectsEnabled, setEffectsEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('holiday_effects_enabled');
      if (saved !== null) return saved === 'true';
      const legacy = window.localStorage.getItem('result_vault_snow_enabled');
      return legacy === null ? true : legacy === 'true';
    } catch {
      return true;
    }
  });
  const [chimesEnabled, setChimesEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('holiday_chimes_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [soundTheme, setSoundTheme] = useState<HolidaySoundTheme>(() => getHolidaySoundTheme());
  const [greetingOpen, setGreetingOpen] = useState<boolean>(false);
  const [globalBurstKey, setGlobalBurstKey] = useState<string>('');
  const [globalBurstMode, setGlobalBurstMode] = useState<'normal' | 'celebrate'>('normal');
  const authRequestIdRef = useRef(0);

  const toggleEffects = () => {
    setEffectsEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('holiday_effects_enabled', String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const toggleChimes = () => {
    setChimesEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('holiday_chimes_enabled', String(next));
      } catch {
        // ignore storage restrictions
      }
      if (next) {
        playSoftHolidayChime('preview', soundTheme);
      }
      return next;
    });
  };

  const cycleSoundTheme = () => {
    const next: HolidaySoundTheme = soundTheme === 'bells' ? 'calm' : 'bells';
    setSoundTheme(next);
    setHolidaySoundTheme(next);
    if (!chimesEnabled) {
      setChimesEnabled(true);
      try {
        window.localStorage.setItem('holiday_chimes_enabled', 'true');
      } catch {
        // ignore storage restrictions
      }
    }
    playSoftHolidayChime('preview', next);
  };

  const triggerGiftBurst = useCallback(() => {
    setGlobalBurstMode('normal');
    setGlobalBurstKey(`gift-${Date.now()}`);
  }, []);

  const triggerCelebrateBurst = useCallback(() => {
    setGlobalBurstMode('celebrate');
    setGlobalBurstKey(`celebrate-${Date.now()}`);
  }, []);

  const dismissGreeting = useCallback(() => {
    setGreetingOpen(false);
  }, []);

  const replayGreeting = () => {
    setGreetingOpen(true);
  };

  useEffect(() => {
    document.documentElement.dataset.effects = effectsEnabled ? 'on' : 'off';
  }, [effectsEnabled]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthReady(true);
    });
    // Complete redirect-based sign-in ONLY on matching Firebase Hosting origins
    // (calling it on mismatched origins like Cloud Run preview URLs causes 404/storage errors).
    if (canRedirectAuth) {
      getRedirectResult(auth).catch((err) => {
        const friendly = formatFriendlyAuthError(err, { allowRedirect: true });
        if (friendly.code !== 'auth/no-auth-event') {
          setAuthError(friendly.message);
          setAuthErrorMeta(friendly);
        }
      });
    }
    return unsub;
  }, [canRedirectAuth]);

  const loadAuthenticatedContext = useCallback(async (u: User) => {
    const requestId = ++authRequestIdRef.current;
    setResolving(true);
    setAuthError(null);
    try {
      const [resolved, cfgs, subjects] = await Promise.all([
        resolveUserAccess(u),
        fetchConfigs(),
        fetchSubjectMaster(),
      ]);
      if (requestId !== authRequestIdRef.current) return;
      setAccess(resolved);
      setConfigs(cfgs);
      setSubjectMaster(subjects);

      if (resolved.roster) {
        const snap = await fetchStudentLatestSnapshot(u.uid);
        if (requestId !== authRequestIdRef.current) return;
        setLatestSnapshot(snap.latest);
        setLatestBySemester(snap.latestBySemester);
      } else {
        setLatestSnapshot(null);
        setLatestBySemester({});
      }

      if (resolved.adminRole && !resolved.roster) {
        setMode('admin');
      } else {
        setMode('student');
      }
    } catch (err) {
      if (requestId !== authRequestIdRef.current) return;
      setAuthError(getFirestoreErrorMessage(err, 'Could not verify your account against the roster.'));
    } finally {
      if (requestId === authRequestIdRef.current) {
        setResolving(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser) {
      void loadAuthenticatedContext(firebaseUser);
    } else {
      authRequestIdRef.current += 1;
      setResolving(false);
      setAccess(null);
      setConfigs([]);
      setSubjectMaster([]);
      setLatestSnapshot(null);
      setLatestBySemester({});
    }
  }, [authReady, firebaseUser, loadAuthenticatedContext]);

  const handleCopyAppLink = async () => {
    const url = typeof window !== 'undefined' ? `${window.location.origin}/` : '';
    if (!url) return;
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2200);
    }
  };

  const handleSignInRedirect = async () => {
    if (!canRedirectAuth) {
      setAuthError(
        'Redirect sign-in is only supported on the published portal domain. Allow pop-ups for this site or open this link directly in Safari/Chrome and tap Continue with Google.'
      );
      setAuthErrorMeta({
        code: 'auth/redirect-unsupported-origin',
        message: 'Redirect sign-in is disabled on non-Firebase origins to avoid 404 errors.',
        suggestRedirect: false,
        suggestExternalBrowser: true,
      });
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    setAuthErrorMeta(null);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      const friendly = formatFriendlyAuthError(err, { allowRedirect: canRedirectAuth });
      setAuthError(friendly.message);
      setAuthErrorMeta(friendly);
      setSigningIn(false);
    }
  };

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    setAuthErrorMeta(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const friendly = formatFriendlyAuthError(err, { allowRedirect: canRedirectAuth });
      // Automatically fall back to redirect ONLY on matching Firebase Hosting origins
      // so Cloud Run/preview URLs never bounce students into a 404 /__/auth/handler page.
      if (
        canRedirectAuth &&
        (friendly.code === 'auth/popup-blocked' ||
          friendly.code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirErr) {
          const redirFriendly = formatFriendlyAuthError(redirErr, { allowRedirect: canRedirectAuth });
          setAuthError(redirFriendly.message);
          setAuthErrorMeta(redirFriendly);
          return;
        }
      }
      setAuthError(friendly.message);
      setAuthErrorMeta(friendly);
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    authRequestIdRef.current += 1;
    clearSheetsAccessToken();
    clearGmailAccessToken();
    await signOut(auth);
    setResolving(false);
    setAccess(null);
    setConfigs([]);
    setSubjectMaster([]);
    setLatestSnapshot(null);
    setLatestBySemester({});
    setMode('student');
  };

  const handleEnsureFreshAuth = async () => {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true);
    }
  };

  const refreshStudentSnapshot = async () => {
    if (!firebaseUser) return;
    const snap = await fetchStudentLatestSnapshot(firebaseUser.uid);
    setLatestSnapshot(snap.latest);
    setLatestBySemester(snap.latestBySemester);
  };

  const refreshConfigs = async () => {
    const [cfgs, subjects] = await Promise.all([fetchConfigs(), fetchSubjectMaster()]);
    setConfigs(cfgs);
    setSubjectMaster(subjects);
  };

  const gates = useMemo(() => evaluateLaunchGates(configs), [configs]);
  const deadlineLabel = formatUtcInTimezone(gates.deadlineDate, gates.displayTimezone);

  const activeViewKey =
    !authReady || resolving
      ? 'loading'
      : !firebaseUser
        ? 'landing'
        : mode === 'admin' && access?.adminRole
          ? 'admin'
          : access?.roster && access.roster.active && access.roster.identityStatus === 'ACTIVE'
            ? 'student'
            : 'ineligible';

  return (
    <MotionConfig reducedMotion={effectsEnabled ? 'never' : 'user'}>
      <div className="relative min-h-screen min-h-dvh flex flex-col bg-[var(--color-canvas)] text-[var(--color-ink)]">
        <AmbientAtmosphere effectsEnabled={effectsEnabled} />
        <WinterMagicCanvas
          enabled={effectsEnabled}
          chimesEnabled={chimesEnabled}
          interactive={activeViewKey === 'landing'}
          burstKey={globalBurstKey}
          burstMode={globalBurstMode}
        />
        <GreetingCurtainOverlay
          open={greetingOpen}
          onClose={dismissGreeting}
        />

        {/* Smoked-Glass Midnight Pine Top Navigation */}
        <header className="sticky top-0 z-40 pt-safe border-b border-[var(--color-line)] bg-[#050E0B]/72 backdrop-blur-xl">
          <div aria-hidden="true" className={`${effectsEnabled ? 'fairy-garland-line' : 'bg-[var(--color-accent-border)]'} h-[2px] w-full opacity-90`} />
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                if (access?.adminRole && !access.roster) setMode('admin');
                else setMode('student');
              }}
              className="group flex items-baseline gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="font-display text-xl sm:text-[23px] font-semibold tracking-tight text-[var(--color-ink)] group-hover:text-[var(--color-accent)] transition-colors duration-200">
                Result Vault
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-8 h-full text-sm font-medium text-[var(--color-ink-secondary)]">
              {access?.roster && firebaseUser && (
                <button
                  type="button"
                  onClick={() => setMode('student')}
                  className={`relative h-full inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                    mode === 'student' ? 'text-[var(--color-accent)]' : 'hover:text-[var(--color-ink)]'
                  }`}
                >
                  My Results
                  {mode === 'student' && (
                    <motion.span
                      layoutId="top-nav-underline"
                      transition={LUXURY_SPRING}
                      className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--color-accent)]"
                    />
                  )}
                </button>
              )}
              {access?.adminRole && (
                <button
                  type="button"
                  onClick={() => setMode('admin')}
                  className={`relative h-full inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                    mode === 'admin' ? 'text-[var(--color-accent)]' : 'hover:text-[var(--color-ink)]'
                  }`}
                >
                  Admin Console
                  {mode === 'admin' && (
                    <motion.span
                      layoutId="top-nav-underline"
                      transition={LUXURY_SPRING}
                      className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--color-accent)]"
                    />
                  )}
                </button>
              )}
            </nav>

            <div className="flex items-center gap-3 shrink-0">
              {firebaseUser ? (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="btn-motion inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[38px] text-xs font-medium text-[var(--color-ink)] border border-[var(--color-line-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent-border)] hover:text-[var(--color-accent)] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign out</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void handleSignIn()}
                  className="btn-gold px-4 sm:px-5 py-2 min-h-[38px] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {signingIn ? 'Signing in…' : 'Sign in'}
                </button>
              )}
            </div>
          </div>
          <ScrollProgressBar />
        </header>

        {/* Strung fairy-light garland hanging delicately below the 3-zone header */}
        <div className="relative z-20 pointer-events-none -mb-3">
          <FairyBulbGarland enabled={effectsEnabled} />
        </div>

        {/* Live Cloud Connection & Offline Recovery Banner */}
        <ConnectionBanner />

        {/* Friendly notice for embedded in-app browsers (Gmail / WhatsApp / Instagram on iPhone) */}
        {browserEnv.isInAppBrowser && !inAppBannerDismissed && !firebaseUser && (
          <div className="relative z-30 border-b border-[var(--color-warn-border)] bg-[var(--color-warn-soft)] px-4 py-2.5 text-xs text-[var(--color-ink)]">
            <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ExternalLink className="h-3.5 w-3.5 text-[var(--color-warn)] shrink-0" />
                <p className="leading-snug">
                  Opened in {browserEnv.inAppName}. For smooth Google sign-in on iPhone/iPad, tap{' '}
                  <strong className="font-semibold">Open in Safari</strong> (or copy the link).
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyAppLink()}
                  className="btn-motion inline-flex items-center gap-1 rounded-lg border border-[var(--color-warn-border)] bg-[#050E0B]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--color-warn)] cursor-pointer"
                >
                  {linkCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{linkCopied ? 'Copied' : 'Copy link'}</span>
                </button>
                <button
                  type="button"
                  aria-label="Dismiss browser notice"
                  onClick={() => setInAppBannerDismissed(true)}
                  className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Animated Main Viewport */}
        <div className="relative z-10 flex-1">
          {firebaseUser && access?.adminRole && access?.roster && (
            <div className="md:hidden px-4 pt-4">
              <SlidingTabs
                ariaLabel="Switch workspace"
                value={mode}
                onChange={setMode}
                items={[
                  { id: 'student', label: 'My Results' },
                  { id: 'admin', label: 'Admin Console' },
                ]}
              />
            </div>
          )}

          <AnimatePresence mode="wait">
            {activeViewKey === 'loading' && (
              <motion.div
                key="loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="min-h-[60vh] flex items-center justify-center p-6"
              >
                <div className="flex items-center gap-3 text-sm text-[var(--color-ink-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--color-accent)]" />
                  <span className="font-mono text-xs tracking-wide">Verifying class roster…</span>
                </div>
              </motion.div>
            )}

            {activeViewKey === 'landing' && (
              <motion.div
                key="landing"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.36, ease: LUXURY_EASE }}
              >
                <LandingView
                  onSignIn={() => void handleSignIn()}
                  onSignInRedirect={() => void handleSignInRedirect()}
                  onCopyLink={() => void handleCopyAppLink()}
                  linkCopied={linkCopied}
                  signingIn={signingIn}
                  authError={authError}
                  suggestRedirect={Boolean(canRedirectAuth && authErrorMeta?.suggestRedirect)}
                  suggestExternalBrowser={Boolean(authErrorMeta?.suggestExternalBrowser || browserEnv.isInAppBrowser)}
                  inAppBrowserName={browserEnv.inAppName}
                  isAppleMobile={browserEnv.isAppleMobile}
                  deadlineLabel={deadlineLabel}
                  collectionOpen={gates.productionOpenForStudent}
                  hasValidDeadline={gates.hasValidDeadline}
                  activeSemester={gates.activeSemester}
                  effectsEnabled={effectsEnabled}
                  chimesEnabled={chimesEnabled}
                  onTriggerBurst={triggerGiftBurst}
                />
              </motion.div>
            )}

            {activeViewKey === 'admin' && firebaseUser && access?.adminRole && (
              <motion.div
                key="admin"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.32, ease: LUXURY_EASE }}
              >
                <Suspense
                  fallback={
                    <div className="mx-auto max-w-4xl px-6 py-16 flex items-center justify-center gap-3 text-sm text-[var(--color-ink-secondary)]">
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--color-accent)]" />
                      <span>Loading Admin Console…</span>
                    </div>
                  }
                >
                  <AdminConsole
                    user={firebaseUser}
                    role={access.adminRole}
                    onConfigUpdated={refreshConfigs}
                  />
                </Suspense>
              </motion.div>
            )}

            {activeViewKey === 'student' && access?.roster && (
              <motion.div
                key="student"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.32, ease: LUXURY_EASE }}
              >
                <StudentPortal
                  roster={access.roster}
                  configs={configs}
                  subjectMaster={subjectMaster}
                  latestSnapshot={latestSnapshot}
                  latestBySemester={latestBySemester}
                  onRefreshSnapshot={refreshStudentSnapshot}
                  onEnsureFreshAuth={handleEnsureFreshAuth}
                  onTriggerCelebrate={triggerCelebrateBurst}
                />
              </motion.div>
            )}

            {activeViewKey === 'ineligible' && firebaseUser && (
              <motion.div
                key="ineligible"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.32, ease: LUXURY_EASE }}
                className="mx-auto max-w-xl px-4 sm:px-6 py-16"
              >
                <div className="luxury-card rounded-2xl p-7 sm:p-8 space-y-5">
                  <div className="flex items-start gap-3.5">
                    <ShieldAlert className="h-5 w-5 text-[var(--color-warn)] shrink-0 mt-0.5" />
                    <div className="space-y-2">
                      <h1 className="font-display text-2xl font-semibold text-[var(--color-ink)]">
                        {authError ? 'Verification interrupted' : 'Not on the class roster'}
                      </h1>
                      <p className="text-sm text-[var(--color-ink-secondary)] leading-relaxed">
                        {authError ||
                          access?.eligibilityMessage ||
                          'Please sign in with your verified @cit.edu.in college account listed for this group.'}
                      </p>
                      <p className="text-xs font-mono text-[var(--color-ink-muted)] pt-1 break-all">
                        {firebaseUser.email || 'unknown'} · {firebaseUser.emailVerified ? 'verified' : 'unverified'}
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void loadAuthenticatedContext(firebaseUser)}
                      className="btn-motion px-4 py-2.5 min-h-[42px] text-xs font-medium text-[var(--color-ink)] border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] hover:border-[var(--color-accent-border)] rounded-lg cursor-pointer"
                    >
                      Retry check
                    </button>
                    {access?.adminRole && (
                      <button
                        type="button"
                        onClick={() => setMode('admin')}
                        className="btn-gold px-4 py-2.5 min-h-[42px] text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Open Admin Console
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="btn-motion px-4 py-2.5 min-h-[42px] text-xs font-medium text-[var(--color-ink-secondary)] border border-[var(--color-line)] hover:text-[var(--color-ink)] rounded-lg cursor-pointer"
                    >
                      Switch account
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer with Portal Attribution, Copyright & Display Toggles */}
        <footer className="relative z-10 border-t border-[var(--color-line)] bg-[#050E0B]/60 backdrop-blur-md py-6 px-4 sm:px-6 mt-12">
          <div className="mx-auto max-w-[1440px] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--color-ink-muted)]">
            <div className="flex flex-col items-center sm:items-start gap-1 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[var(--color-ink-secondary)]">
                <span className="font-medium text-[var(--color-accent)]">Result Vault</span>
                <span aria-hidden="true">·</span>
                <span>Student Result Collection Portal</span>
              </div>
              <p className="text-[11px] text-[var(--color-ink-muted)]">
                &copy; 2026&ndash;2027 Kathir. All rights reserved.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="hidden lg:inline mr-1">Marksheets stay locally in your browser.</span>
              <button
                type="button"
                onClick={replayGreeting}
                className="btn-motion inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-[var(--color-line)] hover:border-[var(--color-accent-border)] text-xs text-[var(--color-ink-secondary)] hover:text-[var(--color-accent)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Greeting</span>
              </button>
              <button
                type="button"
                onClick={cycleSoundTheme}
                title="Switch holiday sound theme and preview"
                className="btn-motion inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-[var(--color-line)] hover:border-[var(--color-accent-border)] text-xs text-[var(--color-ink-secondary)] hover:text-[var(--color-accent)] cursor-pointer whitespace-nowrap shrink-0"
              >
                {soundTheme === 'bells' ? <Bell className="h-3.5 w-3.5" /> : <Music className="h-3.5 w-3.5" />}
                <span>{HOLIDAY_SOUND_THEME_LABELS[soundTheme]}</span>
              </button>
              <button
                type="button"
                onClick={toggleChimes}
                aria-pressed={chimesEnabled}
                className="btn-motion inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-[var(--color-line)] hover:border-[var(--color-accent-border)] text-xs text-[var(--color-ink-secondary)] hover:text-[var(--color-accent)] cursor-pointer whitespace-nowrap shrink-0"
              >
                {chimesEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span>{chimesEnabled ? 'Sound on' : 'Sound off'}</span>
              </button>
              <button
                type="button"
                onClick={toggleEffects}
                aria-pressed={effectsEnabled}
                className="btn-motion inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-[var(--color-line)] hover:border-[var(--color-accent-border)] text-xs text-[var(--color-ink-secondary)] hover:text-[var(--color-accent)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Snowflake className="h-3.5 w-3.5" />
                <span>{effectsEnabled ? 'Effects on' : 'Effects off'}</span>
              </button>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalShell />
    </ErrorBoundary>
  );
}
