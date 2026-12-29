import React, { useEffect, useId, useRef } from 'react';
import { motion, useScroll, useSpring } from 'framer-motion';
import { prefersReducedMotionSafe } from '../lib/browserCompat';

/**
 * Brand Motion Identity Constants:
 * - TACTILE_SPRING for snappy buttons, switches, and checkboxes
 * - LUXURY_SPRING for fluid shared-element tabs and drawers
 * - LUXURY_EASE for calm editorial deceleration
 */
export const TACTILE_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 30,
  mass: 0.8,
};

export const LUXURY_SPRING = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 32,
  mass: 0.9,
};

export const LUXURY_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * Midnight Pine ambient glow atmosphere with candlelit gold, velvet crimson,
 * and emerald depth washes plus delicate film grain.
 */
export function AmbientAtmosphere({ effectsEnabled = true }: { effectsEnabled?: boolean }) {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <div
          className={`${effectsEnabled ? 'ambient-orb' : ''} absolute -top-[20vh] left-1/2 -translate-x-1/2 h-[62vh] w-[min(1280px,140vw)] rounded-full`}
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(232, 196, 118, 0.13) 0%, rgba(232, 196, 118, 0.04) 42%, rgba(5, 14, 11, 0) 74%)',
          }}
        />
        <div
          className="absolute top-[14vh] right-[-14vw] h-[52vh] w-[52vw] rounded-full opacity-80"
          style={{
            background:
              'radial-gradient(circle at center, rgba(184, 50, 66, 0.12) 0%, rgba(5, 14, 11, 0) 70%)',
          }}
        />
        <div
          className="absolute bottom-[-18vh] left-[-12vw] h-[56vh] w-[56vw] rounded-full opacity-85"
          style={{
            background:
              'radial-gradient(circle at center, rgba(24, 78, 56, 0.24) 0%, rgba(5, 14, 11, 0) 70%)',
          }}
        />
        <div
          className={`${effectsEnabled ? 'fairy-garland-line' : 'bg-[var(--color-accent-border)]'} absolute inset-x-0 top-0 h-[2px] opacity-90`}
        />
      </div>
      <div aria-hidden="true" className="grain-overlay" />
    </>
  );
}

/**
 * One-shot festive confetti burst in candlelit gold, velvet crimson, emerald, and warm ivory.
 */
export function HolidayConfettiBurst({ triggerKey }: { triggerKey: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (document.documentElement.dataset.effects !== 'on' &&
        prefersReducedMotionSafe())
    ) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = ['#F9E4AD', '#E8C476', '#B83242', '#DF5464', '#34D399', '#FAF3E4'];
    const particles = Array.from({ length: 84 }, (_, i) => {
      const originX = i % 2 === 0 ? width * 0.34 : width * 0.66;
      const originY = height * 0.28;
      const spread = (Math.random() - 0.5) * 1.45;
      const speed = 4.6 + Math.random() * 6.4;
      return {
        x: originX + (Math.random() - 0.5) * 80,
        y: originY + (Math.random() - 0.5) * 24,
        vx: Math.sin(spread) * speed * 1.4,
        vy: -Math.cos(spread) * speed - 2.4,
        w: 5 + Math.random() * 6,
        h: 3 + Math.random() * 4,
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.24,
        color: palette[i % palette.length],
        alpha: 1,
      };
    });

    let rafId = 0;
    let start: number | null = null;
    const durationMs = 2800;

    const tick = (now: number) => {
      if (start === null) start = now;
      const elapsed = Math.max(0, now - start);
      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        p.vy += 0.18;
        p.vx *= 0.992;
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.spin;
        p.alpha = Math.max(0, 1 - Math.max(0, elapsed - 1350) / 1450);

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [triggerKey]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
    />
  );
}

/**
 * Slim reading-progress line driven by Framer Motion useScroll + useSpring.
 */
export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 z-50 h-[2px] origin-left pointer-events-none"
      style={{
        scaleX,
        background: 'linear-gradient(90deg, #34d399 0%, #f9e4ad 52%, #df5464 100%)',
      }}
    />
  );
}

/**
 * Smooth scroll-triggered reveal with calm editorial deceleration.
 */
interface RevealProps {
  children: React.ReactNode;
  className?: string;
  delayMs?: number;
}

export function RevealOnScroll({ children, className = '', delayMs = 0 }: RevealProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{
        duration: 0.5,
        delay: delayMs / 1000,
        ease: LUXURY_EASE,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Tactile spring-driven switch in Candlelit Gold & Midnight Pine.
 */
interface SwitchProps {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
  id?: string;
  onText?: string;
  offText?: string;
}

export function AnimatedSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  id,
  onText,
  offText,
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="btn-motion inline-flex items-center gap-2.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap min-h-[38px]"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full border p-0.5 transition-colors duration-200 ${
          checked
            ? 'bg-[var(--color-accent)] border-[var(--color-accent)] justify-end'
            : 'bg-[var(--color-surface-subtle)] border-[var(--color-line-strong)] justify-start'
        }`}
      >
        <motion.span
          layout
          transition={TACTILE_SPRING}
          className={`inline-block h-4 w-4 rounded-full shadow-sm ${
            checked ? 'bg-[#050e0b]' : 'bg-[var(--color-ink-secondary)]'
          }`}
        />
      </span>
      {(onText || offText) && (
        <span
          className={`text-xs font-mono font-medium tabular-nums ${
            checked ? 'text-[var(--color-accent)]' : 'text-[var(--color-ink-secondary)]'
          }`}
        >
          {checked ? onText || 'TRUE' : offText || 'FALSE'}
        </span>
      )}
    </button>
  );
}

/**
 * Shared-element sliding tabs with fluid Framer Motion layoutId pill/underline.
 */
export interface SlidingTabItem<T extends string> {
  id: T;
  label: string;
  indicator?: boolean;
  title?: string;
}

interface SlidingTabsProps<T extends string> {
  items: SlidingTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  variant?: 'segmented' | 'underline';
  className?: string;
}

export function SlidingTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  variant = 'segmented',
  className = '',
}: SlidingTabsProps<T>) {
  const layoutGroupId = useId();

  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={`relative flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-[var(--color-line)] ${className}`}
      >
        {items.map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              title={item.title}
              onClick={() => onChange(item.id)}
              className={`btn-motion relative inline-flex items-center gap-1.5 px-3.5 py-3 min-h-[44px] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'text-[var(--color-accent)] font-semibold'
                  : 'text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)]'
              }`}
            >
              <span>{item.label}</span>
              {item.indicator && (
                <span
                  aria-label="Submitted"
                  className="text-[10px] font-mono text-[var(--color-ok)]"
                >
                  ✓
                </span>
              )}
              {active && (
                <motion.span
                  layoutId={`${layoutGroupId}-underline`}
                  transition={LUXURY_SPRING}
                  className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-[var(--color-accent)]"
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center gap-0.5 p-1 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] overflow-x-auto no-scrollbar max-w-full ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={item.title}
            onClick={() => onChange(item.id)}
            className={`btn-motion relative z-10 inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'text-[#050e0b] font-semibold'
                : 'text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={`${layoutGroupId}-pill`}
                transition={LUXURY_SPRING}
                className="absolute inset-0 -z-10 rounded-lg bg-[var(--color-accent)] shadow-sm"
              />
            )}
            <span>{item.label}</span>
            {item.indicator && (
              <span
                aria-label="Submitted"
                className={`text-[10px] font-mono ${active ? 'text-[#050e0b]' : 'text-[var(--color-ok)]'}`}
              >
                ✓
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Animated SVG path-draw checkmark for confirmed submissions.
 */
export function AnimatedCheckmark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <motion.circle
        cx="12"
        cy="12"
        r="9.5"
        initial={{ pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.42, ease: LUXURY_EASE }}
      />
      <motion.path
        d="M8.5 12.2l2.4 2.4 4.8-5"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.34, delay: 0.24, ease: LUXURY_EASE }}
      />
    </svg>
  );
}

/**
 * Tactile spring-physics button for primary and secondary actions.
 */
interface SpringButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export function SpringButton({
  children,
  disabled,
  className = '',
  type = 'button',
  ...rest
}: SpringButtonProps) {
  return (
    <motion.button
      type={type}
      disabled={disabled}
      whileHover={disabled ? undefined : { y: -1, scale: 1.015 }}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      transition={TACTILE_SPRING}
      className={className}
      {...(rest as React.ComponentProps<typeof motion.button>)}
    >
      {children}
    </motion.button>
  );
}

/**
 * Custom Midnight Pine & Champagne Gold spring checkbox with accessible native input.
 */
interface SpringCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function SpringCheckbox({
  checked,
  onChange,
  disabled = false,
  children,
  className = '',
}: SpringCheckboxProps) {
  return (
    <label
      className={`group flex items-start gap-3 select-none min-h-[44px] py-1 ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <span className="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <motion.span
          aria-hidden="true"
          animate={{
            scale: checked ? [0.88, 1.08, 1] : 1,
            backgroundColor: checked ? '#e8c476' : 'rgba(11, 27, 21, 0.9)',
            borderColor: checked ? '#f7de9d' : 'rgba(232, 196, 118, 0.34)',
          }}
          transition={TACTILE_SPRING}
          className="flex h-5 w-5 items-center justify-center rounded-md border shadow-sm transition-shadow peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-accent)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[var(--color-canvas)] group-hover:border-[var(--color-accent)]"
        >
          {checked && (
            <motion.svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="#050e0b"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
            >
              <motion.path
                d="M3.5 8.5l3 3 6-6.5"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.22, ease: LUXURY_EASE }}
              />
            </motion.svg>
          )}
        </motion.span>
      </span>
      <span className="text-sm text-[var(--color-ink-secondary)] leading-relaxed group-hover:text-[var(--color-ink)] transition-colors duration-150">
        {children}
      </span>
    </label>
  );
}

/**
 * Orchestrated staggered container and item for calm editorial section entrances.
 */
export function StaggerGroup({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: { staggerChildren: 0.06, delayChildren: 0.04 },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 14 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.38, ease: LUXURY_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
