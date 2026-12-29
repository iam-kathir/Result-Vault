import { useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { AlertCircle, ArrowRight, Check, CheckCircle2, Copy, FileSearch, Lock, Sparkles } from 'lucide-react';
import { prefersReducedMotionSafe } from '../lib/browserCompat';
import heroSceneImg from '../assets/images/holiday_hero_scene_1798112968931.jpg';
import studentBannerImg from '../assets/images/holiday_student_banner_1798112970321.jpg';
import { SemesterCode } from '../types/domain';
import {
  HeartSparkBar,
  InteractiveGiftCard,
  NewYearCountdown,
  SpotlightCard,
  WishesMarqueeRibbon,
} from './HolidayShowcase';
import { SpringButton } from './MotionPrimitives';

gsap.registerPlugin(ScrollTrigger, useGSAP);

interface Props {
  onSignIn: () => void;
  onSignInRedirect?: () => void;
  onCopyLink?: () => void;
  linkCopied?: boolean;
  signingIn: boolean;
  authError: string | null;
  suggestRedirect?: boolean;
  suggestExternalBrowser?: boolean;
  inAppBrowserName?: string | null;
  isAppleMobile?: boolean;
  deadlineLabel: string;
  collectionOpen: boolean;
  hasValidDeadline: boolean;
  activeSemester: SemesterCode;
  effectsEnabled?: boolean;
  chimesEnabled?: boolean;
  onTriggerBurst?: () => void;
}

const FRIENDLY_STEPS = [
  {
    step: '01',
    title: 'Drop your marksheet',
    description:
      'Pick your PDF or clear phone photo. We read it right inside your browser so your file never gets uploaded anywhere.',
    icon: FileSearch,
  },
  {
    step: '02',
    title: 'Give it a quick look',
    description:
      'Check your grades beside your own preview. If a blurry photo slips up on a letter, you can fix it in a tap.',
    icon: CheckCircle2,
  },
  {
    step: '03',
    title: 'Private & safe',
    description:
      'Your college Google sign-in keeps your copy yours alone, and your local preview clears the moment it is saved.',
    icon: Lock,
  },
  {
    step: '04',
    title: 'Celebratory receipt',
    description:
      'Save whenever you are ready and get a cozy confirmation note for Semester records, complete with a little holiday cheer.',
    icon: Sparkles,
  },
];

export function LandingView({
  onSignIn,
  onSignInRedirect,
  onCopyLink,
  linkCopied = false,
  signingIn,
  authError,
  suggestRedirect = false,
  suggestExternalBrowser = false,
  inAppBrowserName = null,
  isAppleMobile = false,
  deadlineLabel,
  collectionOpen,
  hasValidDeadline,
  activeSemester,
  effectsEnabled = true,
  chimesEnabled = false,
  onTriggerBurst,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (
        document.documentElement.dataset.effects !== 'on' &&
        prefersReducedMotionSafe()
      ) {
        return;
      }

      gsap.from('.hero-reveal', {
        y: 30,
        opacity: 0,
        duration: 0.9,
        stagger: 0.11,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });

      gsap.from('.step-card', {
        y: 28,
        opacity: 0,
        duration: 0.65,
        stagger: 0.1,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '.steps-grid',
          start: 'top 84%',
          once: true,
        },
      });

      gsap.to('.closing-parallax-img', {
        yPercent: -10,
        ease: 'none',
        scrollTrigger: {
          trigger: '.closing-banner',
          start: 'top bottom',
          end: 'bottom top',
          scrub: true,
        },
      });
    },
    { scope: containerRef }
  );

  return (
    <div ref={containerRef} className="relative space-y-16 sm:space-y-24 pb-12">
      {/* FULL-BLEED CINEMATIC MIDNIGHT PINE HERO */}
      <section className="relative -mt-4 min-h-[78vh] sm:min-h-[82vh] flex items-center overflow-hidden bg-gradient-to-b from-[#081a14] via-[#050e0b] to-[#050e0b]">
        <img
          src={heroSceneImg}
          alt="Starry midnight emerald pine forest glowing with soft golden fairy lights and gentle snow"
          referrerPolicy="no-referrer"
          fetchPriority="high"
          className={`${effectsEnabled ? 'ken-burns-slow' : ''} pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-75`}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050e0b]/92 via-[#050e0b]/68 to-[#050e0b]/42"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050e0b] via-transparent to-[#050e0b]/55"
        />

        <div className="relative z-10 mx-auto max-w-[1440px] w-full px-4 sm:px-6 py-16 sm:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6 sm:space-y-7">
              <p className="hero-reveal inline-flex items-center gap-2 text-sm font-medium text-[var(--color-accent)]">
                <Sparkles className="h-4 w-4 shrink-0" />
                <span>Merry Christmas &amp; Happy New Year 2027</span>
              </p>

              <h1 className="hero-reveal font-display text-4xl sm:text-6xl lg:text-7xl font-semibold tracking-tight leading-[1.05] text-[var(--color-ink)]">
                Season&apos;s warmth,
                <br />
                <span className="hero-gold-shimmer">brighter days ahead.</span>
              </h1>

              <p className="hero-reveal text-base sm:text-lg text-[var(--color-ink-secondary)] leading-relaxed max-w-[52ch]">
                Wishing everyone a peaceful winter break, kind company, and a joyful start to 2027. Whenever you are ready, check and save your Semester {activeSemester} marksheet in one calm, private minute.
              </p>

              <div className="hero-reveal flex flex-col sm:flex-row sm:items-center gap-4 pt-1">
                <SpringButton
                  type="button"
                  disabled={signingIn}
                  onClick={onSignIn}
                  className="btn-gold inline-flex items-center justify-center gap-2.5 rounded-xl px-7 py-3.5 min-h-[50px] text-sm sm:text-base font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <span>{signingIn ? 'Opening Google sign-in…' : 'Continue with Google'}</span>
                  <ArrowRight className="h-4 w-4" />
                </SpringButton>
                <a
                  href="#wish-box"
                  className="btn-motion inline-flex items-center justify-center sm:justify-start gap-1.5 text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] min-h-[44px] px-2 cursor-pointer whitespace-nowrap"
                >
                  <span>Read a New Year wish</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="hero-reveal space-y-1.5 text-xs sm:text-sm text-[var(--color-ink-secondary)]">
                <p className="font-medium text-[var(--color-ink)]">
                  M.Sc Data Science Batch 2025 · @cit.edu.in Google account required
                </p>
                <p>
                  {collectionOpen
                    ? hasValidDeadline
                      ? `Semester ${activeSemester} open · due ${deadlineLabel}`
                      : `Semester ${activeSemester} is open whenever you're ready`
                    : `Semester ${activeSemester} submissions are paused right now`}
                </p>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  See &ldquo;Not on the class roster&rdquo;? Check that you chose your @cit.edu.in email, or ask your class admin to confirm your roster entry.
                </p>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="hero-reveal rounded-xl border border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] px-4 py-3.5 text-sm text-[var(--color-bad)] max-w-xl space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{authError}</span>
                  </div>
                  {(suggestRedirect || suggestExternalBrowser) && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      {suggestRedirect && onSignInRedirect && (
                        <button
                          type="button"
                          disabled={signingIn}
                          onClick={onSignInRedirect}
                          className="btn-motion rounded-lg border border-[var(--color-accent-border)] bg-[#050E0B]/80 px-3 py-1.5 text-xs font-semibold text-[var(--color-accent)] hover:bg-[var(--color-accent-soft)] cursor-pointer disabled:opacity-60"
                        >
                          Sign in with redirect
                        </button>
                      )}
                      {suggestExternalBrowser && onCopyLink && (
                        <button
                          type="button"
                          onClick={onCopyLink}
                          className="btn-motion inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] bg-[#050E0B]/80 px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-accent-border)] cursor-pointer"
                        >
                          {linkCopied ? <Check className="h-3.5 w-3.5 text-[var(--color-ok)]" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{linkCopied ? 'Link copied' : 'Copy link for Safari/Chrome'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(inAppBrowserName || (isAppleMobile && !authError)) && (
                <p className="hero-reveal text-xs text-[var(--color-ink-muted)] max-w-xl">
                  {inAppBrowserName
                    ? `On iPhone/iPad inside ${inAppBrowserName}? If Google sign-in is blocked, copy this link and open it directly in Safari.`
                    : 'Using Safari on iPhone/iPad? If sign-in pop-ups are blocked, turn off Private Browsing or allow pop-ups for this site.'}
                </p>
              )}

              {effectsEnabled && (
                <p className="hero-reveal text-xs text-[var(--color-ink-muted)] pt-2">
                  Tip: Tap anywhere in the night sky to launch a firework.
                </p>
              )}
            </div>

            <div className="hero-reveal lg:col-span-5 flex lg:justify-end">
              <NewYearCountdown />
            </div>
          </div>
        </div>
      </section>

      {/* WISHES MARQUEE RIBBON */}
      <div className="-mt-16 sm:-mt-24">
        <WishesMarqueeRibbon />
      </div>

      {/* HEARTFELT GIFT OPENER + WARMTH SPARK BAR */}
      <section id="wish-box" className="scroll-mt-24 mx-auto max-w-[1440px] px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7">
            <InteractiveGiftCard
              onOpenBurst={onTriggerBurst}
              chimesEnabled={chimesEnabled}
            />
          </div>

          <div className="lg:col-span-5 space-y-6">
            <div className="space-y-3">
              <p className="text-sm font-medium text-[var(--color-accent)]">
                A quiet note for the season
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[var(--color-ink)] leading-[1.12]">
                Good grades matter — kindness and rest matter too.
              </h2>
              <p className="text-sm sm:text-base text-[var(--color-ink-secondary)] leading-relaxed">
                This little winter space is built to feel warm rather than rushed. Take a breath, unwrap a universal wish for the new year ahead, and pass along a spark to anyone celebrating tonight.
              </p>
            </div>

            <HeartSparkBar chimesEnabled={chimesEnabled} />
          </div>
        </div>
      </section>

      {/* FRIENDLY 4-STEP GUIDE (Pointer-tracking glass spotlights) */}
      <section className="mx-auto max-w-[1440px] px-4 sm:px-6 space-y-8">
        <div className="max-w-2xl space-y-2.5">
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[var(--color-ink)]">
            How saving your copy works
          </h2>
          <p className="text-sm sm:text-base text-[var(--color-ink-secondary)] leading-relaxed">
            No complicated forms and no waiting around. Everything reads privately inside your browser.
          </p>
        </div>

        <div className="steps-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {FRIENDLY_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <SpotlightCard key={item.step} className="step-card p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="h-10 w-10 rounded-xl border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] flex items-center justify-center text-[var(--color-accent)]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="font-mono text-xs text-[var(--color-ink-muted)] tabular-nums">
                    {item.step}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-display text-xl font-semibold text-[var(--color-ink)]">
                    {item.title}
                  </h3>
                  <p className="text-sm text-[var(--color-ink-secondary)] leading-relaxed">
                    {item.description.replace('Semester records', `Semester ${activeSemester} records`)}
                  </p>
                </div>
              </SpotlightCard>
            );
          })}
        </div>
      </section>

      {/* CLOSING PANORAMIC BANNER */}
      <section className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <div className="closing-banner relative overflow-hidden rounded-3xl border border-[var(--color-accent-border)] bg-gradient-to-br from-[#0e261d] to-[#050e0b] px-7 py-14 sm:px-12 sm:py-20 text-center">
          <img
            src={studentBannerImg}
            alt="Frosted evergreen pine needles glowing softly against golden winter bokeh lights"
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            className="closing-parallax-img pointer-events-none absolute -top-6 inset-x-0 h-[120%] w-full object-cover object-center opacity-50"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#050e0b]/70 via-[#050e0b]/62 to-[#050e0b]/82"
          />
          <div className="relative z-10 mx-auto max-w-2xl space-y-5">
            <p className="font-display italic text-base sm:text-lg text-[var(--color-accent)]">
              Here&apos;s to warm nights &amp; bright tomorrows
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-semibold text-[var(--color-ink)] leading-[1.08]">
              Ready to tuck away Semester {activeSemester}?
            </h2>
            <p className="text-sm sm:text-base text-[var(--color-ink-secondary)] leading-relaxed">
              Sign in with your college Google account whenever you have a minute — and have a truly wonderful holiday season.
            </p>
            <div className="pt-2">
              <button
                type="button"
                disabled={signingIn}
                onClick={onSignIn}
                className="btn-gold inline-flex items-center justify-center gap-2.5 rounded-xl px-7 py-3.5 min-h-[50px] text-sm sm:text-base font-semibold cursor-pointer disabled:opacity-60"
              >
                <span>{signingIn ? 'Opening Google sign-in…' : 'Sign in with Google'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
