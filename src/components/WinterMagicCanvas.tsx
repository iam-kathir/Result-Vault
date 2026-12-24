import { useEffect, useRef } from 'react';
import { playSoftHolidayChime } from '../lib/holidayAudio';
export { playSoftHolidayChime } from '../lib/holidayAudio';

interface FireworkRocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  twinkle: number;
}

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  driftPhase: number;
  driftAmp: number;
  depth: number; // 0.35 far, 0.7 mid, 1.0 near
  alpha: number;
}

interface StarDot {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
}

const PALETTE = ['#F9E4AD', '#E8C476', '#DF5464', '#34D399', '#FAF3E4', '#F5B971'];

/**
 * Full-viewport interactive Midnight Pine night sky canvas:
 * - 3-depth parallax snowfall responding gently to cursor/pointer breeze
 * - Twinkling starlight across the top sky
 * - Click/tap anywhere (on open sky) or fire burstKey for glowing trailing fireworks
 * All frame deltas, progress, and radii are strictly clamped non-negative.
 */
export function WinterMagicCanvas({
  enabled,
  chimesEnabled = false,
  interactive = true,
  burstKey = '',
  burstMode = 'normal',
}: {
  enabled: boolean;
  chimesEnabled?: boolean;
  interactive?: boolean;
  burstKey?: string;
  burstMode?: 'normal' | 'celebrate';
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spawnRef = useRef<((x: number, y: number, count?: number, speedScale?: number) => void) | null>(null);

  // Trigger celebratory bursts whenever burstKey updates
  useEffect(() => {
    if (!enabled || !burstKey || !spawnRef.current) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (burstMode === 'celebrate') {
      spawnRef.current(w * 0.25, h * 0.26, 48, 1.2);
      spawnRef.current(w * 0.75, h * 0.24, 48, 1.2);
      const t1 = window.setTimeout(() => spawnRef.current?.(w * 0.5, h * 0.2, 56, 1.3), 240);
      const t2 = window.setTimeout(() => spawnRef.current?.(w * 0.36, h * 0.34, 40, 1.05), 520);
      const t3 = window.setTimeout(() => spawnRef.current?.(w * 0.66, h * 0.32, 40, 1.05), 760);
      if (chimesEnabled) playSoftHolidayChime('celebrate');
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
        window.clearTimeout(t3);
      };
    } else {
      spawnRef.current(w * 0.5, h * 0.34, 44, 1.1);
      if (chimesEnabled) playSoftHolidayChime('gift');
    }
  }, [burstKey, burstMode, enabled, chimesEnabled]);

  useEffect(() => {
    if (!enabled) return;
    if (
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const isMobile = width < 768;
    const snowCount = isMobile ? 42 : 76;
    const starCount = isMobile ? 28 : 54;

    const flakes: SnowFlake[] = Array.from({ length: snowCount }, (_, i) => {
      const bucket = i % 3;
      const depth = bucket === 0 ? 0.38 : bucket === 1 ? 0.72 : 1.0;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: (bucket === 0 ? 1.1 : bucket === 1 ? 2.0 : 3.2) + Math.random() * 1.1,
        speedY: (18 + bucket * 16) + Math.random() * 14,
        driftPhase: Math.random() * Math.PI * 2,
        driftAmp: 10 + bucket * 14,
        depth,
        alpha: bucket === 0 ? 0.25 : bucket === 1 ? 0.45 : 0.65,
      };
    });

    const stars: StarDot[] = Array.from({ length: starCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height * 0.52,
      r: 0.7 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
      speed: 1.0 + Math.random() * 2.0,
    }));

    let rockets: FireworkRocket[] = [];
    let sparks: SparkParticle[] = [];
    let windTarget = 0;
    let windCurrent = 0;

    const spawnBurst = (cx: number, cy: number, count = 42, speedScale = 1) => {
      const mainColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
      const accentColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
      const actualCount = Math.min(sparks.length > 260 ? 20 : count, 64);

      for (let i = 0; i < actualCount; i++) {
        const angle = (Math.PI * 2 * i) / actualCount + (Math.random() - 0.5) * 0.14;
        const speed = (65 + Math.random() * 135) * speedScale * (i % 3 === 0 ? 0.65 : 1);
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 18,
          size: 1.4 + Math.random() * 2.2,
          color: i % 3 === 0 ? accentColor : mainColor,
          life: 0,
          maxLife: 0.95 + Math.random() * 0.85,
          twinkle: Math.random() * Math.PI * 2,
        });
      }
    };

    spawnRef.current = spawnBurst;

    const onPointerMove = (e: PointerEvent) => {
      const norm = (e.clientX / Math.max(1, width)) * 2 - 1;
      windTarget = norm * 32;
    };

    const onClick = (e: MouseEvent) => {
      if (!interactive) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="dialog"], header, footer, nav, table'
        )
      ) {
        return;
      }
      const x = e.clientX;
      const y = e.clientY;
      // Launch a graceful rocket up to the click point
      rockets.push({
        x: x + (Math.random() - 0.5) * 30,
        y: Math.min(height, y + 180 + Math.random() * 90),
        vx: (x - (x + (Math.random() - 0.5) * 30)) * 0.6,
        vy: -390 - Math.random() * 70,
        targetY: Math.max(40, y),
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        trail: [],
      });
      if (chimesEnabled) {
        playSoftHolidayChime('spark');
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('click', onClick);

    let rafId = 0;
    let last: number | null = null;
    let totalTime = 0;

    const tick = (now: number) => {
      if (last === null) last = now;
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      totalTime += dt;

      windCurrent += (windTarget - windCurrent) * Math.min(1, dt * 2.4);
      ctx.clearRect(0, 0, width, height);

      // 1. Soft twinkling constellation stars in the upper night sky
      for (const s of stars) {
        const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(totalTime * s.speed + s.phase));
        ctx.globalAlpha = twinkle * 0.65;
        ctx.fillStyle = '#FAF3E4';
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(0, s.r), 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Multi-depth parallax snowfall
      for (const f of flakes) {
        f.y += f.speedY * dt;
        f.x += (Math.sin(totalTime * 0.8 + f.driftPhase) * f.driftAmp + windCurrent * f.depth) * dt;
        if (f.y > height + 10) {
          f.y = -10;
          f.x = Math.random() * width;
        }
        if (f.x > width + 12) f.x = -12;
        if (f.x < -12) f.x = width + 12;

        ctx.globalAlpha = f.alpha;
        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, Math.max(0.5, f.r * 2.2));
        grad.addColorStop(0, 'rgba(255, 250, 236, 0.95)');
        grad.addColorStop(0.5, 'rgba(232, 196, 118, 0.25)');
        grad.addColorStop(1, 'rgba(255, 250, 236, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, Math.max(0, f.r * 2.2), 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Rising firework rockets
      const nextRockets: FireworkRocket[] = [];
      for (const r of rockets) {
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > 7) r.trail.shift();
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.vy += 120 * dt;

        ctx.strokeStyle = r.color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        r.trail.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.globalAlpha = 0.8;
        ctx.stroke();

        if (r.y <= r.targetY || r.vy >= -30) {
          spawnBurst(r.x, r.y, 40, 1.0);
        } else {
          nextRockets.push(r);
        }
      }
      rockets = nextRockets;

      // 4. Blooming firework sparks with subtle twinkle & gravity
      const nextSparks: SparkParticle[] = [];
      for (const p of sparks) {
        p.life = Math.max(0, p.life + dt);
        if (p.life >= p.maxLife) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(0.96, dt * 60);
        p.vy = p.vy * Math.pow(0.96, dt * 60) + 68 * dt;

        const progress = Math.max(0, Math.min(1, p.life / p.maxLife));
        const fade = Math.max(0, (1 - progress) * (0.72 + 0.28 * Math.sin(totalTime * 18 + p.twinkle)));
        const radius = Math.max(0, p.size * (1 - progress * 0.55));

        ctx.globalAlpha = fade;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();

        nextSparks.push(p);
      }
      sparks = nextSparks;
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      spawnRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('click', onClick);
      ctx.clearRect(0, 0, width, height);
    };
  }, [enabled, chimesEnabled, interactive]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-20 h-full w-full"
    />
  );
}
