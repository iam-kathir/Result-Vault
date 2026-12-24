export type HolidaySoundTheme = 'bells' | 'calm';
export type HolidayChimeKind = 'spark' | 'gift' | 'celebrate' | 'preview';

export const HOLIDAY_SOUND_THEME_LABELS: Record<HolidaySoundTheme, string> = {
  bells: 'Christmas bells',
  calm: 'Calm New Year',
};

const STORAGE_KEY = 'holiday_sound_theme';

let activeTheme: HolidaySoundTheme = (() => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'calm' || saved === 'bells' ? saved : 'bells';
  } catch {
    return 'bells';
  }
})();

interface AudioGraph {
  ctx: AudioContext;
  dryGain: GainNode;
  wetGain: GainNode;
  filter: BiquadFilterNode;
}

let cachedGraph: AudioGraph | null = null;

export function getHolidaySoundTheme(): HolidaySoundTheme {
  return activeTheme;
}

export function setHolidaySoundTheme(theme: HolidaySoundTheme) {
  activeTheme = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // ignore storage restrictions
  }
}

function createSoftImpulseResponse(ctx: AudioContext, seconds = 1.9, decay = 2.6): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      // Soft one-pole low-passed noise so reverb tail feels warm, never hissy
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28;
      data[i] = last * env * 0.5;
    }
  }
  return buffer;
}

function getAudioGraph(): AudioGraph | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!cachedGraph) {
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = 0.22;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3400;
    filter.Q.value = 0.5;

    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.72;

    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.34;

    const convolver = ctx.createConvolver();
    convolver.buffer = createSoftImpulseResponse(ctx);

    dryGain.connect(filter);
    wetGain.connect(convolver);
    convolver.connect(filter);
    filter.connect(master);
    master.connect(ctx.destination);

    cachedGraph = { ctx, dryGain, wetGain, filter };
  }

  if (cachedGraph.ctx.state === 'suspended') {
    void cachedGraph.ctx.resume();
  }
  return cachedGraph;
}

/**
 * Warm handbell / sleigh-bell harmonic strike with subtle inharmonic shimmer.
 */
function strikeBell(
  graph: AudioGraph,
  freq: number,
  startAt: number,
  duration: number,
  volume: number
) {
  const { ctx, dryGain, wetGain } = graph;
  // Classic handbell partial ratios (fundamental, octave, minor third-ish shimmer, crisp sparkle)
  const partials: Array<{ ratio: number; gain: number; decayMul: number }> = [
    { ratio: 1.0, gain: 0.75, decayMul: 1.0 },
    { ratio: 2.0, gain: 0.32, decayMul: 0.72 },
    { ratio: 2.756, gain: 0.14, decayMul: 0.45 },
    { ratio: 4.07, gain: 0.06, decayMul: 0.28 },
  ];

  const voiceOut = ctx.createGain();
  voiceOut.gain.setValueAtTime(1, startAt);
  voiceOut.connect(dryGain);
  voiceOut.connect(wetGain);

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * p.ratio, startAt);

    const endAt = startAt + Math.max(0.25, duration * p.decayMul);
    g.gain.setValueAtTime(0.0001, startAt);
    g.gain.linearRampToValueAtTime(volume * p.gain, startAt + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, endAt);

    osc.connect(g);
    g.connect(voiceOut);
    osc.start(startAt);
    osc.stop(endAt + 0.04);
  }
}

/**
 * Delicate sleigh-bell sparkle brush using high bandpass filtered noise.
 */
function playSleighBrush(graph: AudioGraph, startAt: number, volume = 0.05) {
  const { ctx, dryGain, wetGain } = graph;
  const len = Math.floor(ctx.sampleRate * 0.14);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const env = Math.pow(1 - i / len, 2.8);
    data[i] = (Math.random() * 2 - 1) * env;
  }

  const src = ctx.createBufferSource();
  src.buffer = buf;

  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.setValueAtTime(6400, startAt);
  band.Q.value = 3.2;

  const g = ctx.createGain();
  g.gain.setValueAtTime(volume, startAt);
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.14);

  src.connect(band);
  band.connect(g);
  g.connect(dryGain);
  g.connect(wetGain);
  src.start(startAt);
}

/**
 * Velvety warm Rhodes/celesta swell for calm New Year atmosphere.
 */
function strikeWarmPadNote(
  graph: AudioGraph,
  freq: number,
  startAt: number,
  duration: number,
  volume: number,
  attack = 0.06
) {
  const { ctx, dryGain, wetGain } = graph;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, startAt);
  out.gain.linearRampToValueAtTime(volume, startAt + attack);
  out.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  const sine = ctx.createOscillator();
  sine.type = 'sine';
  sine.frequency.setValueAtTime(freq, startAt);

  const tri = ctx.createOscillator();
  tri.type = 'triangle';
  tri.frequency.setValueAtTime(freq, startAt);

  const triGain = ctx.createGain();
  triGain.gain.value = 0.14;

  sine.connect(out);
  tri.connect(triGain);
  triGain.connect(out);
  out.connect(dryGain);
  out.connect(wetGain);

  sine.start(startAt);
  tri.start(startAt);
  sine.stop(startAt + duration + 0.08);
  tri.stop(startAt + duration + 0.08);
}

/**
 * Play a delicate seasonal sound using the active theme ('bells' or 'calm').
 */
export function playSoftHolidayChime(
  kind: HolidayChimeKind = 'spark',
  themeOverride?: HolidaySoundTheme
) {
  try {
    const graph = getAudioGraph();
    if (!graph) return;

    const theme = themeOverride || activeTheme;
    const now = graph.ctx.currentTime + 0.01;

    if (theme === 'bells') {
      graph.filter.frequency.setTargetAtTime(4200, now, 0.04);
      graph.wetGain.gain.setTargetAtTime(0.32, now, 0.04);

      if (kind === 'preview') {
        strikeBell(graph, 783.99, now, 1.35, 0.24); // G5
        strikeBell(graph, 1174.66, now + 0.11, 1.45, 0.16); // D6
        playSleighBrush(graph, now, 0.038);
      } else if (kind === 'spark') {
        const pairs = [
          [783.99, 1174.66], // G5, D6
          [880.0, 1318.51], // A5, E6
          [987.77, 1479.98], // B5, F#6
        ];
        const [a, b] = pairs[Math.floor(Math.random() * pairs.length)];
        strikeBell(graph, a, now, 1.05, 0.18);
        strikeBell(graph, b, now + 0.08, 1.15, 0.12);
        playSleighBrush(graph, now, 0.028);
      } else if (kind === 'gift') {
        // Gentle Christmas carol phrase: D5 -> G5 -> A5 -> B5
        const notes = [587.33, 783.99, 880.0, 987.77];
        notes.forEach((f, idx) => {
          strikeBell(graph, f, now + idx * 0.115, 1.55, 0.22 - idx * 0.015);
        });
        playSleighBrush(graph, now, 0.045);
        playSleighBrush(graph, now + 0.34, 0.03);
      } else {
        // Festive ascending handbell peal for confirmed submission
        const notes = [392.0, 493.88, 587.33, 783.99, 987.77, 1174.66];
        notes.forEach((f, idx) => {
          strikeBell(graph, f, now + idx * 0.095, 1.9, 0.2);
        });
        playSleighBrush(graph, now, 0.048);
        playSleighBrush(graph, now + 0.28, 0.036);
      }
      return;
    }

    // Calm New Year theme: velvety celesta & serene major-9 chord swells
    graph.filter.frequency.setTargetAtTime(1950, now, 0.06);
    graph.wetGain.gain.setTargetAtTime(0.46, now, 0.06);

    if (kind === 'preview') {
      strikeWarmPadNote(graph, 523.25, now, 1.9, 0.22, 0.07); // C5
      strikeWarmPadNote(graph, 659.25, now + 0.14, 2.1, 0.18, 0.08); // E5
      strikeWarmPadNote(graph, 783.99, now + 0.28, 2.3, 0.14, 0.1); // G5
    } else if (kind === 'spark') {
      const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 987.77, 1174.66];
      const f = pentatonic[Math.floor(Math.random() * pentatonic.length)];
      strikeWarmPadNote(graph, f, now, 1.65, 0.18, 0.055);
      strikeWarmPadNote(graph, f * 0.5, now + 0.06, 1.8, 0.07, 0.08);
    } else if (kind === 'gift') {
      // Serene Cmaj9 midnight chord blooming gently
      const chord = [261.63, 392.0, 493.88, 587.33, 659.25];
      chord.forEach((f, idx) => {
        strikeWarmPadNote(graph, f, now + idx * 0.13, 2.8, 0.16 - idx * 0.012, 0.11);
      });
    } else {
      // Peaceful hopeful New Year cadence: G -> Am7 -> Gmaj9
      strikeWarmPadNote(graph, 196.0, now, 2.4, 0.16, 0.12);
      strikeWarmPadNote(graph, 293.66, now + 0.06, 2.4, 0.13, 0.12);
      strikeWarmPadNote(graph, 392.0, now + 0.12, 2.4, 0.12, 0.12);

      strikeWarmPadNote(graph, 440.0, now + 0.55, 2.3, 0.13, 0.11);
      strikeWarmPadNote(graph, 523.25, now + 0.65, 2.3, 0.12, 0.11);
      strikeWarmPadNote(graph, 659.25, now + 0.75, 2.3, 0.11, 0.11);

      strikeWarmPadNote(graph, 493.88, now + 1.12, 3.0, 0.14, 0.12);
      strikeWarmPadNote(graph, 587.33, now + 1.24, 3.0, 0.13, 0.12);
      strikeWarmPadNote(graph, 783.99, now + 1.36, 3.1, 0.14, 0.12);
    }
  } catch {
    // ignore Web Audio blocks gracefully
  }
}
