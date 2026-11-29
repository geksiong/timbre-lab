import { WavetableAsset, WavetableWarpMode, WavetableZone } from './types';

export const WAVETABLE_FRAME_SIZE = 256;
export const WAVETABLE_MAX_FRAMES = 16;
export const WAVETABLE_HARMONICS_COUNT = 32;

export const WAVETABLE_WARP_MODES: { value: WavetableWarpMode; label: string }[] = [
  { value: 'none', label: 'Clean (Linear Phase)' },
  { value: 'bend', label: 'Asymmetric Bend' },
  { value: 'sync', label: 'Hard Sync Sweep' },
  { value: 'pwm', label: 'Phase Squeeze (PWM)' },
  { value: 'fold', label: 'Spectral Wavefold' },
  { value: 'quantize', label: 'PPG Step Quantize' },
];

export const WAVETABLE_WARP_INDEX: Record<WavetableWarpMode, number> = {
  none: 0,
  bend: 1,
  sync: 2,
  pwm: 3,
  fold: 4,
  quantize: 5,
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[clamped % 12]}${octave}`;
}

export function normalizeFrame(samples: number[], targetPeak = 0.94): number[] {
  const out = new Array<number>(WAVETABLE_FRAME_SIZE).fill(0);
  let peak = 0;
  for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
    const v = Number.isFinite(samples[i]) ? samples[i] : 0;
    out[i] = v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  if (peak < 1e-5) {
    for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
      out[i] = Math.sin((i / WAVETABLE_FRAME_SIZE) * Math.PI * 2) * targetPeak;
    }
    return out;
  }
  const scale = targetPeak / peak;
  for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
    out[i] = Math.round(out[i] * scale * 10000) / 10000;
  }
  return out;
}

export function removeDcOffset(samples: number[]): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Number.isFinite(samples[i]) ? samples[i] : 0;
  }
  const mean = sum / n;
  return samples.slice(0, n).map((v) => (Number.isFinite(v) ? v - mean : 0));
}

export function smoothFrame(samples: number[], passes = 2): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  let cur = samples.slice(0, n);
  for (let p = 0; p < passes; p++) {
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const self = cur[i];
      const nxt = cur[(i + 1) % n];
      next[i] = prev * 0.25 + self * 0.5 + nxt * 0.25;
    }
    cur = next;
  }
  return normalizeFrame(removeDcOffset(cur));
}

export function invertFrame(samples: number[]): number[] {
  return samples.slice(0, WAVETABLE_FRAME_SIZE).map((v) => -v);
}

export function reverseFrame(samples: number[]): number[] {
  return samples.slice(0, WAVETABLE_FRAME_SIZE).reverse();
}

export function mirrorFrame(samples: number[]): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  const half = n >> 1;
  const out = new Array<number>(n);
  for (let i = 0; i < half; i++) {
    const v = samples[i] ?? 0;
    out[i] = v;
    out[n - 1 - i] = -v;
  }
  return normalizeFrame(removeDcOffset(out));
}

export function wavefoldFrame(samples: number[], drive = 2.4): number[] {
  const out = samples.slice(0, WAVETABLE_FRAME_SIZE).map((v) => Math.sin(v * drive * (Math.PI * 0.65)));
  return normalizeFrame(removeDcOffset(out));
}

export function bitcrushFrame(samples: number[], steps = 10): number[] {
  const q = Math.max(2, steps);
  const out = samples.slice(0, WAVETABLE_FRAME_SIZE).map((v) => Math.round(v * q) / q);
  return normalizeFrame(removeDcOffset(out));
}

export function windowFadeEdges(samples: number[], fadeSamples = 14): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  const out = samples.slice(0, n);
  const f = Math.min(n >> 2, Math.max(2, fadeSamples));
  for (let i = 0; i < f; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / f));
    out[i] *= w;
    out[n - 1 - i] *= w;
  }
  return normalizeFrame(removeDcOffset(out));
}

export type StandardWaveShape =
  | 'sine'
  | 'triangle'
  | 'saw'
  | 'square'
  | 'pulse'
  | 'organ'
  | 'formant'
  | 'bell';

export function generateStandardWaveFrame(shape: StandardWaveShape): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  const raw = new Array<number>(n).fill(0);
  const twoPi = Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const th = p * twoPi;
    if (shape === 'sine') {
      raw[i] = Math.sin(th);
    } else if (shape === 'triangle') {
      raw[i] = p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
    } else if (shape === 'saw') {
      let s = 0;
      for (let k = 1; k <= 32; k++) s += (1 / k) * Math.sin(th * k);
      raw[i] = s;
    } else if (shape === 'square') {
      let s = 0;
      for (let k = 1; k <= 31; k += 2) s += (1 / k) * Math.sin(th * k);
      raw[i] = s;
    } else if (shape === 'pulse') {
      let s = 0;
      for (let k = 1; k <= 32; k++) s += (Math.sin(k * Math.PI * 0.22) / k) * Math.sin(th * k);
      raw[i] = s;
    } else if (shape === 'organ') {
      const bars = [1, 0.85, 0.72, 0.58, 0.08, 0.44, 0.05, 0.36, 0, 0, 0, 0.2, 0, 0, 0, 0.14];
      let s = 0;
      for (let k = 0; k < bars.length; k++) s += bars[k] * Math.sin(th * (k + 1));
      raw[i] = s;
    } else if (shape === 'formant') {
      let s = 0;
      for (let k = 1; k <= 24; k++) {
        const g1 = Math.exp(-Math.pow((k - 3.5) / 1.8, 2));
        const g2 = 0.6 * Math.exp(-Math.pow((k - 9.5) / 2.2, 2));
        s += (0.3 / Math.sqrt(k) + g1 + g2) * Math.sin(th * k);
      }
      raw[i] = s;
    } else {
      // bell
      let s = 0;
      for (let k = 1; k <= 20; k++) {
        const chime = 0.5 + 0.5 * Math.cos(k * 2.1);
        s += (chime / Math.pow(k, 0.85)) * Math.sin(th * k);
      }
      raw[i] = s;
    }
  }
  return normalizeFrame(removeDcOffset(raw));
}

export interface HarmonicSpectrum {
  magnitudes: number[]; // length 32, normalized 0..1
  phases: number[]; // length 32, radians (-PI..PI)
}

/** Computes 32-partial harmonic magnitudes & phases via DFT for the active single-cycle frame. */
export function computeFrameHarmonics(
  frame: number[],
  count = WAVETABLE_HARMONICS_COUNT
): HarmonicSpectrum {
  const n = WAVETABLE_FRAME_SIZE;
  const twoPiOverN = (Math.PI * 2) / n;
  const rawMags = new Array<number>(count).fill(0);
  const phases = new Array<number>(count).fill(0);
  let maxMag = 1e-6;

  for (let k = 1; k <= count; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const x = frame[i] ?? 0;
      const angle = twoPiOverN * k * i;
      re += x * Math.cos(angle);
      im -= x * Math.sin(angle);
    }
    const mag = (2 / n) * Math.hypot(re, im);
    rawMags[k - 1] = mag;
    // Phase relative to sin(k*theta): x(i) = sum M_k sin(k*theta + phi_k)
    phases[k - 1] = Math.atan2(re, -im);
    if (mag > maxMag) maxMag = mag;
  }

  const magnitudes = rawMags.map((m) => Math.max(0, Math.min(1, m / maxMag)));
  return { magnitudes, phases };
}

/** Synthesizes a 256-sample single-cycle frame from 32 harmonic magnitudes & optional phases. */
export function synthesizeFrameFromHarmonics(
  magnitudes: number[],
  phases?: number[]
): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  const twoPi = Math.PI * 2;
  const out = new Array<number>(n).fill(0);
  const count = Math.min(WAVETABLE_HARMONICS_COUNT, magnitudes.length);

  for (let i = 0; i < n; i++) {
    const th = (i / n) * twoPi;
    let sum = 0;
    for (let k = 0; k < count; k++) {
      const m = magnitudes[k];
      if (m > 0.001) {
        const ph = phases?.[k] ?? 0;
        sum += m * Math.sin(th * (k + 1) + ph);
      }
    }
    out[i] = sum;
  }
  return normalizeFrame(removeDcOffset(out));
}

/** Linearly morph-interpolates all intermediate frames between frame 0 and the last frame. */
export function morphInterpolateFrames(frames: number[][]): number[][] {
  if (frames.length <= 2) return frames.map((f) => [...f]);
  const first = frames[0];
  const last = frames[frames.length - 1];
  const out: number[][] = [];
  for (let f = 0; f < frames.length; f++) {
    const t = f / (frames.length - 1);
    const frame = new Array<number>(WAVETABLE_FRAME_SIZE);
    for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
      frame[i] = (first[i] ?? 0) * (1 - t) + (last[i] ?? 0) * t;
    }
    out.push(normalizeFrame(removeDcOffset(frame)));
  }
  return out;
}

/** Applies a real-time phase warp transform matching the AudioWorklet warp engine. */
export function applyPhaseWarp(phase: number, mode: WavetableWarpMode, amount: number): number {
  const p = ((phase % 1) + 1) % 1;
  const a = Math.max(0, Math.min(1, amount));
  if (mode === 'none' || a <= 0.001) return p;
  if (mode === 'bend') {
    const k = 0.15 + a * 0.72;
    return p < k ? 0.5 * (p / k) : 0.5 + 0.5 * ((p - k) / (1 - k));
  }
  if (mode === 'sync') {
    const ratio = 1 + a * 5.0;
    return (p * ratio) % 1;
  }
  if (mode === 'pwm') {
    const squeeze = 1 + a * 3.5;
    const sp = p * squeeze;
    return sp < 1 ? sp : 0.999;
  }
  if (mode === 'fold') {
    const folded = p * (1 + a * 3.0);
    const seg = Math.floor(folded);
    const frac = folded - seg;
    return seg % 2 === 0 ? frac : 1 - frac;
  }
  // quantize
  const steps = Math.max(4, Math.round(48 - a * 42));
  return Math.floor(p * steps) / steps;
}

/** Evaluates a preview waveform for UI scopes / ModuleVisualizer. */
export function evaluateWavetablePreview(
  asset: WavetableAsset,
  position: number,
  warpMode: WavetableWarpMode = 'none',
  warpAmount = 0,
  numPoints = 144
): number[] {
  const frames = asset.frames.length > 0 ? asset.frames : [generateStandardWaveFrame('sine')];
  const pos = Math.max(0, Math.min(1, position));
  const scaled = pos * Math.max(0, frames.length - 1);
  const f0 = Math.floor(scaled);
  const f1 = Math.min(frames.length - 1, f0 + 1);
  const fMix = scaled - f0;
  const buf0 = frames[f0];
  const buf1 = frames[f1];
  const n = buf0.length || WAVETABLE_FRAME_SIZE;

  const out = new Array<number>(numPoints);
  for (let i = 0; i < numPoints; i++) {
    const ph = applyPhaseWarp(i / numPoints, warpMode, warpAmount);
    const idxF = ph * n;
    const i0 = Math.floor(idxF) % n;
    const i1 = (i0 + 1) % n;
    const frac = idxF - Math.floor(idxF);
    const s0 = buf0[i0] * (1 - frac) + buf0[i1] * frac;
    const s1 = buf1[i0] * (1 - frac) + buf1[i1] * frac;
    out[i] = s0 * (1 - fMix) + s1 * fMix;
  }
  return out;
}

/** Computes equal-power key-range weight (0..1) for a MIDI note against a WavetableZone. */
export function computeZoneWeight(midi: number, zone: WavetableZone): number {
  if (zone.muted) return 0;
  const lo = Math.min(zone.lowMidi, zone.highMidi);
  const hi = Math.max(zone.lowMidi, zone.highMidi);
  if (midi >= lo && midi <= hi) return 1;
  const xf = Math.max(0, Math.min(12, zone.crossfadeSemitones || 0));
  if (xf <= 0) return 0;
  if (midi < lo && midi >= lo - xf) {
    const t = (midi - (lo - xf)) / xf;
    return Math.sin(t * Math.PI * 0.5);
  }
  if (midi > hi && midi <= hi + xf) {
    const t = (hi + xf - midi) / xf;
    return Math.sin(t * Math.PI * 0.5);
  }
  return 0;
}

// ============================================================================
// Factory Wavetable Library (8 rich 8-frame x 256-sample wavetables)
// ============================================================================

function buildFactoryWavetable(
  id: string,
  name: string,
  description: string,
  frameBuilder: (pos: number, i: number, n: number) => number,
  frameCount = 8
): WavetableAsset {
  const frames: number[][] = [];
  for (let f = 0; f < frameCount; f++) {
    const pos = frameCount <= 1 ? 0 : f / (frameCount - 1);
    const raw = new Array<number>(WAVETABLE_FRAME_SIZE);
    for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
      raw[i] = frameBuilder(pos, i, WAVETABLE_FRAME_SIZE);
    }
    frames.push(normalizeFrame(removeDcOffset(raw)));
  }
  return { id, name, source: 'factory', description, frames };
}

export const FACTORY_WAVETABLES: WavetableAsset[] = [
  buildFactoryWavetable(
    'wt-sub-foundation',
    'Sub Analog Foundation',
    'Deep fundamental weight morphing into warm saturated fifths and sub-octave grit — ideal for C0–B2 bass octaves.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = Math.sin(th) * 1.0 + (0.35 + pos * 0.55) * Math.sin(th * 2);
      v += pos * 0.55 * Math.sin(th * 3) + Math.max(0, pos - 0.25) * 0.45 * Math.sin(th * 4);
      v += Math.max(0, pos - 0.5) * 0.3 * Math.sin(th * 6);
      return Math.tanh(v * (1 + pos * 1.15));
    }
  ),
  buildFactoryWavetable(
    'wt-analog-morph',
    'Classic Analog Morph',
    'Sine → Triangle → Warm Saw → Hollow Square → Narrow PWM pulse across 8 frames.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = 0;
      for (let k = 1; k <= 24; k++) {
        const wTri = k % 2 === 1 ? (k % 4 === 1 ? 1 : -1) / (k * k) : 0;
        const wSaw = 1 / k;
        const wSq = k % 2 === 1 ? 1 / k : 0;
        const wPulse = Math.sin(k * 0.19 * Math.PI) / (k * 0.45);
        let a = 0;
        if (pos < 0.25) {
          const t = pos * 4;
          a = (k === 1 ? 1 - t : 0) + wTri * t;
        } else if (pos < 0.55) {
          const t = (pos - 0.25) / 0.3;
          a = wTri * (1 - t) + wSaw * t;
        } else if (pos < 0.8) {
          const t = (pos - 0.55) / 0.25;
          a = wSaw * (1 - t) + wSq * t;
        } else {
          const t = (pos - 0.8) / 0.2;
          a = wSq * (1 - t) + wPulse * t;
        }
        v += a * Math.sin(th * k);
      }
      return v;
    }
  ),
  buildFactoryWavetable(
    'wt-bowed-silk',
    'Bowed Cello Overtones',
    'Sul-tasto velvety warmth sweeping into sul-ponticello bow edge with natural bridge comb notches.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = 0;
      for (let k = 1; k <= 24; k++) {
        const notch = 1 - 0.48 * Math.abs(Math.sin(k * (0.3 + pos * 0.9)));
        const slope = 1 / Math.pow(k, 1.48 - pos * 0.72);
        v += notch * slope * Math.sin(th * k);
      }
      return v;
    }
  ),
  buildFactoryWavetable(
    'wt-vocal-choir',
    'Vocal Formant Choir',
    'Singing throat formant sweep morphing smoothly from warm Oo → Ah → bright Ee choir.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      const c1 = 2.0 + pos * 9.5;
      const c2 = 6.5 + Math.sin(pos * Math.PI) * 7.0;
      let v = 0;
      for (let k = 1; k <= 24; k++) {
        const g1 = Math.exp(-Math.pow((k - c1) / 2.0, 2));
        const g2 = 0.55 * Math.exp(-Math.pow((k - c2) / 2.5, 2));
        v += (0.32 / Math.pow(k, 0.85) + g1 + g2) * Math.sin(th * k);
      }
      return v;
    }
  ),
  buildFactoryWavetable(
    'wt-glass-chime',
    'Crystalline Bell & Glass',
    'Glassy upper-octave bell partials evolving into shimmering harmonic chimes — shines on C5–C8.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = 0;
      for (let k = 1; k <= 22; k++) {
        const odd = k % 2 === 1 ? 1.0 : 0.35 + pos * 0.65;
        const cluster = 0.5 + 0.5 * Math.cos(k * (1.15 + pos * 2.1));
        const tilt = 1 / Math.pow(k, 1.3 - pos * 0.55);
        v += odd * cluster * tilt * Math.sin(th * k);
      }
      return v;
    }
  ),
  buildFactoryWavetable(
    'wt-ppg-wavefold',
    'PPG Digital Wavefold',
    'Phase-distorted West-Coast wavefold harmonics reminiscent of vintage 1980s PPG & Waldorf wavetables.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      const fold = 1.0 + pos * 4.5;
      const modRatio = 1 + Math.floor(pos * 3.99);
      const pm = Math.sin(th + Math.sin(th * modRatio) * (0.25 + pos * 1.55));
      return Math.sin(pm * fold * 0.88);
    }
  ),
  buildFactoryWavetable(
    'wt-brass-flare',
    'Orchestral Brass Flare',
    'Soft muted horn blooming into brilliant bright brass overtone harmonics.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = 0;
      const maxH = Math.round(4 + pos * 20);
      for (let k = 1; k <= maxH; k++) {
        const flare = Math.exp(-Math.pow((k - (2 + pos * 6)) / (2.4 + pos * 4), 2));
        v += (0.5 / Math.pow(k, 1.15 - pos * 0.45) + flare * 0.55) * Math.sin(th * k);
      }
      return v;
    }
  ),
  buildFactoryWavetable(
    'wt-hollow-reed',
    'Hollow Bamboo & Reed',
    'Odd-harmonic cylindrical bore spectra transitioning from breathy wood flute to expressive oboe reed.',
    (pos, i, n) => {
      const th = (i / n) * Math.PI * 2;
      let v = 0;
      for (let k = 1; k <= 20; k++) {
        const evenWeight = k % 2 === 1 ? 1.0 : pos * 0.72;
        const slope = 1 / Math.pow(k, 1.28 - pos * 0.48);
        v += evenWeight * slope * Math.sin(th * k);
      }
      return v;
    }
  ),
];

export function resolveWavetableAsset(
  wavetableId: string,
  customTables?: WavetableAsset[]
): WavetableAsset {
  if (customTables) {
    const foundCustom = customTables.find((t) => t.id === wavetableId);
    if (foundCustom && foundCustom.frames.length > 0) return foundCustom;
  }
  const foundFactory = FACTORY_WAVETABLES.find((t) => t.id === wavetableId);
  if (foundFactory) return foundFactory;
  return FACTORY_WAVETABLES[1]; // Classic Analog Morph fallback
}

export function getAllWavetableAssets(customTables?: WavetableAsset[]): WavetableAsset[] {
  const byId = new Map<string, WavetableAsset>();
  for (const ft of FACTORY_WAVETABLES) {
    byId.set(ft.id, ft);
  }
  if (customTables) {
    for (const ct of customTables) {
      if (ct && ct.id && Array.isArray(ct.frames) && ct.frames.length > 0) {
        byId.set(ct.id, ct);
      }
    }
  }
  return Array.from(byId.values());
}

export function createDefaultZones(): WavetableZone[] {
  return [
    {
      id: 'zone_low',
      label: 'Bass Octaves',
      wavetableId: 'wt-sub-foundation',
      lowMidi: 24, // C1
      highMidi: 47, // B2
      crossfadeSemitones: 3,
      transpose: 0,
      gain: 1.0,
      posOffset: 0,
      pan: 0,
    },
    {
      id: 'zone_mid',
      label: 'Mid Body',
      wavetableId: 'wt-bowed-silk',
      lowMidi: 48, // C3
      highMidi: 71, // B4
      crossfadeSemitones: 4,
      transpose: 0,
      gain: 0.95,
      posOffset: 0,
      pan: 0,
    },
    {
      id: 'zone_high',
      label: 'Upper Shimmer',
      wavetableId: 'wt-glass-chime',
      lowMidi: 72, // C5
      highMidi: 108, // C8
      crossfadeSemitones: 4,
      transpose: 0,
      gain: 0.9,
      posOffset: 0.1,
      pan: 0,
    },
  ];
}

export const DEFAULT_ZONES_JSON = JSON.stringify(createDefaultZones());

export function serializeZones(zones: WavetableZone[]): string {
  return JSON.stringify(zones);
}

export function parseZones(raw: unknown): WavetableZone[] {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const clean: WavetableZone[] = [];
        for (let i = 0; i < parsed.length; i++) {
          const item = parsed[i];
          if (!item || typeof item !== 'object') continue;
          const z = item as Record<string, unknown>;
          const low = Math.max(0, Math.min(127, Math.round(Number(z.lowMidi ?? 24))));
          const high = Math.max(low, Math.min(127, Math.round(Number(z.highMidi ?? 108))));
          clean.push({
            id: typeof z.id === 'string' && z.id ? z.id : `zone_${i}`,
            label: typeof z.label === 'string' && z.label ? z.label : `Zone ${i + 1}`,
            wavetableId:
              typeof z.wavetableId === 'string' && z.wavetableId
                ? z.wavetableId
                : 'wt-analog-morph',
            lowMidi: low,
            highMidi: high,
            crossfadeSemitones: Math.max(0, Math.min(12, Math.round(Number(z.crossfadeSemitones ?? 3)))),
            transpose: Math.max(-24, Math.min(24, Math.round(Number(z.transpose ?? 0)))),
            gain: Math.max(0, Math.min(1.5, Number.isFinite(Number(z.gain)) ? Number(z.gain) : 1.0)),
            posOffset: Math.max(-1, Math.min(1, Number.isFinite(Number(z.posOffset)) ? Number(z.posOffset) : 0)),
            pan: Math.max(-1, Math.min(1, Number.isFinite(Number(z.pan)) ? Number(z.pan) : 0)),
            muted: Boolean(z.muted),
          });
        }
        if (clean.length > 0) return clean;
      }
    } catch {
      // fall through to default
    }
  }
  return createDefaultZones();
}
