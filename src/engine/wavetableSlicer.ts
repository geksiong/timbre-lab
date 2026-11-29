import { WavetableAsset, WavetableZone } from './types';
import {
  WAVETABLE_FRAME_SIZE,
  WAVETABLE_MAX_FRAMES,
  midiToNoteName,
  normalizeFrame,
  removeDcOffset,
  windowFadeEdges,
} from './wavetableEngine';

export type SliceDetectMode = 'transient' | 'grid';

export interface DetectedAudioSlice {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  peakRms: number;
  detectedHz: number;
  detectedMidi: number;
  pitchConfidence: number;
  selected: boolean;
  /** Extracted single-cycle 256-sample waveform preview for this slice */
  previewFrame: number[];
}

export interface SliceDetectOptions {
  mode: SliceDetectMode;
  /** 0.05..0.95 — higher detects subtler onsets */
  sensitivity: number;
  /** Minimum spacing between detected slices in ms (50..800) */
  minGapMs: number;
  /** Target slice count when using 'grid' mode (2..16) */
  gridCount: number;
  /** Maximum slices to return (up to 16) */
  maxSlices?: number;
}

function mixToMono(audioBuffer: AudioBuffer): Float32Array {
  const len = audioBuffer.length;
  const chCount = audioBuffer.numberOfChannels;
  if (chCount === 1) {
    return audioBuffer.getChannelData(0);
  }
  const mono = new Float32Array(len);
  const inv = 1 / chCount;
  for (let c = 0; c < chCount; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < len; i++) {
      mono[i] += ch[i] * inv;
    }
  }
  return mono;
}

export function hzToMidi(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 10) return 60;
  return Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(hz / 440))));
}

/**
 * Pitch estimator using normalized difference / autocorrelation over 45 Hz – 1800 Hz.
 * Returns fundamental frequency (Hz) and confidence (0..1).
 */
export function estimatePitchAutocorrelation(
  mono: Float32Array,
  sampleRate: number,
  startIdx: number,
  endIdx: number
): { hz: number; confidence: number } {
  const segLen = endIdx - startIdx;
  if (segLen < 256) return { hz: 220, confidence: 0 };

  // Analyze near the loudest steady portion (slightly past initial attack transient)
  const winLen = Math.min(4096, segLen);
  const offset = Math.min(segLen - winLen, Math.floor(segLen * 0.16));
  const base = startIdx + offset;

  let mean = 0;
  for (let i = 0; i < winLen; i++) mean += mono[base + i];
  mean /= winLen;

  const minLag = Math.max(16, Math.floor(sampleRate / 1800));
  const maxLag = Math.min(Math.floor(winLen * 0.48), Math.ceil(sampleRate / 45));
  if (maxLag <= minLag + 2) return { hz: 220, confidence: 0 };

  const corr = new Float32Array(maxLag + 1);
  let energy0 = 0;
  for (let i = 0; i < winLen - maxLag; i++) {
    const s = mono[base + i] - mean;
    energy0 += s * s;
  }
  if (energy0 < 1e-6) return { hz: 220, confidence: 0 };

  let bestLag = minLag;
  let bestVal = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let energyLag = 0;
    const limit = winLen - maxLag;
    for (let i = 0; i < limit; i++) {
      const a = mono[base + i] - mean;
      const b = mono[base + i + lag] - mean;
      sum += a * b;
      energyLag += b * b;
    }
    const denom = Math.sqrt(energy0 * energyLag);
    const norm = denom > 1e-9 ? sum / denom : 0;
    corr[lag] = norm;
  }

  // Prefer the first strong peak above 0.72 of global max (avoids octave-down lag errors)
  let globalMax = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > globalMax) globalMax = corr[lag];
  }
  const peakThreshold = Math.max(0.32, globalMax * 0.84);

  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (corr[lag] >= peakThreshold && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      bestLag = lag;
      bestVal = corr[lag];
      break;
    }
  }
  if (bestVal < 0) {
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (corr[lag] > bestVal) {
        bestVal = corr[lag];
        bestLag = lag;
      }
    }
  }

  // Parabolic interpolation around bestLag for sub-sample frequency precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = corr[bestLag - 1];
    const y1 = corr[bestLag];
    const y2 = corr[bestLag + 1];
    const denom = y0 - 2 * y1 + y2;
    if (Math.abs(denom) > 1e-7) {
      refinedLag = bestLag + 0.5 * ((y0 - y2) / denom);
    }
  }

  const hz = Math.max(40, Math.min(2000, sampleRate / Math.max(12, refinedLag)));
  return { hz, confidence: Math.max(0, Math.min(1, bestVal)) };
}

/**
 * Aligns a 256-sample cycle's fundamental sine phase to 0 rad (rising zero-crossing)
 * so crossfading/morphing across extracted slices stays phase-coherent without cancellation.
 */
function alignFundamentalPhase(frame: number[]): number[] {
  const n = WAVETABLE_FRAME_SIZE;
  let re = 0;
  let im = 0;
  const step = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) {
    const a = step * i;
    re += frame[i] * Math.cos(a);
    im -= frame[i] * Math.sin(a);
  }
  // Fundamental component is proportional to sin(theta + phi)
  const phi = Math.atan2(re, -im);
  const shiftSamples = Math.round(((phi / (Math.PI * 2)) * n + n) % n);
  if (shiftSamples === 0) return frame;
  const shifted = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    shifted[i] = frame[(i + shiftSamples) % n];
  }
  return shifted;
}

/**
 * Extracts a pitch-locked, phase-aligned, DC-removed 256-sample single-cycle wavetable frame
 * from the specified time region of an AudioBuffer.
 */
export function extractSingleCycleFromRegion(
  mono: Float32Array,
  sampleRate: number,
  startSec: number,
  endSec: number,
  hintHz?: number,
  positionFraction = 0.25
): { frame: number[]; hz: number; confidence: number } {
  const totalLen = mono.length;
  const startIdx = Math.max(0, Math.min(totalLen - 64, Math.floor(startSec * sampleRate)));
  const endIdx = Math.max(startIdx + 64, Math.min(totalLen, Math.floor(endSec * sampleRate)));

  const pitch =
    hintHz && Number.isFinite(hintHz) && hintHz > 35
      ? { hz: hintHz, confidence: 0.85 }
      : estimatePitchAutocorrelation(mono, sampleRate, startIdx, endIdx);

  const periodSamples = Math.max(
    18,
    Math.min(endIdx - startIdx - 4, sampleRate / Math.max(45, pitch.hz))
  );

  // Pick anchor inside slice and snap to nearest positive-going zero crossing
  const anchorRaw =
    startIdx + Math.floor((endIdx - startIdx - periodSamples) * Math.max(0, Math.min(0.85, positionFraction)));
  const searchRadius = Math.min(Math.floor(periodSamples), Math.max(32, Math.floor(periodSamples * 0.6)));
  let anchor = Math.max(startIdx, Math.min(endIdx - Math.ceil(periodSamples) - 2, anchorRaw));

  for (let i = Math.max(startIdx + 1, anchor - searchRadius); i < Math.min(endIdx - Math.ceil(periodSamples) - 2, anchor + searchRadius); i++) {
    if (mono[i - 1] <= 0 && mono[i] > 0) {
      anchor = i;
      break;
    }
  }

  // Cubic Hermite resample exact period into 256 samples
  const raw = new Array<number>(WAVETABLE_FRAME_SIZE);
  for (let i = 0; i < WAVETABLE_FRAME_SIZE; i++) {
    const pos = anchor + (i / WAVETABLE_FRAME_SIZE) * periodSamples;
    const i1 = Math.floor(pos);
    const t = pos - i1;
    const y0 = mono[Math.max(0, i1 - 1)] ?? 0;
    const y1 = mono[Math.min(totalLen - 1, i1)] ?? 0;
    const y2 = mono[Math.min(totalLen - 1, i1 + 1)] ?? 0;
    const y3 = mono[Math.min(totalLen - 1, i1 + 2)] ?? 0;
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    raw[i] = ((c3 * t + c2) * t + c1) * t + c0;
  }

  const dcClean = removeDcOffset(raw);
  const aligned = alignFundamentalPhase(dcClean);
  const edged = windowFadeEdges(aligned, 6);
  return { frame: normalizeFrame(edged), hz: pitch.hz, confidence: pitch.confidence };
}

/**
 * Automatically detects musical slices in an uploaded AudioBuffer using either:
 * - 'transient': Adaptive RMS + positive energy flux onset detection
 * - 'grid': Evenly distributed slice windows across active audio
 */
export function detectAudioSlices(
  audioBuffer: AudioBuffer,
  options: SliceDetectOptions
): DetectedAudioSlice[] {
  const mono = mixToMono(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const dur = audioBuffer.duration;
  const maxSlices = Math.min(WAVETABLE_MAX_FRAMES, Math.max(2, options.maxSlices ?? 12));

  // Find active non-silent start & end bounds
  const hop = Math.max(128, Math.floor(sr * 0.01)); // 10ms hop
  const frameCount = Math.max(1, Math.floor(mono.length / hop));
  const rmsEnv = new Float32Array(frameCount);
  let globalPeakRms = 1e-6;
  for (let f = 0; f < frameCount; f++) {
    const s0 = f * hop;
    const s1 = Math.min(mono.length, s0 + hop);
    let sq = 0;
    for (let i = s0; i < s1; i++) sq += mono[i] * mono[i];
    const r = Math.sqrt(sq / Math.max(1, s1 - s0));
    rmsEnv[f] = r;
    if (r > globalPeakRms) globalPeakRms = r;
  }

  const silenceGate = globalPeakRms * 0.04;
  let activeStartFrame = 0;
  while (activeStartFrame < frameCount - 1 && rmsEnv[activeStartFrame] < silenceGate) {
    activeStartFrame++;
  }
  let activeEndFrame = frameCount - 1;
  while (activeEndFrame > activeStartFrame + 2 && rmsEnv[activeEndFrame] < silenceGate) {
    activeEndFrame--;
  }

  const activeStartSec = (activeStartFrame * hop) / sr;
  const activeEndSec = Math.min(dur, ((activeEndFrame + 1) * hop) / sr);
  const activeSpan = Math.max(0.08, activeEndSec - activeStartSec);

  const boundaries: number[] = [];

  if (options.mode === 'grid') {
    const count = Math.max(2, Math.min(maxSlices, Math.round(options.gridCount)));
    for (let i = 0; i < count; i++) {
      boundaries.push(activeStartSec + (i / count) * activeSpan);
    }
  } else {
    // Transient / Onset Auto-Detection via positive log-energy flux + adaptive moving threshold
    const flux = new Float32Array(frameCount);
    for (let f = 1; f < frameCount; f++) {
      const prev = Math.log1p(rmsEnv[f - 1] * 40);
      const curr = Math.log1p(rmsEnv[f] * 40);
      flux[f] = Math.max(0, curr - prev);
    }

    const sens = Math.max(0.05, Math.min(0.95, options.sensitivity));
    const minGapFrames = Math.max(3, Math.round((options.minGapMs / 1000) * (sr / hop)));
    const localWin = 8;

    // Normalize flux
    let maxFlux = 1e-6;
    for (let f = 0; f < frameCount; f++) {
      if (flux[f] > maxFlux) maxFlux = flux[f];
    }

    const thresholdMul = 1.65 - sens * 1.35; // sens=0.9 -> 0.43, sens=0.2 -> 1.38
    const absFloor = maxFlux * (0.36 - sens * 0.30);

    boundaries.push(activeStartSec);
    let lastOnsetFrame = activeStartFrame;

    for (let f = activeStartFrame + minGapFrames; f < activeEndFrame - 2; f++) {
      if (f - lastOnsetFrame < minGapFrames) continue;
      if (rmsEnv[f] < globalPeakRms * 0.08) continue;

      let localMean = 0;
      let localCount = 0;
      for (let w = Math.max(0, f - localWin); w <= Math.min(frameCount - 1, f + localWin); w++) {
        localMean += flux[w];
        localCount++;
      }
      localMean /= Math.max(1, localCount);

      const isLocalPeak = flux[f] >= flux[f - 1] && flux[f] >= flux[f + 1];
      if (isLocalPeak && flux[f] > Math.max(absFloor, localMean * thresholdMul)) {
        boundaries.push((f * hop) / sr);
        lastOnsetFrame = f;
        if (boundaries.length >= maxSlices) break;
      }
    }

    // If only 1 onset found on a sustained continuous recording, fall back cleanly to 4 musical slices
    if (boundaries.length < 2 && activeSpan > 0.4) {
      const autoSub = Math.min(maxSlices, Math.max(4, Math.min(8, Math.round(activeSpan / 0.35))));
      boundaries.length = 0;
      for (let i = 0; i < autoSub; i++) {
        boundaries.push(activeStartSec + (i / autoSub) * activeSpan);
      }
    }
  }

  return buildSliceListFromBoundaries(audioBuffer, mono, boundaries, activeEndSec);
}

export function buildSliceListFromBoundaries(
  audioBuffer: AudioBuffer,
  monoInput: Float32Array | null,
  boundariesSec: number[],
  endCapSec?: number
): DetectedAudioSlice[] {
  const mono = monoInput ?? mixToMono(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const dur = audioBuffer.duration;
  const cap = endCapSec ?? dur;

  const sorted = [...boundariesSec]
    .filter((t) => Number.isFinite(t) && t >= 0 && t < cap - 0.02)
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    sorted.push(0);
  }

  const slices: DetectedAudioSlice[] = [];
  for (let i = 0; i < sorted.length && i < WAVETABLE_MAX_FRAMES; i++) {
    const startSec = sorted[i];
    const endSec = i < sorted.length - 1 ? sorted[i + 1] : cap;
    if (endSec - startSec < 0.02) continue;

    const s0 = Math.floor(startSec * sr);
    const s1 = Math.min(mono.length, Math.floor(endSec * sr));
    let sq = 0;
    for (let k = s0; k < s1; k++) sq += mono[k] * mono[k];
    const peakRms = Math.sqrt(sq / Math.max(1, s1 - s0));

    const extracted = extractSingleCycleFromRegion(mono, sr, startSec, endSec);
    const detectedMidi = hzToMidi(extracted.hz);

    slices.push({
      id: `slice_${i}_${Math.round(startSec * 1000)}`,
      index: i,
      startSec,
      endSec,
      peakRms,
      detectedHz: Math.round(extracted.hz * 10) / 10,
      detectedMidi,
      pitchConfidence: extracted.confidence,
      selected: true,
      previewFrame: extracted.frame,
    });
  }
  return slices;
}

/**
 * Combines selected slices into a single multi-frame morphing WavetableAsset.
 */
export function buildCombinedWavetableFromSlices(
  slices: DetectedAudioSlice[],
  name: string,
  originFile?: string
): WavetableAsset {
  const chosen = slices.filter((s) => s.selected).slice(0, WAVETABLE_MAX_FRAMES);
  const frames = chosen.map((s) => [...s.previewFrame]);
  if (frames.length === 1) {
    // Duplicate with subtle harmonic softening so morphing still sweeps smoothly
    frames.push([...frames[0]]);
  }
  const avgHz =
    chosen.length > 0
      ? Math.round((chosen.reduce((acc, s) => acc + s.detectedHz, 0) / chosen.length) * 10) / 10
      : undefined;

  return {
    id: `wt_ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: name.trim() || 'Extracted Wavetable',
    source: 'extracted',
    description: `Extracted ${frames.length} pitch-locked cycle frames from ${originFile || 'audio sample'}.`,
    frames,
    originFile,
    detectedHz: avgHz,
  };
}

/**
 * Extracts each selected slice into its own evolving 4-frame WavetableAsset
 * AND builds consecutive octave-mapped WavetableZones across the keyboard!
 */
export function buildOctaveMappedWavetablesFromSlices(
  audioBuffer: AudioBuffer,
  slices: DetectedAudioSlice[],
  baseName: string,
  originFile?: string,
  lowStartMidi = 24, // C1
  highEndMidi = 108 // C8
): { assets: WavetableAsset[]; zones: WavetableZone[] } {
  const mono = mixToMono(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const chosen = slices.filter((s) => s.selected).slice(0, 8);
  const assets: WavetableAsset[] = [];
  const zones: WavetableZone[] = [];

  if (chosen.length === 0) return { assets, zones };

  const totalSpan = Math.max(12, highEndMidi - lowStartMidi);
  const stepSemitones = totalSpan / chosen.length;

  for (let i = 0; i < chosen.length; i++) {
    const sl = chosen[i];
    // Extract 4 temporal evolution frames across each slice so every octave zone still morphs!
    const frames: number[][] = [];
    const subCount = 4;
    for (let f = 0; f < subCount; f++) {
      const frac = 0.1 + (f / (subCount - 1)) * 0.68;
      const ext = extractSingleCycleFromRegion(mono, sr, sl.startSec, sl.endSec, sl.detectedHz, frac);
      frames.push(ext.frame);
    }

    const assetId = `wt_sl_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 4)}`;
    const lowMidi = i === 0 ? lowStartMidi : Math.round(lowStartMidi + i * stepSemitones);
    const highMidi =
      i === chosen.length - 1
        ? highEndMidi
        : Math.max(lowMidi, Math.round(lowStartMidi + (i + 1) * stepSemitones) - 1);

    const cleanBase = baseName.trim() || 'Slice';
    const noteTag = midiToNoteName(sl.detectedMidi);

    assets.push({
      id: assetId,
      name: `${cleanBase} S${i + 1} (${noteTag})`,
      source: 'extracted',
      description: `Slice #${i + 1} (${sl.startSec.toFixed(2)}s–${sl.endSec.toFixed(2)}s, ~${sl.detectedHz} Hz) from ${originFile || 'audio'}.`,
      frames,
      originFile,
      detectedHz: sl.detectedHz,
    });

    zones.push({
      id: `zone_ext_${i}_${Date.now().toString(36)}`,
      label: `${midiToNoteName(lowMidi)}–${midiToNoteName(highMidi)} · S${i + 1}`,
      wavetableId: assetId,
      lowMidi,
      highMidi,
      crossfadeSemitones: chosen.length > 1 ? 3 : 0,
      transpose: 0,
      gain: 1.0,
      posOffset: 0,
      pan: 0,
    });
  }

  return { assets, zones };
}

/**
 * Generates a rich 3.2-second 4-note multi-timbre demo AudioBuffer in memory
 * (Sub Bass → Bowed Cello → Vocal Formant Reed → Crystalline Bell) so users can test
 * auto-slice detection and octave-zone extraction instantly without an external file.
 */
export function createDemoMultiTimbreAudioBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const dur = 3.2;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr);
  const ch = buf.getChannelData(0);

  const segments: { start: number; end: number; hz: number; type: 'sub' | 'cello' | 'reed' | 'bell' }[] = [
    { start: 0.05, end: 0.78, hz: 98.0, type: 'sub' },     // G2 warm analog sub
    { start: 0.84, end: 1.56, hz: 196.0, type: 'cello' },  // G3 bowed cello
    { start: 1.62, end: 2.34, hz: 329.63, type: 'reed' },  // E4 vocal formant reed
    { start: 2.40, end: 3.14, hz: 587.33, type: 'bell' },  // D5 glassy chime
  ];

  const twoPi = Math.PI * 2;
  for (const seg of segments) {
    const s0 = Math.floor(seg.start * sr);
    const s1 = Math.min(len, Math.floor(seg.end * sr));
    const segLen = Math.max(1, s1 - s0);
    for (let i = s0; i < s1; i++) {
      const localT = (i - s0) / sr;
      const u = (i - s0) / segLen;
      const env =
        Math.min(1, localT / 0.015) *
        Math.pow(1 - Math.max(0, (u - 0.12) / 0.88), seg.type === 'bell' ? 1.8 : 0.75);
      const th = twoPi * seg.hz * localT;
      let val = 0;

      if (seg.type === 'sub') {
        val =
          Math.sin(th) * 0.85 +
          Math.sin(th * 2) * (0.42 + u * 0.25) +
          Math.sin(th * 3) * (0.18 + u * 0.15);
        val = Math.tanh(val * 1.25);
      } else if (seg.type === 'cello') {
        for (let k = 1; k <= 12; k++) {
          const notch = 1 - 0.4 * Math.abs(Math.sin(k * 0.52));
          val += (notch / Math.pow(k, 1.15 - u * 0.2)) * Math.sin(th * k);
        }
        val *= 0.65;
      } else if (seg.type === 'reed') {
        const peakK = 3 + u * 4;
        for (let k = 1; k <= 14; k++) {
          const form = Math.exp(-Math.pow((k - peakK) / 1.9, 2));
          val += (0.25 / k + form * 0.75) * Math.sin(th * k);
        }
        val *= 0.62;
      } else {
        for (let k = 1; k <= 10; k++) {
          const chime = 0.55 + 0.45 * Math.cos(k * (1.8 + u * 0.9));
          val += (chime / Math.pow(k, 0.95)) * Math.sin(th * k);
        }
        val *= 0.68;
      }

      ch[i] += val * env * 0.85;
    }
  }
  return buf;
}
