import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import gsap from 'gsap';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Gift,
  Heart,
  RefreshCw,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react';
import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import giftStillLifeImg from '../assets/images/holiday_gift_stilllife_1798112968152.jpg';
import { db, OperationType } from '../lib/firebase';
import { LUXURY_EASE, LUXURY_SPRING, TACTILE_SPRING } from './MotionPrimitives';
import { playSoftHolidayChime } from './WinterMagicCanvas';

const UNIVERSAL_WISHES = [
  {
    title: 'Kind mornings & steady joy',
    body: 'May 2027 bring gentle mornings, laughter that stays late into the evening, and people who make every room feel like home.',
    signoff: 'With warmth, always',
  },
  {
    title: 'Courage for every new chapter',
    body: 'Whatever you are dreaming up for the year ahead, may doors open softly, effort turn into pride, and curiosity keep leading you somewhere bright.',
    signoff: 'Cheering you on',
  },
  {
    title: 'Rest when you need it',
    body: 'You do not have to rush everything at once. Wishing you deep rest this winter, unhurried tea breaks, and calm confidence when January arrives.',
    signoff: 'Take good care',
  },
  {
    title: 'Little wins worth celebrating',
    body: 'Here is to the small everyday victories — finishing a hard week, sharing a good meal, helping a friend, and noticing how far you have come.',
    signoff: 'So proud of the journey',
  },
  {
    title: 'Light in quiet corners',
    body: 'Wherever this season finds you, may warmth find its way to your table, good news reach your phone, and peace stay close all year long.',
    signoff: 'Happy Holidays',
  },
  {
    title: 'Friendships that grow deeper',
    body: 'May the conversations get funnier, the memories get richer, and the people beside you remind you how truly appreciated you are.',
    signoff: 'Grateful for everyone',
  },
  {
    title: 'A bright, wide-open 2027',
    body: 'May the coming year surprise you with kindness, good health, creative sparks, and reasons to smile on ordinary weekdays.',
    signoff: 'Happy New Year 2027',
  },
  {
    title: 'Calm over every deadline',
    body: 'May your days feel unhurried when it matters most, your focus come easily, and your evenings leave plenty of room for things you love.',
    signoff: 'Wishing you ease',
  },
  {
    title: 'Unexpected good news',
    body: 'Here is to messages that make you grin at your screen, opportunities that arrive right on time, and a year full of pleasant surprises.',
    signoff: 'Sending good vibes',
  },
  {
    title: 'Warmth around every table',
    body: 'May your home and hostel rooms stay filled with good food, shared playlists, honest talks, and the comfort of people who truly get you.',
    signoff: 'Stay cozy',
  },
  {
    title: 'Steady growth, zero burnout',
    body: 'May you learn things that excite you, build projects you are proud of, and still protect your sleep and peace of mind along the way.',
    signoff: 'Rooting for you',
  },
  {
    title: 'Laughter that echoes',
    body: 'Wishing you inside jokes that last all semester, spontaneous walks with friends, and memories you will still smile about years from now.',
    signoff: 'Here is to us',
  },
  {
    title: 'Clarity when things feel noisy',
    body: 'Whenever the week feels loud or overwhelming, may you find a quiet breath, a clear next step, and someone kind in your corner.',
    signoff: 'Always in your corner',
  },
  {
    title: 'Curiosity that pays off',
    body: 'May every late-night rabbit hole, side project, and tough concept click into place at just the right moment in 2027.',
    signoff: 'Keep exploring',
  },
  {
    title: 'Gentle starts & strong finishes',
    body: 'Whether you are starting fresh or building on last semester, may every step forward feel lighter, clearer, and deeply rewarding.',
    signoff: 'Onwards & upwards',
  },
  {
    title: 'Health, energy & good sleep',
    body: 'Above every grade and goal, wishing you bright energy in the morning, peaceful rest at night, and health that carries you through.',
    signoff: 'Look after yourself',
  },
  {
    title: 'Moments worth remembering',
    body: 'May your camera roll fill up with golden sunsets, group photos, celebratory treats, and ordinary days that turned out extraordinary.',
    signoff: 'Make it memorable',
  },
  {
    title: 'Confidence in your own pace',
    body: 'You do not need to match anyone else’s timeline. Wishing you trust in your own path and pride in every milestone you reach.',
    signoff: 'Believe in your pace',
  },
  {
    title: 'Kindness returned tenfold',
    body: 'Every time you helped a classmate, shared notes, or checked in on a friend—may all that goodness circle right back to you this year.',
    signoff: 'With gratitude',
  },
  {
    title: 'Cozy winter nights ahead',
    body: 'Before the new semester kicks off, enjoy the cool breeze, warm drinks, favorite movies, and the quiet magic of late December.',
    signoff: 'Merry Christmas',
  },
  {
    title: 'Bold ideas & brave leaps',
    body: 'May 2027 be the year you say yes to the internship, the talk, the competition, or the creative idea you have been keeping in your notes.',
    signoff: 'Go for it',
  },
  {
    title: 'Peace in the little things',
    body: 'A good song on the commute, a breeze through the window, a problem finally solved—may your year be packed with small, bright joys.',
    signoff: 'Warmest wishes',
  },
  {
    title: 'Proud moments for you & family',
    body: 'Wishing you moments this year that make your family beam with pride and remind you just how capable you really are.',
    signoff: 'Shine bright',
  },
  {
    title: 'Together into 2027',
    body: 'No matter what the next semester brings, we have got this together. Wishing every single one of us a joyful, unforgettable 2027.',
    signoff: 'Batch 2025 & beyond',
  },
];

const MARQUEE_PHRASES = [
  'Merry Christmas',
  'Warm winter evenings',
  'Happy New Year 2027',
  'Kindness & good company',
  'Peace & bright mornings',
  'May every dream find light',
  'Joy for everyone near & far',
  'Cozy nights & fresh starts',
  'Little wins worth celebrating',
  'Curiosity & steady growth',
  'Laughter around every table',
  'Health, rest & clear skies',
  'Bold ideas in 2027',
  'Grateful for the journey',
];

function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Delicate strung fairy-light garland hanging gently beneath the top bar.
 */
export function FairyBulbGarland({ enabled }: { enabled: boolean }) {
  const bulbs = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => {
        const pct = 3 + i * (94 / 17);
        const sag = Math.sin((i / 17) * Math.PI * 3) * 5 + 8;
        const color = i % 3 === 0 ? '#F9E4AD' : i % 3 === 1 ? '#DF5464' : '#34D399';
        const dur = (2.8 + (i % 5) * 0.55).toFixed(2);
        const delay = (-((i * 0.65) % 4)).toFixed(2);
        return { id: i, pct, sag, color, dur, delay };
      }),
    []
  );

  return (
    <div
      aria-hidden="true"
      className="relative w-full h-7 overflow-hidden select-none pointer-events-none"
    >
      <svg
        viewBox="0 0 1200 32"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full opacity-45"
      >
        <path
          d="M0,4 Q200,26 400,6 T800,6 T1200,4"
          fill="none"
          stroke="rgba(232,196,118,0.42)"
          strokeWidth="1"
        />
      </svg>
      {bulbs.map((b) => (
        <span
          key={b.id}
          className={enabled ? 'fairy-bulb absolute rounded-full' : 'absolute rounded-full opacity-60'}
          style={
            {
              left: `${b.pct}%`,
              top: `${b.sag}px`,
              width: '5px',
              height: '5px',
              backgroundColor: b.color,
              boxShadow: `0 0 10px 2px ${b.color}`,
              '--bulb-dur': `${b.dur}s`,
              '--bulb-delay': `${b.delay}s`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/**
 * Seamless midnight-pine and gold wishes marquee ribbon.
 */
export function WishesMarqueeRibbon() {
  const repeated = [...MARQUEE_PHRASES, ...MARQUEE_PHRASES];
  return (
    <div
      aria-label="Holiday wishes ribbon"
      className="wishes-marquee relative w-full overflow-hidden border-y border-[var(--color-accent-border)] bg-[var(--color-surface)]/85 backdrop-blur-md py-3.5"
    >
      <div className="wishes-marquee-track items-center gap-8 text-sm font-display italic tracking-wide text-[var(--color-accent)]">
        {repeated.map((phrase, idx) => (
          <span key={`${phrase}-${idx}`} className="inline-flex items-center gap-8 whitespace-nowrap shrink-0">
            <span>{phrase}</span>
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--color-crimson-bright)] opacity-80" />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Pointer-tracking golden spotlight glass card (zero React re-renders on move).
 */
export function SpotlightCard({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <div
      onPointerMove={handleMove}
      className={`glass-spotlight rounded-2xl ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Frosted glass live countdown to New Year 2027 (IST).
 */
export function NewYearCountdown() {
  const targetMs = useMemo(() => new Date('2027-01-01T00:00:00+05:30').getTime(), []);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const remaining = Math.max(0, targetMs - nowMs);
  const arrived = remaining <= 0;

  const days = Math.floor(remaining / 86_400_000);
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1000);

  const cells = [
    { label: 'Days', value: String(days).padStart(2, '0') },
    { label: 'Hours', value: String(hours).padStart(2, '0') },
    { label: 'Mins', value: String(minutes).padStart(2, '0') },
    { label: 'Secs', value: String(seconds).padStart(2, '0') },
  ];

  return (
    <div className="glass-night rounded-3xl p-6 sm:p-7 space-y-5 max-w-md w-full">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-[var(--color-accent)]">
            Counting down together
          </p>
          <h2 className="font-display text-2xl sm:text-[26px] font-semibold text-[var(--color-ink)]">
            {arrived ? 'Happy New Year 2027' : 'Welcome, 2027'}
          </h2>
        </div>
        <Sparkles className="h-5 w-5 text-[var(--color-accent)] shrink-0 opacity-90" />
      </div>

      {arrived ? (
        <p className="text-sm text-[var(--color-ink-secondary)] leading-relaxed">
          Wishing everyone warmth, kindness, and bright new beginnings all through 2027.
        </p>
      ) : (
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3" role="timer" aria-live="off">
          {cells.map((cell) => (
            <div
              key={cell.label}
              className="rounded-2xl border border-[var(--color-line)] bg-[#050e0b]/60 py-3.5 px-2 text-center space-y-1"
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.p
                  key={cell.value}
                  initial={{ y: -8, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 8, opacity: 0 }}
                  transition={{ duration: 0.22, ease: LUXURY_EASE }}
                  className="font-display text-2xl sm:text-3xl font-semibold tabular-nums text-[var(--color-ink)] leading-none"
                >
                  {cell.value}
                </motion.p>
              </AnimatePresence>
              <p className="text-[11px] text-[var(--color-ink-muted)]">{cell.label}</p>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-[var(--color-ink-secondary)] leading-relaxed border-t border-[var(--color-line)] pt-3.5">
        May the holidays bring quiet comfort, good laughter, and bright days for everyone everywhere.
      </p>
    </div>
  );
}

/**
 * Interactive velvet crimson gift box backed by bespoke still-life photography.
 * Click triggers GSAP pop, optional firework burst + chime, and opens a universal 2027 wish card.
 */
export function InteractiveGiftCard({
  onOpenBurst,
  chimesEnabled = false,
}: {
  onOpenBurst?: () => void;
  chimesEnabled?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const [shuffledWishes, setShuffledWishes] = useState(() => shuffleArray(UNIVERSAL_WISHES));
  const [wishIndex, setWishIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [copied, setCopied] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const wish = shuffledWishes[wishIndex];

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleOpen = () => {
    if (cardRef.current) {
      cardRef.current.style.transform = 'perspective(900px) rotateY(0deg) rotateX(0deg)';
      gsap.fromTo(
        cardRef.current,
        { scale: 0.96 },
        { scale: 1, duration: 0.45, ease: 'back.out(1.9)' }
      );
    }
    setOpened(true);
    setCopied(false);
    onOpenBurst?.();
    if (chimesEnabled) {
      playSoftHolidayChime('gift');
    }
  };

  const handleStepWish = (step: 1 | -1) => {
    setDirection(step);
    setCopied(false);
    setWishIndex((prev) => (prev + step + shuffledWishes.length) % shuffledWishes.length);
    if (chimesEnabled) {
      playSoftHolidayChime('spark');
    }
  };

  const handleShuffleWishes = () => {
    setDirection(1);
    setCopied(false);
    setShuffledWishes(shuffleArray(UNIVERSAL_WISHES));
    setWishIndex(0);
    if (chimesEnabled) {
      playSoftHolidayChime('spark');
    }
  };

  const handleCopyWish = async () => {
    const shareText = `${wish.title}\n\n${wish.body}\n— ${wish.signoff}`;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback for restricted clipboard contexts
      const textarea = document.createElement('textarea');
      textarea.value = shareText;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
      } catch {
        // ignore silently
      } finally {
        document.body.removeChild(textarea);
      }
    }
  };

  const handleTilt = (e: React.PointerEvent<HTMLDivElement>) => {
    if (opened) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const py = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    el.style.transform = `perspective(900px) rotateY(${px * 6}deg) rotateX(${-py * 6}deg)`;
  };

  const resetTilt = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.transform = 'perspective(900px) rotateY(0deg) rotateX(0deg)';
  };

  const handleWishKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!opened) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleStepWish(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleStepWish(-1);
    }
  };

  return (
    <div
      ref={cardRef}
      onPointerMove={handleTilt}
      onPointerLeave={resetTilt}
      onKeyDown={handleWishKeyDown}
      className="transition-transform duration-300 ease-out will-change-transform"
    >
      <AnimatePresence mode="wait">
        {!opened ? (
          <motion.button
            key="wrapped-gift"
            type="button"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94, y: -10 }}
            transition={{ duration: 0.35, ease: LUXURY_EASE }}
            onClick={handleOpen}
            className="group relative w-full overflow-hidden rounded-3xl border border-[var(--color-accent-border)] bg-gradient-to-br from-[#230b10] via-[#0b1b15] to-[#050e0b] shadow-[0_28px_72px_-26px_rgba(0,0,0,0.9)] text-left cursor-pointer"
          >
            <div className="relative min-h-[320px] sm:min-h-[380px] sm:aspect-[4/3] w-full overflow-hidden">
              <img
                src={giftStillLifeImg}
                alt="Velvet crimson holiday gift box tied with champagne-gold satin ribbon beside candlelight and frosted pine boughs"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-105"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#050e0b] via-[#050e0b]/45 to-transparent"
              />
              <div className="relative z-10 flex h-full min-h-[320px] sm:min-h-[380px] flex-col justify-end p-6 sm:p-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-[var(--color-accent)]">
                      A little gift for everyone
                    </p>
                    <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[var(--color-ink)] leading-tight">
                      Open a New Year wish
                    </h3>
                  </div>
                  <span className="btn-gold inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold whitespace-nowrap shrink-0 min-h-[44px]">
                    <Gift className="h-4 w-4" />
                    <span>Unwrap</span>
                  </span>
                </div>
              </div>
            </div>
          </motion.button>
        ) : (
          <motion.div
            key="opened-wish-shell"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={LUXURY_SPRING}
            tabIndex={0}
            aria-label="New Year wish card. Use left and right arrow keys to browse wishes."
            className="luxury-card-elevated relative rounded-3xl min-h-[360px] sm:min-h-[410px] p-6 sm:p-9 lg:p-10 flex flex-col justify-between gap-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          >
            {/* Background photo clipped independently so wish copy is never clipped */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
              <img
                src={giftStillLifeImg}
                alt=""
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover opacity-15"
              />
              <div className="absolute inset-0 bg-gradient-to-br from-[#0b1b15]/75 via-transparent to-[#230b10]/35" />
            </div>

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-xs font-medium text-[var(--color-accent)] tabular-nums whitespace-nowrap">
                  Wish {wishIndex + 1} of {shuffledWishes.length}
                </span>
                <div className="w-24 sm:w-32 h-1.5 rounded-full bg-[var(--color-ink)]/15 overflow-hidden">
                  <motion.div
                    className="h-full origin-left rounded-full bg-[var(--color-accent)]"
                    initial={false}
                    animate={{ scaleX: (wishIndex + 1) / shuffledWishes.length }}
                    transition={LUXURY_SPRING}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleShuffleWishes}
                  title="Shuffle all wishes"
                  className="btn-motion inline-flex items-center gap-1.5 text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] px-3 py-1.5 min-h-[34px] rounded-lg border border-[var(--color-accent-border)] bg-[#050e0b]/50 cursor-pointer whitespace-nowrap"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span>Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpened(false)}
                  className="btn-motion text-xs text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] px-3 py-1.5 min-h-[34px] rounded-lg border border-[var(--color-line)] bg-[#050e0b]/50 cursor-pointer whitespace-nowrap"
                >
                  Wrap it up
                </button>
              </div>
            </div>

            <div className="relative z-10 my-auto py-2">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`wish-content-${wishIndex}`}
                  initial={{ opacity: 0, x: direction * 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -direction * 20 }}
                  transition={{ duration: 0.28, ease: LUXURY_EASE }}
                  className="space-y-3.5"
                >
                  <h3 className="font-display text-2xl sm:text-4xl font-semibold text-[var(--color-ink)] leading-[1.15]">
                    {wish.title}
                  </h3>
                  <p className="text-base sm:text-lg text-[var(--color-ink-secondary)] leading-relaxed max-w-[48ch]">
                    {wish.body}
                  </p>
                  <p className="font-display italic text-base text-[var(--color-accent)] pt-1">
                    — {wish.signoff}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--color-line)]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleStepWish(-1)}
                  aria-label="Previous wish"
                  className="btn-motion inline-flex items-center justify-center rounded-xl border border-[var(--color-line-strong)] bg-[#050e0b]/45 hover:border-[var(--color-accent)] text-[var(--color-ink)] min-h-[42px] min-w-[42px] cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleStepWish(1)}
                  className="btn-gold inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer min-h-[42px] whitespace-nowrap"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>Another wish</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStepWish(1)}
                  aria-label="Next wish"
                  className="btn-motion hidden sm:inline-flex items-center justify-center rounded-xl border border-[var(--color-line-strong)] bg-[#050e0b]/45 hover:border-[var(--color-accent)] text-[var(--color-ink)] min-h-[42px] min-w-[42px] cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyWish()}
                className="btn-motion inline-flex items-center gap-2 rounded-xl border border-[var(--color-line-strong)] bg-[#050e0b]/45 hover:border-[var(--color-accent)] px-4 py-2.5 min-h-[42px] text-xs sm:text-sm font-medium text-[var(--color-ink)] cursor-pointer whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-[var(--color-ok)]" />
                    <span className="text-[var(--color-ok)]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4 text-[var(--color-accent)]" />
                    <span>Copy wish</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Shared live community warmth bar synced across all visitors via Firestore
 * (/public_stats/wish_sparks — single non-PII doc, strict +1 atomic step).
 */
export function HeartSparkBar({ chimesEnabled = false }: { chimesEnabled?: boolean }) {
  const [serverCount, setServerCount] = useState<number | null>(null);
  const [pendingLocal, setPendingLocal] = useState<number>(0);
  const [sparks, setSparks] = useState<Array<{ id: number; dx: number; gold: boolean }>>([]);
  const lastWriteAtRef = useRef<number>(0);
  const writeTimerRef = useRef<number | null>(null);
  const queuedClicksRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    const sparkRef = doc(db, 'public_stats', 'wish_sparks');
    const unsub = onSnapshot(
      sparkRef,
      (snap) => {
        if (snap.exists()) {
          const val = snap.data().count;
          if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
            setServerCount(val);
            setPendingLocal(queuedClicksRef.current + (inFlightRef.current ? 1 : 0));
          }
        } else {
          setServerCount(0);
        }
      },
      (err) => {
        console.error(
          'Firestore listener error:',
          JSON.stringify({
            operationType: OperationType.GET,
            path: 'public_stats/wish_sparks',
            error: err.message,
          })
        );
      }
    );

    return () => {
      unsub();
      if (writeTimerRef.current !== null) {
        window.clearTimeout(writeTimerRef.current);
      }
    };
  }, []);

  const flushOneSpark = async () => {
    if (inFlightRef.current || queuedClicksRef.current <= 0) return;
    inFlightRef.current = true;
    queuedClicksRef.current = Math.max(0, queuedClicksRef.current - 1);
    lastWriteAtRef.current = Date.now();

    const sparkRef = doc(db, 'public_stats', 'wish_sparks');
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(sparkRef);
        if (!snap.exists()) {
          tx.set(sparkRef, {
            count: 1,
            updatedAtUtc: serverTimestamp(),
          });
        } else {
          const current = snap.data().count;
          const next = typeof current === 'number' && Number.isFinite(current) && current >= 1 ? current + 1 : 1;
          tx.update(sparkRef, {
            count: next,
            updatedAtUtc: serverTimestamp(),
          });
        }
      });
    } catch (err) {
      console.error(
        'Firestore spark increment error:',
        JSON.stringify({
          operationType: OperationType.WRITE,
          path: 'public_stats/wish_sparks',
          error: err instanceof Error ? err.message : String(err),
        })
      );
      setPendingLocal((prev) => Math.max(0, prev - 1));
    } finally {
      inFlightRef.current = false;
      setPendingLocal(queuedClicksRef.current);
      if (queuedClicksRef.current > 0) {
        writeTimerRef.current = window.setTimeout(() => {
          writeTimerRef.current = null;
          void flushOneSpark();
        }, 380);
      }
    }
  };

  const handleSpark = () => {
    setPendingLocal((prev) => prev + 1);
    queuedClicksRef.current += 1;

    const baseId = Date.now() + Math.random();
    const added = Array.from({ length: 5 }, (_, i) => ({
      id: baseId + i,
      dx: (Math.random() - 0.5) * 90,
      gold: i % 2 === 0,
    }));
    setSparks((prev) => [...prev.slice(-14), ...added]);
    window.setTimeout(() => {
      setSparks((prev) => prev.filter((item) => !added.some((a) => a.id === item.id)));
    }, 1050);

    if (chimesEnabled) {
      playSoftHolidayChime('spark');
    }

    const elapsed = Date.now() - lastWriteAtRef.current;
    if (!inFlightRef.current && elapsed >= 380) {
      void flushOneSpark();
    } else if (writeTimerRef.current === null) {
      writeTimerRef.current = window.setTimeout(() => {
        writeTimerRef.current = null;
        void flushOneSpark();
      }, Math.max(120, 380 - elapsed));
    }
  };

  const displayedCount = (serverCount ?? 0) + pendingLocal;

  return (
    <div className="glass-night rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative overflow-visible">
      <div className="space-y-0.5">
        <p className="text-sm font-semibold text-[var(--color-ink)]">Pass along a little warmth</p>
        <p className="text-xs text-[var(--color-ink-secondary)]">
          {serverCount === null && pendingLocal === 0 ? (
            <span>Loading live wish sparks…</span>
          ) : displayedCount === 0 ? (
            <span>Be the first to light up a wish spark</span>
          ) : (
            <>
              <span className="font-mono font-semibold text-[var(--color-accent)] tabular-nums">
                {displayedCount.toLocaleString()}
              </span>{' '}
              {displayedCount === 1 ? 'good wish lit up together' : 'good wishes lit up together'}
            </>
          )}
        </p>
      </div>

      <div className="relative inline-flex shrink-0">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-2 flex justify-center">
          <AnimatePresence>
            {sparks.map((s) => (
              <motion.span
                key={s.id}
                initial={{ opacity: 1, y: 0, x: 0, scale: 0.7 }}
                animate={{ opacity: 0, y: -64, x: s.dx, scale: 1.25 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.95, ease: 'easeOut' }}
                className={`absolute ${s.gold ? 'text-[var(--color-accent)]' : 'text-[var(--color-crimson-bright)]'}`}
              >
                {s.gold ? <Sparkles className="h-4 w-4" /> : <Heart className="h-4 w-4 fill-current" />}
              </motion.span>
            ))}
          </AnimatePresence>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.93 }}
          transition={TACTILE_SPRING}
          onClick={handleSpark}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--color-crimson-border)] bg-[var(--color-crimson-soft)] hover:bg-[var(--color-crimson)] px-4 py-2.5 min-h-[42px] text-sm font-medium text-[var(--color-ink)] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Heart className="h-4 w-4 fill-[var(--color-crimson-bright)] text-[var(--color-crimson-bright)]" />
          <span>Send a wish spark</span>
        </motion.button>
      </div>
    </div>
  );
}

/**
 * Full-screen keepsake greeting overlay opened from the footer Greeting button.
 * Supports Escape close and returns focus to the triggering element.
 */
export function GreetingCurtainOverlay({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => closeBtnRef.current?.focus(), 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="greeting-dialog-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24 }}
          className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/70 backdrop-blur-md p-4 sm:p-6 overflow-y-auto"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={LUXURY_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="luxury-card-elevated relative my-auto w-full max-w-2xl max-h-[calc(100vh-2rem)] sm:max-h-[calc(100vh-3rem)] overflow-y-auto rounded-3xl"
          >
            <div className="relative h-44 sm:h-56 w-full overflow-hidden rounded-t-3xl shrink-0">
              <img
                src={giftStillLifeImg}
                alt="Velvet crimson holiday gift box, candlelit gold ribbon, and frosted evergreen pine"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#0b1b15] via-[#0b1b15]/35 to-transparent"
              />
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="Close greeting card"
                className="btn-motion absolute top-4 right-4 h-10 w-10 rounded-full border border-[var(--color-line-strong)] bg-[#050e0b]/70 backdrop-blur-md flex items-center justify-center text-[var(--color-ink)] hover:border-[var(--color-accent)] hover:text-[var(--color-accent)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 sm:p-10 space-y-5 text-center">
              <p className="text-xs font-medium text-[var(--color-accent)]">
                Season&apos;s Greetings · 2026 &amp; 2027
              </p>
              <h2
                id="greeting-dialog-title"
                className="font-display text-3xl sm:text-4xl font-semibold text-[var(--color-ink)] leading-tight"
              >
                Merry Christmas &amp; Happy New Year 2027
              </h2>
              <p className="text-sm sm:text-base text-[var(--color-ink-secondary)] leading-relaxed max-w-[48ch] mx-auto">
                Wishing everyone — near and far, inside the classroom and beyond — peaceful winter nights, warm gatherings, good health, and a joyful new year full of bright beginnings.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-gold rounded-xl px-7 py-3 text-sm font-semibold cursor-pointer min-h-[44px]"
                >
                  Continue to Result Vault
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
