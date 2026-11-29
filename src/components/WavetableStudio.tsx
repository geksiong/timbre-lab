import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AudioWaveform,
  Copy,
  Layers,
  Pencil,
  Play,
  Plus,
  Scissors,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { WAVETABLE_PRESETS } from '../data/wavetablePresets';
import { SynthEngine } from '../engine/SynthEngine';
import {
  SynthNode,
  SynthPatch,
  WavetableAsset,
  WavetableWarpMode,
  WavetableZone,
} from '../engine/types';
import {
  FACTORY_WAVETABLES,
  StandardWaveShape,
  WAVETABLE_FRAME_SIZE,
  WAVETABLE_MAX_FRAMES,
  WAVETABLE_WARP_MODES,
  bitcrushFrame,
  computeFrameHarmonics,
  computeZoneWeight,
  evaluateWavetablePreview,
  generateStandardWaveFrame,
  getAllWavetableAssets,
  invertFrame,
  midiToNoteName,
  mirrorFrame,
  morphInterpolateFrames,
  normalizeFrame,
  parseZones,
  removeDcOffset,
  resolveWavetableAsset,
  reverseFrame,
  serializeZones,
  smoothFrame,
  synthesizeFrameFromHarmonics,
  wavefoldFrame,
  windowFadeEdges,
} from '../engine/wavetableEngine';
import {
  DetectedAudioSlice,
  SliceDetectMode,
  buildCombinedWavetableFromSlices,
  buildOctaveMappedWavetablesFromSlices,
  buildSliceListFromBoundaries,
  createDemoMultiTimbreAudioBuffer,
  detectAudioSlices,
} from '../engine/wavetableSlicer';
import { PrecisionSlider } from './PrecisionSlider';

type StudioSubTab = 'editor' | 'zones' | 'slicer';
type DrawTool = 'freehand' | 'line' | 'smooth';
type EditCanvasMode = 'waveform' | 'harmonics';

interface WavetableStudioProps {
  patch: SynthPatch;
  selectedNodeId: string | null;
  activeNotes: number[];
  engine: SynthEngine;
  theme?: 'light' | 'dark';
  onSelectNode: (nodeId: string) => void;
  onUpdateNodeParam: (
    nodeId: string,
    key: string,
    value: number | string | boolean,
    recordHistory?: boolean
  ) => void;
  onUpsertWavetable: (asset: WavetableAsset, recordHistory?: boolean) => void;
  onUpsertManyWavetables: (assets: WavetableAsset[]) => void;
  onDeleteWavetable: (wavetableId: string) => void;
  onAddWavetableSynthToPatch: () => void;
  onLoadPreset: (preset: SynthPatch) => void;
  onBackToPatchbay: () => void;
  onShowNotice: (msg: string) => void;
}

const ZONE_BAR_COLORS = [
  { bg: 'bg-amber-500/22 dark:bg-amber-400/20', border: 'border-amber-600/60 dark:border-amber-400/60', text: 'text-amber-900 dark:text-amber-200', fade: 'bg-amber-500/10' },
  { bg: 'bg-cyan-500/22 dark:bg-cyan-400/20', border: 'border-cyan-600/60 dark:border-cyan-400/60', text: 'text-cyan-900 dark:text-cyan-200', fade: 'bg-cyan-500/10' },
  { bg: 'bg-emerald-500/22 dark:bg-emerald-400/20', border: 'border-emerald-600/60 dark:border-emerald-400/60', text: 'text-emerald-900 dark:text-emerald-200', fade: 'bg-emerald-500/10' },
  { bg: 'bg-indigo-500/22 dark:bg-indigo-400/20', border: 'border-indigo-600/60 dark:border-indigo-400/60', text: 'text-indigo-900 dark:text-indigo-200', fade: 'bg-indigo-500/10' },
  { bg: 'bg-rose-500/22 dark:bg-rose-400/20', border: 'border-rose-600/60 dark:border-rose-400/60', text: 'text-rose-900 dark:text-rose-200', fade: 'bg-rose-500/10' },
  { bg: 'bg-violet-500/22 dark:bg-violet-400/20', border: 'border-violet-600/60 dark:border-violet-400/60', text: 'text-violet-900 dark:text-violet-200', fade: 'bg-violet-500/10' },
];

const MIDI_OPTIONS: { midi: number; label: string }[] = Array.from({ length: 97 }, (_, idx) => {
  const midi = 12 + idx; // C0..C8
  return { midi, label: `${midiToNoteName(midi)} (${midi})` };
});

const KEY_RANGE_MIN = 24; // C1
const KEY_RANGE_MAX = 108; // C8
const KEY_RANGE_SPAN = KEY_RANGE_MAX - KEY_RANGE_MIN;

function isBlackKey(midi: number): boolean {
  const pc = midi % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

function frameToSvgPath(frame: number[], w: number, h: number): string {
  if (!frame || frame.length === 0) return '';
  const mid = h / 2;
  const amp = mid - 3;
  const step = Math.max(1, Math.floor(frame.length / 72));
  const pts: string[] = [];
  for (let i = 0; i < frame.length; i += step) {
    const x = (i / (frame.length - 1)) * w;
    const y = mid - Math.max(-1, Math.min(1, frame[i])) * amp;
    pts.push(`${pts.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export const WavetableStudio: React.FC<WavetableStudioProps> = ({
  patch,
  selectedNodeId,
  activeNotes,
  engine,
  theme = 'light',
  onSelectNode,
  onUpdateNodeParam,
  onUpsertWavetable,
  onUpsertManyWavetables,
  onDeleteWavetable,
  onAddWavetableSynthToPatch,
  onLoadPreset,
  onBackToPatchbay,
  onShowNotice,
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>('editor');

  // Identify all wavetableSynth nodes in this instrument
  const wtNodes = useMemo<SynthNode[]>(
    () => patch.nodes.filter((n) => n.type === 'wavetableSynth'),
    [patch.nodes]
  );

  const activeWtNode = useMemo<SynthNode | null>(() => {
    if (wtNodes.length === 0) return null;
    const selected = wtNodes.find((n) => n.id === selectedNodeId);
    return selected ?? wtNodes[0];
  }, [wtNodes, selectedNodeId]);

  const zones = useMemo<WavetableZone[]>(
    () => (activeWtNode ? parseZones(activeWtNode.params.zonesJson) : []),
    [activeWtNode]
  );

  const allTables = useMemo(
    () => getAllWavetableAssets(patch.wavetables),
    [patch.wavetables]
  );
  const customTables = useMemo(
    () => (patch.wavetables ?? []).filter((t) => t && t.frames && t.frames.length > 0),
    [patch.wavetables]
  );

  // Selected wavetable & frame in Editor
  const [selectedTableId, setSelectedTableId] = useState<string>(
    () => zones[0]?.wavetableId || FACTORY_WAVETABLES[1].id
  );
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);
  const [drawTool, setDrawTool] = useState<DrawTool>('freehand');
  const [canvasMode, setCanvasMode] = useState<EditCanvasMode>('waveform');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');

  // Keep selectedTableId valid when switching patches or nodes
  useEffect(() => {
    if (!allTables.some((t) => t.id === selectedTableId)) {
      setSelectedTableId(zones[0]?.wavetableId || FACTORY_WAVETABLES[0].id);
      setSelectedFrameIdx(0);
    }
  }, [allTables, selectedTableId, zones]);

  const activeTable = useMemo(
    () => resolveWavetableAsset(selectedTableId, patch.wavetables),
    [selectedTableId, patch.wavetables]
  );

  const safeFrameIdx = Math.max(0, Math.min(activeTable.frames.length - 1, selectedFrameIdx));
  const activeFrame = activeTable.frames[safeFrameIdx] ?? generateStandardWaveFrame('sine');

  useEffect(() => {
    setRenameDraft(activeTable.name);
  }, [activeTable.id, activeTable.name]);

  useEffect(() => {
    if (zones.length > 0 && (!selectedZoneId || !zones.some((z) => z.id === selectedZoneId))) {
      setSelectedZoneId(zones[0].id);
    }
  }, [zones, selectedZoneId]);

  // Audition helper (hold-to-play note)
  const auditionNoteRef = useRef<number | null>(null);
  const stopAuditionNote = useCallback(() => {
    if (auditionNoteRef.current !== null) {
      engine.noteOff(auditionNoteRef.current);
      auditionNoteRef.current = null;
    }
  }, [engine]);

  const startAuditionNote = useCallback(
    (midi: number) => {
      stopAuditionNote();
      auditionNoteRef.current = midi;
      void engine.noteOn(midi, 102);
    },
    [engine, stopAuditionNote]
  );

  useEffect(() => {
    return () => {
      stopAuditionNote();
    };
  }, [stopAuditionNote]);

  // Helper to commit edits to active wavetable.
  // If editing a factory wavetable, automatically clones it as an editable custom copy and rebinds matching zones.
  const commitTableFrames = useCallback(
    (nextFrames: number[][], recordHistory = true) => {
      const sanitizedFrames = nextFrames.slice(0, WAVETABLE_MAX_FRAMES).map((f) => {
        if (f.length === WAVETABLE_FRAME_SIZE) return f;
        return normalizeFrame(f);
      });

      if (activeTable.source === 'factory') {
        const clonedId = `wt_edit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`;
        const cloned: WavetableAsset = {
          id: clonedId,
          name: `${activeTable.name} (Edited)`,
          source: 'edited',
          description: `Edited copy of ${activeTable.name}`,
          frames: sanitizedFrames,
        };
        engine.updateWavetableAsset(cloned);
        onUpsertWavetable(cloned, true);
        setSelectedTableId(clonedId);

        // Automatically point any zone on activeWtNode that used the factory table to the new edited copy
        if (activeWtNode) {
          const curZones = parseZones(activeWtNode.params.zonesJson);
          if (curZones.some((z) => z.wavetableId === activeTable.id)) {
            const updatedZones = curZones.map((z) =>
              z.wavetableId === activeTable.id ? { ...z, wavetableId: clonedId } : z
            );
            onUpdateNodeParam(activeWtNode.id, 'zonesJson', serializeZones(updatedZones), false);
          }
        }
        onShowNotice(`Cloned "${activeTable.name}" into custom wavetable for live editing`);
        return;
      }

      const updated: WavetableAsset = {
        ...activeTable,
        frames: sanitizedFrames,
      };
      engine.updateWavetableAsset(updated);
      onUpsertWavetable(updated, recordHistory);
    },
    [activeTable, activeWtNode, engine, onShowNotice, onUpdateNodeParam, onUpsertWavetable]
  );

  const updateCurrentFrame = useCallback(
    (nextFrame: number[], recordHistory = true) => {
      const nextFrames = activeTable.frames.map((f, idx) =>
        idx === safeFrameIdx ? nextFrame : f
      );
      commitTableFrames(nextFrames, recordHistory);
    },
    [activeTable.frames, commitTableFrames, safeFrameIdx]
  );

  // ============================================================================
  // Interactive Time-Domain Draw Canvas
  // ============================================================================
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawStateRef = useRef<{
    active: boolean;
    startIdx: number;
    startVal: number;
    lastIdx: number;
    lastVal: number;
    workingFrame: number[];
  } | null>(null);

  const renderDrawCanvas = useCallback(
    (frameToDraw: number[]) => {
      const canvas = drawCanvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width));
      const h = Math.max(150, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const isDark = theme === 'dark';
      ctx.fillStyle = isDark ? '#080B12' : '#F8FAFC';
      ctx.fillRect(0, 0, w, h);

      // Precision instrument grid
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 8; gx++) {
        const x = Math.round((gx / 8) * w) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let gy = 1; gy < 4; gy++) {
        const y = Math.round((gy / 4) * h) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Zero axis
      const midY = h / 2;
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.3)' : 'rgba(15,23,42,0.22)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ghost neighboring frame for morph context
      const neighborIdx =
        safeFrameIdx < activeTable.frames.length - 1
          ? safeFrameIdx + 1
          : safeFrameIdx > 0
            ? safeFrameIdx - 1
            : -1;
      if (neighborIdx >= 0 && activeTable.frames[neighborIdx]) {
        const nf = activeTable.frames[neighborIdx];
        ctx.strokeStyle = isDark ? 'rgba(34,211,238,0.22)' : 'rgba(8,145,178,0.22)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < nf.length; i++) {
          const x = (i / (nf.length - 1)) * w;
          const y = midY - nf[i] * (midY - 12);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Active waveform fill
      ctx.fillStyle = isDark ? 'rgba(245,158,11,0.12)' : 'rgba(217,119,6,0.10)';
      ctx.beginPath();
      ctx.moveTo(0, midY);
      for (let i = 0; i < frameToDraw.length; i++) {
        const x = (i / (frameToDraw.length - 1)) * w;
        const y = midY - Math.max(-1, Math.min(1, frameToDraw[i])) * (midY - 12);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, midY);
      ctx.closePath();
      ctx.fill();

      // Primary stroke
      ctx.strokeStyle = isDark ? '#F59E0B' : '#D97706';
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < frameToDraw.length; i++) {
        const x = (i / (frameToDraw.length - 1)) * w;
        const y = midY - Math.max(-1, Math.min(1, frameToDraw[i])) * (midY - 12);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.restore();
    },
    [activeTable.frames, safeFrameIdx, theme]
  );

  useEffect(() => {
    if (subTab === 'editor' && canvasMode === 'waveform') {
      renderDrawCanvas(activeFrame);
    }
  }, [activeFrame, canvasMode, renderDrawCanvas, subTab]);

  const pointerToSample = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    const idx = Math.min(WAVETABLE_FRAME_SIZE - 1, Math.round(relX * (WAVETABLE_FRAME_SIZE - 1)));
    const val = Math.max(-1, Math.min(1, (0.5 - relY) / 0.44));
    return { idx, val };
  };

  const handleDrawPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { idx, val } = pointerToSample(e);
    const copy = [...activeFrame];
    if (drawTool !== 'smooth') {
      copy[idx] = val;
    } else {
      for (let k = -4; k <= 4; k++) {
        const ti = (idx + k + WAVETABLE_FRAME_SIZE) % WAVETABLE_FRAME_SIZE;
        const prev = copy[(ti - 1 + WAVETABLE_FRAME_SIZE) % WAVETABLE_FRAME_SIZE];
        const nxt = copy[(ti + 1) % WAVETABLE_FRAME_SIZE];
        copy[ti] = prev * 0.25 + copy[ti] * 0.5 + nxt * 0.25;
      }
    }
    drawStateRef.current = {
      active: true,
      startIdx: idx,
      startVal: val,
      lastIdx: idx,
      lastVal: val,
      workingFrame: copy,
    };
    renderDrawCanvas(copy);
  };

  const handleDrawPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = drawStateRef.current;
    if (!st || !st.active) return;
    const { idx, val } = pointerToSample(e);

    if (drawTool === 'line') {
      const next = [...activeFrame];
      const i0 = Math.min(st.startIdx, idx);
      const i1 = Math.max(st.startIdx, idx);
      const v0 = st.startIdx <= idx ? st.startVal : val;
      const v1 = st.startIdx <= idx ? val : st.startVal;
      const span = Math.max(1, i1 - i0);
      for (let i = i0; i <= i1; i++) {
        next[i] = v0 + ((i - i0) / span) * (v1 - v0);
      }
      st.workingFrame = next;
    } else if (drawTool === 'smooth') {
      const lo = Math.min(st.lastIdx, idx);
      const hi = Math.max(st.lastIdx, idx);
      for (let center = lo; center <= hi; center++) {
        for (let k = -4; k <= 4; k++) {
          const ti = (center + k + WAVETABLE_FRAME_SIZE) % WAVETABLE_FRAME_SIZE;
          const prev = st.workingFrame[(ti - 1 + WAVETABLE_FRAME_SIZE) % WAVETABLE_FRAME_SIZE];
          const nxt = st.workingFrame[(ti + 1) % WAVETABLE_FRAME_SIZE];
          st.workingFrame[ti] = prev * 0.25 + st.workingFrame[ti] * 0.5 + nxt * 0.25;
        }
      }
    } else {
      // Freehand linear interpolation between consecutive pointer samples
      const i0 = Math.min(st.lastIdx, idx);
      const i1 = Math.max(st.lastIdx, idx);
      const v0 = st.lastIdx <= idx ? st.lastVal : val;
      const v1 = st.lastIdx <= idx ? val : st.lastVal;
      const span = Math.max(1, i1 - i0);
      for (let i = i0; i <= i1; i++) {
        st.workingFrame[i] = v0 + ((i - i0) / span) * (v1 - v0);
      }
    }
    st.lastIdx = idx;
    st.lastVal = val;
    renderDrawCanvas(st.workingFrame);

    // Stream live preview into running worklets during drag (if already custom)
    if (activeTable.source !== 'factory') {
      const previewFrames = activeTable.frames.map((f, i) =>
        i === safeFrameIdx ? st.workingFrame : f
      );
      engine.updateWavetableAsset({ ...activeTable, frames: previewFrames });
    }
  };

  const handleDrawPointerUp = () => {
    const st = drawStateRef.current;
    if (!st || !st.active) return;
    drawStateRef.current = null;
    updateCurrentFrame([...st.workingFrame], true);
  };

  // ============================================================================
  // 32-Partial Harmonic Editor
  // ============================================================================
  const harmonics = useMemo(() => computeFrameHarmonics(activeFrame, 32), [activeFrame]);
  const harmonicBarDragRef = useRef<boolean>(false);
  const harmonicBoxRef = useRef<HTMLDivElement | null>(null);

  const updateHarmonicFromPointer = useCallback(
    (clientX: number, clientY: number, recordHistory: boolean) => {
      const el = harmonicBoxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const relX = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
      const idx = Math.floor(relX * 32);
      const relY = 1 - (clientY - rect.top) / Math.max(1, rect.height);
      const mag = Math.max(0, Math.min(1, Math.round(relY * 40) / 40));
      const nextMags = [...harmonics.magnitudes];
      nextMags[idx] = mag;
      if (nextMags.every((v) => v < 0.01)) nextMags[0] = 0.05;
      const synth = synthesizeFrameFromHarmonics(nextMags, harmonics.phases);
      updateCurrentFrame(synth, recordHistory);
    },
    [harmonics.magnitudes, harmonics.phases, updateCurrentFrame]
  );

  // ============================================================================
  // Frame Management Actions
  // ============================================================================
  const handleAddFrame = () => {
    if (activeTable.frames.length >= WAVETABLE_MAX_FRAMES) {
      onShowNotice(`Maximum ${WAVETABLE_MAX_FRAMES} frames per wavetable reached.`);
      return;
    }
    const nextFrames = [...activeTable.frames];
    nextFrames.splice(safeFrameIdx + 1, 0, [...activeFrame]);
    commitTableFrames(nextFrames, true);
    setSelectedFrameIdx(safeFrameIdx + 1);
  };

  const handleDeleteFrame = () => {
    if (activeTable.frames.length <= 1) return;
    const nextFrames = activeTable.frames.filter((_, i) => i !== safeFrameIdx);
    commitTableFrames(nextFrames, true);
    setSelectedFrameIdx(Math.max(0, safeFrameIdx - 1));
  };

  const handleMoveFrame = (dir: -1 | 1) => {
    const target = safeFrameIdx + dir;
    if (target < 0 || target >= activeTable.frames.length) return;
    const nextFrames = [...activeTable.frames];
    const tmp = nextFrames[target];
    nextFrames[target] = nextFrames[safeFrameIdx];
    nextFrames[safeFrameIdx] = tmp;
    commitTableFrames(nextFrames, true);
    setSelectedFrameIdx(target);
  };

  const handleMorphFillFrames = () => {
    if (activeTable.frames.length < 3) {
      onShowNotice('Add at least 3 frames to morph-interpolate between the first and last frame.');
      return;
    }
    const morphed = morphInterpolateFrames(activeTable.frames);
    commitTableFrames(morphed, true);
    onShowNotice(`Interpolated ${morphed.length} smooth frames from Frame 1 to Frame ${morphed.length}`);
  };

  const handleCreateBlankWavetable = () => {
    const id = `wt_custom_${Date.now().toString(36)}`;
    const asset: WavetableAsset = {
      id,
      name: `Custom Table ${customTables.length + 1}`,
      source: 'edited',
      description: 'User-drawn custom 4-frame wavetable',
      frames: [
        generateStandardWaveFrame('sine'),
        generateStandardWaveFrame('triangle'),
        generateStandardWaveFrame('saw'),
        generateStandardWaveFrame('pulse'),
      ],
    };
    engine.updateWavetableAsset(asset);
    onUpsertWavetable(asset, true);
    setSelectedTableId(id);
    setSelectedFrameIdx(0);
    onShowNotice(`Created "${asset.name}"`);
  };

  const handleCloneActiveWavetable = () => {
    const id = `wt_copy_${Date.now().toString(36)}`;
    const asset: WavetableAsset = {
      id,
      name: `${activeTable.name} Copy`,
      source: 'edited',
      description: `Cloned from ${activeTable.name}`,
      frames: activeTable.frames.map((f) => [...f]),
    };
    engine.updateWavetableAsset(asset);
    onUpsertWavetable(asset, true);
    setSelectedTableId(id);
    onShowNotice(`Cloned "${activeTable.name}"`);
  };

  // ============================================================================
  // Octave Zones Management
  // ============================================================================
  const updateZones = useCallback(
    (nextZones: WavetableZone[], recordHistory = true) => {
      if (!activeWtNode) return;
      onUpdateNodeParam(activeWtNode.id, 'zonesJson', serializeZones(nextZones), recordHistory);
    },
    [activeWtNode, onUpdateNodeParam]
  );

  const handleZoneFieldChange = useCallback(
    (zoneId: string, updates: Partial<WavetableZone>, recordHistory = true) => {
      const next = zones.map((z) => {
        if (z.id !== zoneId) return z;
        const merged = { ...z, ...updates };
        if (merged.highMidi < merged.lowMidi) {
          if (updates.lowMidi !== undefined) merged.highMidi = merged.lowMidi;
          else merged.lowMidi = merged.highMidi;
        }
        return merged;
      });
      updateZones(next, recordHistory);
    },
    [updateZones, zones]
  );

  const handleAddZone = () => {
    const nextId = `zone_${Date.now().toString(36)}`;
    const newZone: WavetableZone = {
      id: nextId,
      label: `Octave Zone ${zones.length + 1}`,
      wavetableId: selectedTableId || FACTORY_WAVETABLES[1].id,
      lowMidi: 48,
      highMidi: 71,
      crossfadeSemitones: 3,
      transpose: 0,
      gain: 0.95,
      posOffset: 0,
      pan: 0,
    };
    updateZones([...zones, newZone], true);
    setSelectedZoneId(nextId);
  };

  const handleApplyZoneTemplate = (template: 'full' | 'split2' | 'split3' | 'split4') => {
    let next: WavetableZone[];
    const t0 = zones[0]?.wavetableId || 'wt-sub-foundation';
    const t1 = zones[1]?.wavetableId || 'wt-bowed-silk';
    const t2 = zones[2]?.wavetableId || 'wt-glass-chime';
    const t3 = zones[3]?.wavetableId || 'wt-ppg-wavefold';

    if (template === 'full') {
      next = [
        {
          id: 'z_full',
          label: 'Full Keyboard (C1–C8)',
          wavetableId: selectedTableId || t0,
          lowMidi: 24,
          highMidi: 108,
          crossfadeSemitones: 0,
          transpose: 0,
          gain: 1.0,
          posOffset: 0,
          pan: 0,
        },
      ];
    } else if (template === 'split2') {
      next = [
        {
          id: 'z_lo',
          label: 'Lower Octaves (C1–B3)',
          wavetableId: 'wt-sub-foundation',
          lowMidi: 24,
          highMidi: 59,
          crossfadeSemitones: 4,
          transpose: 0,
          gain: 1.0,
          posOffset: 0,
          pan: 0,
        },
        {
          id: 'z_hi',
          label: 'Upper Octaves (C4–C8)',
          wavetableId: t1 === 'wt-sub-foundation' ? 'wt-vocal-choir' : t1,
          lowMidi: 60,
          highMidi: 108,
          crossfadeSemitones: 4,
          transpose: 0,
          gain: 0.95,
          posOffset: 0,
          pan: 0,
        },
      ];
    } else if (template === 'split3') {
      next = [
        {
          id: 'z_b',
          label: 'Bass (C1–B2)',
          wavetableId: 'wt-sub-foundation',
          lowMidi: 24,
          highMidi: 47,
          crossfadeSemitones: 4,
          transpose: 0,
          gain: 1.0,
          posOffset: 0,
          pan: 0,
        },
        {
          id: 'z_m',
          label: 'Mid Body (C3–B4)',
          wavetableId: t1,
          lowMidi: 48,
          highMidi: 71,
          crossfadeSemitones: 4,
          transpose: 0,
          gain: 0.95,
          posOffset: 0,
          pan: 0,
        },
        {
          id: 'z_h',
          label: 'Upper Air (C5–C8)',
          wavetableId: t2,
          lowMidi: 72,
          highMidi: 108,
          crossfadeSemitones: 4,
          transpose: 0,
          gain: 0.9,
          posOffset: 0.1,
          pan: 0,
        },
      ];
    } else {
      next = [
        {
          id: 'z_o1',
          label: 'Bass (C1–B2)',
          wavetableId: 'wt-sub-foundation',
          lowMidi: 24,
          highMidi: 47,
          crossfadeSemitones: 3,
          transpose: 0,
          gain: 1.0,
          posOffset: 0,
          pan: 0,
        },
        {
          id: 'z_o2',
          label: 'Tenor (C3–B3)',
          wavetableId: 'wt-analog-morph',
          lowMidi: 48,
          highMidi: 59,
          crossfadeSemitones: 3,
          transpose: 0,
          gain: 0.95,
          posOffset: 0,
          pan: -0.1,
        },
        {
          id: 'z_o3',
          label: 'Alto (C4–B4)',
          wavetableId: t3,
          lowMidi: 60,
          highMidi: 71,
          crossfadeSemitones: 3,
          transpose: 0,
          gain: 0.95,
          posOffset: 0,
          pan: 0.1,
        },
        {
          id: 'z_o4',
          label: 'Soprano (C5–C8)',
          wavetableId: t2,
          lowMidi: 72,
          highMidi: 108,
          crossfadeSemitones: 3,
          transpose: 0,
          gain: 0.9,
          posOffset: 0.1,
          pan: 0,
        },
      ];
    }
    updateZones(next, true);
    setSelectedZoneId(next[0].id);
    onShowNotice(`Applied ${next.length}-zone octave layout`);
  };

  // ============================================================================
  // Audio Slicer & Auto-Detection State
  // ============================================================================
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioFileName, setAudioFileName] = useState<string>('');
  const [sliceError, setSliceError] = useState<string | null>(null);
  const [sliceMode, setSliceMode] = useState<SliceDetectMode>('transient');
  const [sliceSensitivity, setSliceSensitivity] = useState<number>(0.55);
  const [sliceMinGapMs, setSliceMinGapMs] = useState<number>(160);
  const [sliceGridCount, setSliceGridCount] = useState<number>(6);
  const [detectedSlices, setDetectedSlices] = useState<DetectedAudioSlice[]>([]);
  const [extractName, setExtractName] = useState<string>('Extracted Sample');
  const [isPlayingRaw, setIsPlayingRaw] = useState<boolean>(false);
  const [playingSliceId, setPlayingSliceId] = useState<string | null>(null);
  const rawSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const rawAudioCtxRef = useRef<AudioContext | null>(null);
  const sliceFileInputRef = useRef<HTMLInputElement | null>(null);
  const slicerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewOscRef = useRef<{ osc: OscillatorNode; gain: GainNode } | null>(null);

  const getDecodeContext = useCallback(() => {
    if (!rawAudioCtxRef.current) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      rawAudioCtxRef.current = new AC();
    }
    if (rawAudioCtxRef.current.state === 'suspended') {
      void rawAudioCtxRef.current.resume();
    }
    return rawAudioCtxRef.current;
  }, []);

  const stopRawPlayback = useCallback(() => {
    if (rawSourceRef.current) {
      try {
        rawSourceRef.current.stop();
        rawSourceRef.current.disconnect();
      } catch {
        // already stopped
      }
      rawSourceRef.current = null;
    }
    setIsPlayingRaw(false);
    setPlayingSliceId(null);
  }, []);

  const stopCyclePreview = useCallback(() => {
    if (previewOscRef.current) {
      try {
        const ctx = rawAudioCtxRef.current;
        if (ctx) {
          previewOscRef.current.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.015);
          previewOscRef.current.osc.stop(ctx.currentTime + 0.06);
        } else {
          previewOscRef.current.osc.stop();
        }
      } catch {
        // ignore
      }
      previewOscRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRawPlayback();
      stopCyclePreview();
    };
  }, [stopRawPlayback, stopCyclePreview]);

  const runAutoDetect = useCallback(
    (
      buf: AudioBuffer,
      mode = sliceMode,
      sensitivity = sliceSensitivity,
      minGapMs = sliceMinGapMs,
      gridCount = sliceGridCount
    ) => {
      const list = detectAudioSlices(buf, {
        mode,
        sensitivity,
        minGapMs,
        gridCount,
        maxSlices: 12,
      });
      setDetectedSlices(list);
    },
    [sliceGridCount, sliceMinGapMs, sliceMode, sliceSensitivity]
  );

  const handleLoadAudioFile = async (file: File) => {
    stopRawPlayback();
    setSliceError(null);
    try {
      const ctx = getDecodeContext();
      const arr = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr.slice(0));
      setAudioBuffer(decoded);
      setAudioFileName(file.name);
      const stem = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || 'Extracted';
      setExtractName(stem);
      runAutoDetect(decoded);
      onShowNotice(`Decoded "${file.name}" (${decoded.duration.toFixed(2)}s)`);
    } catch (err) {
      setSliceError(
        err instanceof Error
          ? `Could not decode audio: ${err.message}`
          : 'Unsupported audio format. Please upload WAV, MP3, OGG, FLAC, or M4A.'
      );
    }
  };

  const handleLoadDemoSample = () => {
    stopRawPlayback();
    setSliceError(null);
    const ctx = getDecodeContext();
    const demo = createDemoMultiTimbreAudioBuffer(ctx);
    setAudioBuffer(demo);
    setAudioFileName('Demo Multi-Timbre (Sub → Cello → Reed → Bell).wav');
    setExtractName('Multi-Timbre Demo');
    runAutoDetect(demo, 'transient', 0.55, 160, 4);
    onShowNotice('Loaded 4-timbre demo audio clip and auto-detected slices');
  };

  const playAudioSegment = (startSec: number, durSec?: number, sliceId?: string) => {
    if (!audioBuffer) return;
    stopRawPlayback();
    const ctx = getDecodeContext();
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);
    src.onended = () => {
      if (rawSourceRef.current === src) {
        rawSourceRef.current = null;
        setIsPlayingRaw(false);
        setPlayingSliceId(null);
      }
    };
    rawSourceRef.current = src;
    setIsPlayingRaw(!sliceId);
    setPlayingSliceId(sliceId ?? null);
    if (durSec !== undefined) {
      src.start(0, startSec, Math.max(0.03, durSec));
    } else {
      src.start(0, startSec);
    }
  };

  const playExtractedCycleTone = (slice: DetectedAudioSlice) => {
    stopCyclePreview();
    const ctx = getDecodeContext();
    const spec = computeFrameHarmonics(slice.previewFrame, 32);
    const real = new Float32Array(33);
    const imag = new Float32Array(33);
    for (let k = 0; k < 32; k++) {
      real[k + 1] = spec.magnitudes[k] * Math.sin(spec.phases[k]);
      imag[k + 1] = spec.magnitudes[k] * Math.cos(spec.phases[k]);
    }
    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(wave);
    osc.frequency.value = Math.max(82, Math.min(880, slice.detectedHz || 220));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.24, ctx.currentTime + 0.02);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start();
    previewOscRef.current = { osc, gain: g };
  };

  // Render Slicer full waveform + slice markers
  useEffect(() => {
    if (subTab !== 'slicer' || !audioBuffer || !slicerCanvasRef.current) return;
    const canvas = slicerCanvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width));
    const h = Math.max(110, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const isDark = theme === 'dark';
    ctx.fillStyle = isDark ? '#080B12' : '#F8FAFC';
    ctx.fillRect(0, 0, w, h);

    const dur = Math.max(0.01, audioBuffer.duration);

    // Draw slice shaded bands
    detectedSlices.forEach((sl, idx) => {
      const x0 = (sl.startSec / dur) * w;
      const x1 = (sl.endSec / dur) * w;
      if (sl.selected) {
        ctx.fillStyle =
          idx % 2 === 0
            ? isDark
              ? 'rgba(245,158,11,0.10)'
              : 'rgba(245,158,11,0.12)'
            : isDark
              ? 'rgba(34,211,238,0.09)'
              : 'rgba(8,145,178,0.10)';
      } else {
        ctx.fillStyle = isDark ? 'rgba(15,23,42,0.55)' : 'rgba(226,232,240,0.6)';
      }
      ctx.fillRect(x0, 0, Math.max(1, x1 - x0), h);
    });

    // Draw audio waveform peak envelope
    const ch = audioBuffer.getChannelData(0);
    const samplesPerPx = Math.max(1, Math.floor(ch.length / w));
    const midY = h / 2;
    ctx.strokeStyle = isDark ? '#E2E8F0' : '#334155';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const s0 = x * samplesPerPx;
      const s1 = Math.min(ch.length, s0 + samplesPerPx);
      let lo = 1;
      let hi = -1;
      for (let i = s0; i < s1; i += Math.max(1, Math.floor(samplesPerPx / 32))) {
        const v = ch[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo > hi) {
        lo = 0;
        hi = 0;
      }
      ctx.moveTo(x + 0.5, midY - hi * (midY - 10));
      ctx.lineTo(x + 0.5, midY - lo * (midY - 10));
    }
    ctx.stroke();

    // Draw slice boundary vertical markers + labels
    detectedSlices.forEach((sl, idx) => {
      const x = Math.round((sl.startSec / dur) * w) + 0.5;
      ctx.strokeStyle = sl.selected
        ? isDark
          ? '#F59E0B'
          : '#D97706'
        : isDark
          ? '#475569'
          : '#94A3B8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();

      ctx.fillStyle = sl.selected
        ? isDark
          ? '#F59E0B'
          : '#B45309'
        : isDark
          ? '#64748B'
          : '#64748B';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`S${idx + 1}`, Math.min(w - 22, x + 3), 12);
    });

    ctx.restore();
  }, [audioBuffer, detectedSlices, subTab, theme]);

  const handleWaveformClickAddCut = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!audioBuffer) return;
    if (detectedSlices.length >= WAVETABLE_MAX_FRAMES) {
      onShowNotice(`Maximum ${WAVETABLE_MAX_FRAMES} slices reached.`);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const clickSec = relX * audioBuffer.duration;
    const existingBounds = detectedSlices.map((s) => s.startSec);
    if (existingBounds.some((b) => Math.abs(b - clickSec) < 0.035)) return;
    const nextSlices = buildSliceListFromBoundaries(audioBuffer, null, [...existingBounds, clickSec]);
    setDetectedSlices(nextSlices);
  };

  const handleRemoveSliceCut = (sliceIdx: number) => {
    if (!audioBuffer || detectedSlices.length <= 1) return;
    const nextBounds = detectedSlices
      .filter((_, idx) => idx !== sliceIdx)
      .map((s) => s.startSec);
    const nextSlices = buildSliceListFromBoundaries(audioBuffer, null, nextBounds);
    setDetectedSlices(nextSlices);
  };

  const handleExtractCombinedWavetable = () => {
    const chosenCount = detectedSlices.filter((s) => s.selected).length;
    if (chosenCount === 0) {
      onShowNotice('Select at least one slice to extract.');
      return;
    }
    const asset = buildCombinedWavetableFromSlices(detectedSlices, extractName, audioFileName);
    engine.updateWavetableAsset(asset);
    onUpsertWavetable(asset, true);
    setSelectedTableId(asset.id);
    setSelectedFrameIdx(0);

    // If an active zone is selected, assign this extracted wavetable right away for instant playability
    if (activeWtNode && zones.length > 0) {
      const targetId = selectedZoneId && zones.some((z) => z.id === selectedZoneId)
        ? selectedZoneId
        : zones[0].id;
      const updatedZones = zones.map((z) =>
        z.id === targetId ? { ...z, wavetableId: asset.id } : z
      );
      onUpdateNodeParam(activeWtNode.id, 'zonesJson', serializeZones(updatedZones), false);
    }

    setSubTab('editor');
    onShowNotice(`Extracted "${asset.name}" (${asset.frames.length} morph frames)`);
  };

  const handleExtractOctaveMappedSlices = () => {
    if (!audioBuffer) return;
    const chosenCount = detectedSlices.filter((s) => s.selected).length;
    if (chosenCount === 0) {
      onShowNotice('Select at least one slice to extract.');
      return;
    }
    const { assets, zones: mappedZones } = buildOctaveMappedWavetablesFromSlices(
      audioBuffer,
      detectedSlices,
      extractName,
      audioFileName,
      24,
      108
    );
    if (assets.length === 0) return;

    for (const a of assets) {
      engine.updateWavetableAsset(a);
    }
    onUpsertManyWavetables(assets);

    if (activeWtNode) {
      onUpdateNodeParam(activeWtNode.id, 'zonesJson', serializeZones(mappedZones), true);
      setSelectedZoneId(mappedZones[0]?.id ?? null);
    }
    setSelectedTableId(assets[0].id);
    setSubTab('zones');
    onShowNotice(
      `Extracted ${assets.length} wavetables and auto-mapped across C1–C8 octave zones`
    );
  };

  // ============================================================================
  // 3D Isometric Waterfall Preview Data
  // ============================================================================
  const morphPos = activeWtNode ? Number(activeWtNode.params.position ?? 0.28) : 0;
  const warpMode = (activeWtNode ? String(activeWtNode.params.warpMode ?? 'none') : 'none') as WavetableWarpMode;
  const warpAmount = activeWtNode ? Number(activeWtNode.params.warpAmount ?? 0) : 0;

  const warpedPreviewPath = useMemo(() => {
    const pts = evaluateWavetablePreview(activeTable, morphPos, warpMode, warpAmount, 128);
    return frameToSvgPath(pts, 240, 64);
  }, [activeTable, morphPos, warpAmount, warpMode]);

  const activeNoteSet = useMemo(() => new Set(activeNotes), [activeNotes]);

  return (
    <div className="flex-1 min-w-0 h-full bg-[#F4F6FA] dark:bg-[#07090E] flex flex-col overflow-hidden">
      {/* Top Studio Header */}
      <div className="shrink-0 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <button
            type="button"
            onClick={onBackToPatchbay}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/60 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Patchbay</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <AudioWaveform className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Wavetable Studio
              </h1>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 hidden sm:inline">
                {allTables.length} tables · {wtNodes.length} module{wtNodes.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          {wtNodes.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={activeWtNode?.id || ''}
                onChange={(e) => onSelectNode(e.target.value)}
                aria-label="Active Wavetable Synth module"
                className="h-8 px-2.5 text-xs font-medium bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              >
                {wtNodes.map((n, idx) => (
                  <option key={n.id} value={n.id}>
                    {n.label || `Wavetable Synth ${idx + 1}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onAddWavetableSynthToPatch}
                title="Add another Wavetable Synth module to layer multiple wavetable engines"
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-cyan-500/70 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                <span className="hidden xl:inline">Add Layer</span>
              </button>
            </div>
          )}
        </div>

        {/* Sub-Tabs + Quick Audition Octaves */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#07090E] border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'editor', label: 'Waveform Editor', icon: Pencil },
                { id: 'zones', label: `Octave Zones (${zones.length})`, icon: Layers },
                { id: 'slicer', label: 'Audio Slicer', icon: Scissors },
              ] as { id: StudioSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((item) => {
              const Icon = item.icon;
              const active = subTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSubTab(item.id)}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-[#171E2E] text-amber-800 dark:text-amber-300 shadow-xs dark:shadow-none'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Quick Multi-Octave Hold-to-Audition Buttons */}
          {wtNodes.length > 0 && (
            <div className="hidden md:flex items-center gap-1 pl-2 border-l border-slate-200 dark:border-slate-800">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-0.5">
                Test
              </span>
              {[
                { label: 'C2', midi: 36 },
                { label: 'C3', midi: 48 },
                { label: 'C4', midi: 60 },
                { label: 'C5', midi: 72 },
              ].map((n) => (
                <button
                  key={n.midi}
                  type="button"
                  onPointerDown={() => startAuditionNote(n.midi)}
                  onPointerUp={stopAuditionNote}
                  onPointerLeave={stopAuditionNote}
                  onPointerCancel={stopAuditionNote}
                  className={`h-7 px-2 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap shrink-0 select-none ${
                    activeNoteSet.has(n.midi)
                      ? 'bg-amber-500 border-amber-500 text-slate-950'
                      : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-500/70'
                  }`}
                  title={`Hold to audition ${n.label}`}
                >
                  {n.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Empty-State Banner if Current Patch Doesn't Contain a Wavetable Synth Yet */}
      {wtNodes.length === 0 && (
        <div className="shrink-0 px-4 py-3 bg-amber-500/10 border-b border-amber-500/35 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-slate-800 dark:text-slate-200 leading-snug">
            <span className="font-semibold text-amber-900 dark:text-amber-300">
              No Wavetable Synth module in "{patch.name}" yet.{' '}
            </span>
            Add a multi-zone Wavetable Synth directly into this patch, or load a ready-made octave-split wavetable preset.
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={onAddWavetableSynthToPatch}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Wavetable Synth to Patch</span>
            </button>
            {WAVETABLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onLoadPreset(preset)}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 hover:border-cyan-500/70 transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                <span>{preset.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 1: WAVETABLE WAVEFORM & HARMONIC EDITOR                          */}
      {/* ==================================================================== */}
      {subTab === 'editor' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Rail: Wavetable Library */}
          <div className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D121C] flex flex-col max-h-48 lg:max-h-none overflow-hidden">
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Wavetable Bank
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleCreateBlankWavetable}
                  title="Create new blank custom wavetable"
                  className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded bg-amber-500/15 border border-amber-500/50 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>New</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloneActiveWavetable}
                  title="Duplicate selected wavetable"
                  className="h-7 w-7 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#111622] text-slate-600 dark:text-slate-300 hover:border-amber-500/60 flex items-center justify-center"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-3">
              {customTables.length > 0 && (
                <div className="space-y-1">
                  <div className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                    Custom &amp; Extracted ({customTables.length})
                  </div>
                  {customTables.map((wt) => {
                    const isSel = wt.id === activeTable.id;
                    const assignedCount = zones.filter((z) => z.wavetableId === wt.id).length;
                    return (
                      <div
                        key={wt.id}
                        className={`group flex items-center gap-1.5 px-2 py-1.5 rounded border transition-colors ${
                          isSel
                            ? 'bg-amber-500/12 border-amber-500/60 text-slate-900 dark:text-slate-100'
                            : 'bg-slate-50/70 dark:bg-[#111622] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableId(wt.id);
                            setSelectedFrameIdx(0);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-xs font-semibold truncate">{wt.name}</div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {wt.frames.length}f · {wt.source}
                            {assignedCount > 0 ? ` · ${assignedCount} zone${assignedCount > 1 ? 's' : ''}` : ''}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteWavetable(wt.id);
                            if (wt.id === selectedTableId) {
                              setSelectedTableId(FACTORY_WAVETABLES[0].id);
                            }
                          }}
                          title="Delete custom wavetable"
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1">
                <div className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Factory Library ({FACTORY_WAVETABLES.length})
                </div>
                {FACTORY_WAVETABLES.map((wt) => {
                  const isSel = wt.id === activeTable.id;
                  const assignedCount = zones.filter((z) => z.wavetableId === wt.id).length;
                  return (
                    <button
                      key={wt.id}
                      type="button"
                      onClick={() => {
                        setSelectedTableId(wt.id);
                        setSelectedFrameIdx(0);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded border transition-colors ${
                        isSel
                          ? 'bg-amber-500/12 border-amber-500/60 text-slate-900 dark:text-slate-100'
                          : 'bg-slate-50/70 dark:bg-[#111622] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{wt.name}</div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {wt.frames.length}f · factory
                        {assignedCount > 0 ? ` · ${assignedCount} zone${assignedCount > 1 ? 's' : ''}` : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Main Editing Stage */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4 space-y-4">
            {/* Table Title + Rename + Tool Selector */}
            <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {activeTable.source === 'factory' ? (
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {activeTable.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Factory table · Drawing or applying transforms will automatically clone an editable custom copy.
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 flex-1 max-w-md">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => {
                          const trimmed = renameDraft.trim();
                          if (trimmed && trimmed !== activeTable.name) {
                            onUpsertWavetable({ ...activeTable, name: trimmed }, true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        aria-label="Wavetable name"
                        className="flex-1 h-8 px-2.5 text-xs font-semibold bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                      <span className="text-[11px] font-mono tabular-nums text-cyan-700 dark:text-cyan-400 shrink-0">
                        {activeTable.frames.length} frames
                      </span>
                    </div>
                  )}
                </div>

                {/* Canvas Mode Toggle */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-[#07090E] border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setCanvasMode('waveform')}
                      className={`h-7 px-2.5 text-[11px] font-semibold rounded transition-colors ${
                        canvasMode === 'waveform'
                          ? 'bg-white dark:bg-[#171E2E] text-amber-800 dark:text-amber-300'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Time-Domain Draw
                    </button>
                    <button
                      type="button"
                      onClick={() => setCanvasMode('harmonics')}
                      className={`h-7 px-2.5 text-[11px] font-semibold rounded transition-colors ${
                        canvasMode === 'harmonics'
                          ? 'bg-white dark:bg-[#171E2E] text-cyan-800 dark:text-cyan-300'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      32-Partial FFT
                    </button>
                  </div>

                  {canvasMode === 'waveform' && (
                    <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-[#07090E] border border-slate-200 dark:border-slate-800">
                      {(
                        [
                          { id: 'freehand', label: 'Freehand' },
                          { id: 'line', label: 'Line' },
                          { id: 'smooth', label: 'Smooth' },
                        ] as { id: DrawTool; label: string }[]
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setDrawTool(t.id)}
                          className={`h-7 px-2 text-[11px] font-medium rounded transition-colors ${
                            drawTool === t.id
                              ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200 font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeWtNode && zones.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const zId = selectedZoneId && zones.some((z) => z.id === selectedZoneId)
                          ? selectedZoneId
                          : zones[0].id;
                        handleZoneFieldChange(zId, { wavetableId: activeTable.id }, true);
                        const zName = zones.find((z) => z.id === zId)?.label || 'Zone 1';
                        onShowNotice(`Assigned "${activeTable.name}" to ${zName}`);
                      }}
                      className="h-7 px-2.5 text-[11px] font-semibold rounded border border-cyan-600/50 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors whitespace-nowrap"
                    >
                      Assign to Active Zone
                    </button>
                  )}
                </div>
              </div>

              {/* Main Editor Canvas + 3D Waterfall Preview */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
                <div className="xl:col-span-8 flex flex-col gap-2">
                  {canvasMode === 'waveform' ? (
                    <div className="relative rounded-md overflow-hidden border border-slate-300 dark:border-slate-700">
                      <canvas
                        ref={drawCanvasRef}
                        onPointerDown={handleDrawPointerDown}
                        onPointerMove={handleDrawPointerMove}
                        onPointerUp={handleDrawPointerUp}
                        onPointerCancel={handleDrawPointerUp}
                        className="w-full h-56 block cursor-crosshair touch-none select-none"
                      />
                      <div className="absolute top-2 left-2.5 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pointer-events-none">
                        Frame {safeFrameIdx + 1}/{activeTable.frames.length} · 256 samples · Drag to sculpt ({drawTool})
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B12] p-3 flex flex-col justify-between h-56">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          Harmonic Spectrum (H1–H32) · Drag across bars to synthesize
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const zeroPhase = synthesizeFrameFromHarmonics(harmonics.magnitudes);
                            updateCurrentFrame(zeroPhase, true);
                          }}
                          className="px-2 py-0.5 text-[10px] font-semibold rounded border border-cyan-600/40 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/15"
                        >
                          Zero-Phase Align
                        </button>
                      </div>
                      <div
                        ref={harmonicBoxRef}
                        onPointerDown={(e) => {
                          e.currentTarget.setPointerCapture(e.pointerId);
                          harmonicBarDragRef.current = true;
                          updateHarmonicFromPointer(e.clientX, e.clientY, false);
                        }}
                        onPointerMove={(e) => {
                          if (!harmonicBarDragRef.current) return;
                          updateHarmonicFromPointer(e.clientX, e.clientY, false);
                        }}
                        onPointerUp={(e) => {
                          if (harmonicBarDragRef.current) {
                            harmonicBarDragRef.current = false;
                            updateHarmonicFromPointer(e.clientX, e.clientY, true);
                          }
                        }}
                        onPointerCancel={() => {
                          harmonicBarDragRef.current = false;
                        }}
                        className="flex-1 mt-2 mb-1 grid gap-0.5 items-end cursor-crosshair select-none touch-none"
                        style={{ gridTemplateColumns: 'repeat(32, minmax(0, 1fr))' }}
                      >
                        {harmonics.magnitudes.map((mag, i) => (
                          <div
                            key={i}
                            className="h-full flex flex-col justify-end"
                            title={`H${i + 1}: ${Math.round(mag * 100)}%`}
                          >
                            <div
                              className={`w-full rounded-t-xs ${
                                mag > 0.02
                                  ? i === 0
                                    ? 'bg-amber-500 dark:bg-amber-400'
                                    : 'bg-cyan-600/80 dark:bg-cyan-400/80'
                                  : 'bg-slate-200 dark:bg-slate-800'
                              }`}
                              style={{ height: `${Math.max(3, Math.round(mag * 100))}%` }}
                            />
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                        <span>H1</span>
                        <span>H8</span>
                        <span>H16</span>
                        <span>H24</span>
                        <span>H32</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3D Isometric Wavetable Waterfall & Warped Output Preview */}
                <div className="xl:col-span-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      3D Wavetable Stack
                    </span>
                    <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      Pos {Math.round(morphPos * 100)}%
                    </span>
                  </div>

                  {/* Isometric stack SVG */}
                  <svg viewBox="0 0 260 124" className="w-full h-32 overflow-visible">
                    {activeTable.frames.map((fr, idx) => {
                      const total = Math.max(1, activeTable.frames.length - 1);
                      const t = idx / total;
                      const xOff = t * 34;
                      const yBase = 104 - t * 66;
                      const isSel = idx === safeFrameIdx;
                      const pts: string[] = [];
                      for (let i = 0; i < fr.length; i += 4) {
                        const x = xOff + (i / (fr.length - 1)) * 218;
                        const y = yBase - fr[i] * 17;
                        pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
                      }
                      return (
                        <path
                          key={idx}
                          d={pts.join(' ')}
                          fill="none"
                          onClick={() => setSelectedFrameIdx(idx)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'stroke-amber-600 dark:stroke-amber-400'
                              : 'stroke-slate-400/65 dark:stroke-slate-600/80 hover:stroke-cyan-500'
                          }`}
                          strokeWidth={isSel ? 2.1 : 1.1}
                        />
                      );
                    })}
                  </svg>

                  {/* Live Morphed + Phase-Warped Output */}
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                      <span>Morphed + Warped Output</span>
                      <span>
                        {warpMode === 'none'
                          ? 'Clean'
                          : `${warpMode} ${Math.round(warpAmount * 100)}%`}
                      </span>
                    </div>
                    <svg viewBox="0 0 240 64" className="w-full h-12 bg-white dark:bg-[#080B12] rounded border border-slate-200 dark:border-slate-800">
                      <line
                        x1="0"
                        y1="32"
                        x2="240"
                        y2="32"
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeDasharray="3 3"
                      />
                      <path
                        d={warpedPreviewPath}
                        fill="none"
                        className="stroke-cyan-600 dark:stroke-cyan-400"
                        strokeWidth="1.6"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Frame Strip & Frame Controls */}
              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Wavetable Frames ({activeTable.frames.length}/{WAVETABLE_MAX_FRAMES})
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleAddFrame}
                      className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/70"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Duplicate Frame</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveFrame(-1)}
                      disabled={safeFrameIdx === 0}
                      title="Move frame left"
                      className="h-7 w-7 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 disabled:opacity-35 flex items-center justify-center"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveFrame(1)}
                      disabled={safeFrameIdx >= activeTable.frames.length - 1}
                      title="Move frame right"
                      className="h-7 w-7 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 disabled:opacity-35 flex items-center justify-center"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleMorphFillFrames}
                      disabled={activeTable.frames.length < 3}
                      title="Interpolate all intermediate frames smoothly from Frame 1 to the last frame"
                      className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-cyan-600/45 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>Morph Fill 1 → {activeTable.frames.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteFrame}
                      disabled={activeTable.frames.length <= 1}
                      title="Delete selected frame"
                      className="h-7 w-7 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-rose-600 dark:text-rose-400 disabled:opacity-35 flex items-center justify-center"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {activeTable.frames.map((fr, idx) => {
                    const isSel = idx === safeFrameIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSelectedFrameIdx(idx)}
                        className={`shrink-0 w-24 p-1.5 rounded border text-left transition-colors ${
                          isSel
                            ? 'bg-amber-500/12 border-amber-500/70'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        <svg viewBox="0 0 80 34" className="w-full h-8">
                          <line
                            x1="0"
                            y1="17"
                            x2="80"
                            y2="17"
                            className="stroke-slate-300/70 dark:stroke-slate-700"
                            strokeWidth="0.7"
                          />
                          <path
                            d={frameToSvgPath(fr, 80, 34)}
                            fill="none"
                            className={
                              isSel
                                ? 'stroke-amber-600 dark:stroke-amber-400'
                                : 'stroke-slate-600 dark:stroke-slate-400'
                            }
                            strokeWidth="1.5"
                          />
                        </svg>
                        <div className="text-[10px] font-mono tabular-nums text-center text-slate-600 dark:text-slate-400 mt-0.5">
                          F{idx + 1}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* DSP Transform & Wave Seed Strip */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Frame DSP Transforms
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { label: 'Normalize', fn: () => normalizeFrame(activeFrame) },
                        { label: 'Remove DC', fn: () => normalizeFrame(removeDcOffset(activeFrame)) },
                        { label: 'Smooth', fn: () => smoothFrame(activeFrame, 2) },
                        { label: 'Invert', fn: () => invertFrame(activeFrame) },
                        { label: 'Reverse', fn: () => reverseFrame(activeFrame) },
                        { label: 'Odd Mirror', fn: () => mirrorFrame(activeFrame) },
                        { label: 'Wavefold', fn: () => wavefoldFrame(activeFrame, 2.2) },
                        { label: 'Bitcrush', fn: () => bitcrushFrame(activeFrame, 8) },
                        { label: 'Fade Edges', fn: () => windowFadeEdges(activeFrame, 12) },
                      ] as { label: string; fn: () => number[] }[]
                    ).map((op) => (
                      <button
                        key={op.label}
                        type="button"
                        onClick={() => updateCurrentFrame(op.fn(), true)}
                        className="h-7 px-2 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/70 hover:text-amber-800 dark:hover:text-amber-300 transition-colors whitespace-nowrap"
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Seed Active Frame From Wave
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'sine', label: 'Sine' },
                        { id: 'triangle', label: 'Triangle' },
                        { id: 'saw', label: 'Saw' },
                        { id: 'square', label: 'Square' },
                        { id: 'pulse', label: 'Pulse' },
                        { id: 'organ', label: 'Organ' },
                        { id: 'formant', label: 'Formant' },
                        { id: 'bell', label: 'Bell' },
                      ] as { id: StandardWaveShape; label: string }[]
                    ).map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => updateCurrentFrame(generateStandardWaveFrame(w.id), true)}
                        className="h-7 px-2 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-cyan-500/70 hover:text-cyan-800 dark:hover:text-cyan-300 transition-colors whitespace-nowrap"
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Active Wavetable Synth Module Controls */}
            {activeWtNode && (
              <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Sliders className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Live Engine Controls · {activeWtNode.label || 'Wavetable Synth'}</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    Changes update playing voices in real time
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 items-end">
                  <PrecisionSlider
                    label="Table Position"
                    value={Number(activeWtNode.params.position ?? 0.28)}
                    defaultValue={0.28}
                    min={0}
                    max={1}
                    step={0.01}
                    accent="amber"
                    onChange={(v) => onUpdateNodeParam(activeWtNode.id, 'position', v, false)}
                  />
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Spectral Warp
                    </label>
                    <select
                      value={String(activeWtNode.params.warpMode ?? 'none')}
                      onChange={(e) =>
                        onUpdateNodeParam(activeWtNode.id, 'warpMode', e.target.value, true)
                      }
                      className="w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    >
                      {WAVETABLE_WARP_MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <PrecisionSlider
                    label="Warp Intensity"
                    value={Number(activeWtNode.params.warpAmount ?? 0)}
                    defaultValue={0}
                    min={0}
                    max={1}
                    step={0.01}
                    accent="cyan"
                    onChange={(v) => onUpdateNodeParam(activeWtNode.id, 'warpAmount', v, false)}
                  />
                  <PrecisionSlider
                    label="Sub -1 Oct"
                    value={Number(activeWtNode.params.subLevel ?? 0)}
                    defaultValue={0}
                    min={0}
                    max={1}
                    step={0.01}
                    accent="amber"
                    onChange={(v) => onUpdateNodeParam(activeWtNode.id, 'subLevel', v, false)}
                  />
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Unison Stack
                    </label>
                    <select
                      value={String(activeWtNode.params.unison ?? '1')}
                      onChange={(e) =>
                        onUpdateNodeParam(activeWtNode.id, 'unison', e.target.value, true)
                      }
                      className="w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    >
                      <option value="1">1 Voice</option>
                      <option value="2">2 Voices</option>
                      <option value="3">3 Voices</option>
                      <option value="5">5 Voices</option>
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: OCTAVE ZONES (MULTI-WAVETABLE KEY-RANGE MAPPER)               */}
      {/* ==================================================================== */}
      {subTab === 'zones' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {!activeWtNode ? (
            <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add a Wavetable Synth module to configure octave wavetable splits
              </p>
              <button
                type="button"
                onClick={onAddWavetableSynthToPatch}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-slate-950"
              >
                <Plus className="w-4 h-4" />
                <span>Add Wavetable Synth to Patch</span>
              </button>
            </div>
          ) : (
            <>
              {/* Visual C1–C8 Piano Ruler + Stacked Multi-Zone Track Map */}
              <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Octave &amp; Key-Range Wavetable Map (C1 – C8)
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Assign distinct wavetables to different octaves or overlap ranges with equal-power crossfades. Press any key below to audition its zone blend.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleApplyZoneTemplate('full')}
                      className="h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/60"
                    >
                      1-Zone Full
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyZoneTemplate('split2')}
                      className="h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/60"
                    >
                      2-Way Split
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyZoneTemplate('split3')}
                      className="h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/60"
                    >
                      3-Way Bass/Mid/High
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyZoneTemplate('split4')}
                      className="h-7 px-2 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/60"
                    >
                      4-Octave Split
                    </button>
                    <button
                      type="button"
                      onClick={handleAddZone}
                      className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold rounded bg-amber-500 hover:bg-amber-400 text-slate-950 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Zone</span>
                    </button>
                  </div>
                </div>

                {/* Octave Header Labels */}
                <div className="space-y-1.5 overflow-x-auto pb-1">
                  <div className="min-w-[660px] space-y-1.5">
                    <div className="relative h-5 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {[24, 36, 48, 60, 72, 84, 96, 108].map((cMidi) => {
                        const pct = ((cMidi - KEY_RANGE_MIN) / KEY_RANGE_SPAN) * 100;
                        return (
                          <span
                            key={cMidi}
                            style={{ left: `${pct}%` }}
                            className="absolute top-0 -translate-x-1/2 font-semibold"
                          >
                            {midiToNoteName(cMidi)}
                          </span>
                        );
                      })}
                    </div>

                    {/* Interactive Mini C1–C8 Audition Keyboard */}
                    <div className="relative h-10 flex rounded overflow-hidden border border-slate-300 dark:border-slate-700 select-none">
                      {Array.from({ length: KEY_RANGE_SPAN + 1 }, (_, i) => {
                        const midi = KEY_RANGE_MIN + i;
                        const black = isBlackKey(midi);
                        const isPlaying = activeNoteSet.has(midi);
                        const isC = midi % 12 === 0;
                        return (
                          <button
                            key={midi}
                            type="button"
                            onPointerDown={() => startAuditionNote(midi)}
                            onPointerUp={stopAuditionNote}
                            onPointerLeave={stopAuditionNote}
                            onPointerCancel={stopAuditionNote}
                            title={`Play ${midiToNoteName(midi)} (MIDI ${midi})`}
                            className={`flex-1 h-full border-r last:border-r-0 transition-colors ${
                              isPlaying
                                ? 'bg-amber-500 border-amber-600'
                                : black
                                  ? 'bg-slate-800 dark:bg-slate-950 border-slate-700 dark:border-slate-900 hover:bg-slate-700'
                                  : isC
                                    ? 'bg-amber-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-amber-100 dark:hover:bg-slate-700'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          />
                        );
                      })}
                    </div>

                    {/* Stacked Zone Range Tracks */}
                    <div className="space-y-1.5 pt-1">
                      {zones.map((zone, idx) => {
                        const palette = ZONE_BAR_COLORS[idx % ZONE_BAR_COLORS.length];
                        const wt = resolveWavetableAsset(zone.wavetableId, patch.wavetables);
                        const lo = Math.max(KEY_RANGE_MIN, Math.min(KEY_RANGE_MAX, zone.lowMidi));
                        const hi = Math.max(lo, Math.min(KEY_RANGE_MAX, zone.highMidi));
                        const xfLo = Math.max(KEY_RANGE_MIN, lo - zone.crossfadeSemitones);
                        const xfHi = Math.min(KEY_RANGE_MAX, hi + zone.crossfadeSemitones);

                        const coreLeftPct = ((lo - KEY_RANGE_MIN) / KEY_RANGE_SPAN) * 100;
                        const coreWidthPct = Math.max(1.5, ((hi - lo + 1) / (KEY_RANGE_SPAN + 1)) * 100);
                        const fadeLeftPct = ((xfLo - KEY_RANGE_MIN) / KEY_RANGE_SPAN) * 100;
                        const fadeWidthPct = Math.max(coreWidthPct, ((xfHi - xfLo + 1) / (KEY_RANGE_SPAN + 1)) * 100);

                        const isSelected = zone.id === selectedZoneId;
                        const firingWeight = activeNotes.reduce(
                          (maxW, m) => Math.max(maxW, computeZoneWeight(m, zone)),
                          0
                        );

                        return (
                          <div
                            key={zone.id}
                            onClick={() => setSelectedZoneId(zone.id)}
                            className={`relative h-9 rounded border cursor-pointer overflow-hidden transition-colors ${
                              isSelected
                                ? 'border-amber-500/80 bg-slate-100/90 dark:bg-[#0D1320]'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] hover:border-slate-300 dark:hover:border-slate-700'
                            } ${zone.muted ? 'opacity-45' : ''}`}
                          >
                            {/* Octave grid lines */}
                            {[36, 48, 60, 72, 84, 96].map((cMidi) => (
                              <div
                                key={cMidi}
                                style={{ left: `${((cMidi - KEY_RANGE_MIN) / KEY_RANGE_SPAN) * 100}%` }}
                                className="absolute top-0 bottom-0 w-px bg-slate-200/80 dark:bg-slate-800/80 pointer-events-none"
                              />
                            ))}

                            {/* Crossfade halo */}
                            {zone.crossfadeSemitones > 0 && (
                              <div
                                style={{ left: `${fadeLeftPct}%`, width: `${fadeWidthPct}%` }}
                                className={`absolute top-1 bottom-1 rounded border border-dashed ${palette.border} ${palette.fade} opacity-75`}
                              />
                            )}

                            {/* Core zone bar */}
                            <div
                              style={{ left: `${coreLeftPct}%`, width: `${coreWidthPct}%` }}
                              className={`absolute top-1 bottom-1 rounded border px-2 flex items-center justify-between gap-2 overflow-hidden ${palette.bg} ${palette.border} ${
                                firingWeight > 0.05 ? 'ring-2 ring-amber-400/80' : ''
                              }`}
                            >
                              <span className={`text-[11px] font-semibold truncate ${palette.text}`}>
                                {zone.label} · {wt.name}
                              </span>
                              <span className={`text-[10px] font-mono tabular-nums shrink-0 ${palette.text}`}>
                                {midiToNoteName(zone.lowMidi)}–{midiToNoteName(zone.highMidi)}
                                {firingWeight > 0.05 ? ` (${Math.round(firingWeight * 100)}%)` : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Per-Zone Detailed Editors */}
              <div className="space-y-3">
                {zones.map((zone, idx) => {
                  const palette = ZONE_BAR_COLORS[idx % ZONE_BAR_COLORS.length];
                  const wt = resolveWavetableAsset(zone.wavetableId, patch.wavetables);
                  const midNote = Math.round((zone.lowMidi + zone.highMidi) / 2);
                  const isSel = zone.id === selectedZoneId;
                  return (
                    <div
                      key={zone.id}
                      onClick={() => setSelectedZoneId(zone.id)}
                      className={`bg-white dark:bg-[#111622] border rounded-lg p-3.5 space-y-3 transition-colors ${
                        isSel
                          ? 'border-amber-500/70'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {/* Row 1: Zone Name, Wavetable Selector, Octave Range, Actions */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                        <div className="md:col-span-3 space-y-1">
                          <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
                            Zone {idx + 1} Label
                          </label>
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-xs shrink-0 border ${palette.bg} ${palette.border}`} />
                            <input
                              type="text"
                              value={zone.label}
                              onChange={(e) =>
                                handleZoneFieldChange(zone.id, { label: e.target.value }, false)
                              }
                              className="w-full h-9 px-2.5 text-xs font-medium bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        <div className="md:col-span-4 space-y-1">
                          <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
                            Assigned Wavetable
                          </label>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={zone.wavetableId}
                              onChange={(e) =>
                                handleZoneFieldChange(zone.id, { wavetableId: e.target.value }, true)
                              }
                              className="flex-1 min-w-0 h-9 px-2.5 text-xs bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                            >
                              {customTables.length > 0 && (
                                <optgroup label="Custom & Extracted Wavetables">
                                  {customTables.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.name} ({t.frames.length}f)
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="Factory Wavetables">
                                {FACTORY_WAVETABLES.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({t.frames.length}f)
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTableId(wt.id);
                                setSelectedFrameIdx(0);
                                setSubTab('editor');
                              }}
                              title="Open this wavetable in the Waveform Editor"
                              className="h-9 px-2.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-amber-500/70 shrink-0"
                            >
                              Edit
                            </button>
                          </div>
                        </div>

                        <div className="md:col-span-3 grid grid-cols-2 gap-1.5">
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
                              Low Key
                            </label>
                            <select
                              value={zone.lowMidi}
                              onChange={(e) =>
                                handleZoneFieldChange(
                                  zone.id,
                                  { lowMidi: Number(e.target.value) },
                                  true
                                )
                              }
                              className="w-full h-9 px-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                            >
                              {MIDI_OPTIONS.map((opt) => (
                                <option key={opt.midi} value={opt.midi}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
                              High Key
                            </label>
                            <select
                              value={zone.highMidi}
                              onChange={(e) =>
                                handleZoneFieldChange(
                                  zone.id,
                                  { highMidi: Number(e.target.value) },
                                  true
                                )
                              }
                              className="w-full h-9 px-2 text-xs font-mono bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                            >
                              {MIDI_OPTIONS.map((opt) => (
                                <option key={opt.midi} value={opt.midi}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              startAuditionNote(midNote);
                            }}
                            onPointerUp={stopAuditionNote}
                            onPointerLeave={stopAuditionNote}
                            onPointerCancel={stopAuditionNote}
                            title={`Hold to audition ${midiToNoteName(midNote)} in this zone`}
                            className="h-9 px-2.5 text-xs font-semibold rounded border border-amber-500/60 bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 whitespace-nowrap select-none"
                          >
                            Test {midiToNoteName(midNote)}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleZoneFieldChange(zone.id, { muted: !zone.muted }, true);
                            }}
                            title={zone.muted ? 'Unmute zone' : 'Mute zone'}
                            className={`h-9 w-9 rounded border flex items-center justify-center ${
                              zone.muted
                                ? 'border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {zone.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            disabled={zones.length <= 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateZones(
                                zones.filter((z) => z.id !== zone.id),
                                true
                              );
                            }}
                            title="Delete zone"
                            className="h-9 w-9 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-rose-600 dark:text-rose-400 disabled:opacity-35 flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Row 2: Per-Zone Blending & Calibration Sliders */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                        <PrecisionSlider
                          compact
                          label="Crossfade"
                          value={zone.crossfadeSemitones}
                          defaultValue={3}
                          min={0}
                          max={12}
                          step={1}
                          integer
                          unit="st"
                          accent="cyan"
                          onChange={(v) =>
                            handleZoneFieldChange(zone.id, { crossfadeSemitones: Math.round(v) }, false)
                          }
                        />
                        <PrecisionSlider
                          compact
                          label="Transpose"
                          value={zone.transpose}
                          defaultValue={0}
                          min={-24}
                          max={24}
                          step={1}
                          integer
                          unit="st"
                          accent="amber"
                          onChange={(v) =>
                            handleZoneFieldChange(zone.id, { transpose: Math.round(v) }, false)
                          }
                        />
                        <PrecisionSlider
                          compact
                          label="Zone Gain"
                          value={zone.gain}
                          defaultValue={1}
                          min={0}
                          max={1.5}
                          step={0.02}
                          accent="amber"
                          onChange={(v) => handleZoneFieldChange(zone.id, { gain: v }, false)}
                        />
                        <PrecisionSlider
                          compact
                          label="Pos Offset"
                          value={zone.posOffset}
                          defaultValue={0}
                          min={-1}
                          max={1}
                          step={0.02}
                          accent="cyan"
                          onChange={(v) => handleZoneFieldChange(zone.id, { posOffset: v }, false)}
                        />
                        <PrecisionSlider
                          compact
                          label="Stereo Pan"
                          value={zone.pan}
                          defaultValue={0}
                          min={-1}
                          max={1}
                          step={0.02}
                          accent="cyan"
                          onChange={(v) => handleZoneFieldChange(zone.id, { pan: v }, false)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: AUDIO FILE AUTO-SLICER & WAVETABLE EXTRACTOR                  */}
      {/* ==================================================================== */}
      {subTab === 'slicer' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {/* Upload / Drop Card */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) void handleLoadAudioFile(file);
            }}
            className="bg-white dark:bg-[#111622] border border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-500/70 rounded-lg p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-colors"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Scissors className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Auto-Detect &amp; Extract Wavetable Slices from Audio
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Drop a WAV, MP3, OGG, FLAC, or M4A recording. Timbre Lab detects note onsets, estimates each slice's fundamental pitch via autocorrelation, extracts phase-aligned 256-sample cycles, and builds either a morphing wavetable or separate octave-mapped wavetables.
              </p>
              {sliceError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{sliceError}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => sliceFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Audio File</span>
              </button>
              <button
                type="button"
                onClick={handleLoadDemoSample}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded border border-cyan-600/50 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load Demo Multi-Timbre Sample</span>
              </button>
              <input
                ref={sliceFileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleLoadAudioFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>
          </div>

          {audioBuffer && (
            <>
              {/* Detection Controls + Waveform Marker Canvas */}
              <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {audioFileName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {audioBuffer.duration.toFixed(2)}s · {audioBuffer.sampleRate} Hz ·{' '}
                      {detectedSlices.filter((s) => s.selected).length}/{detectedSlices.length} slices selected
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        isPlayingRaw ? stopRawPlayback() : playAudioSegment(0)
                      }
                      className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded border transition-colors ${
                        isPlayingRaw
                          ? 'bg-amber-500 border-amber-500 text-slate-950'
                          : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-amber-500/70'
                      }`}
                    >
                      {isPlayingRaw ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )}
                      <span>{isPlayingRaw ? 'Stop Clip' : 'Play Full Clip'}</span>
                    </button>

                    <div className="inline-flex items-center p-0.5 rounded bg-slate-100 dark:bg-[#07090E] border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          setSliceMode('transient');
                          runAutoDetect(audioBuffer, 'transient');
                        }}
                        className={`h-7 px-2.5 text-[11px] font-semibold rounded transition-colors ${
                          sliceMode === 'transient'
                            ? 'bg-white dark:bg-[#171E2E] text-amber-800 dark:text-amber-300'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Auto Transients
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSliceMode('grid');
                          runAutoDetect(audioBuffer, 'grid');
                        }}
                        className={`h-7 px-2.5 text-[11px] font-semibold rounded transition-colors ${
                          sliceMode === 'grid'
                            ? 'bg-white dark:bg-[#171E2E] text-cyan-800 dark:text-cyan-300'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Even Time Grid
                      </button>
                    </div>
                  </div>
                </div>

                {/* Detection Tuning Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  {sliceMode === 'transient' ? (
                    <>
                      <PrecisionSlider
                        compact
                        label="Onset Sensitivity"
                        value={sliceSensitivity}
                        defaultValue={0.55}
                        min={0.1}
                        max={0.95}
                        step={0.05}
                        accent="amber"
                        onChange={(v) => {
                          setSliceSensitivity(v);
                          runAutoDetect(audioBuffer, 'transient', v, sliceMinGapMs, sliceGridCount);
                        }}
                      />
                      <PrecisionSlider
                        compact
                        label="Min Slice Gap"
                        value={sliceMinGapMs}
                        defaultValue={160}
                        min={50}
                        max={600}
                        step={10}
                        integer
                        unit="ms"
                        accent="cyan"
                        onChange={(v) => {
                          setSliceMinGapMs(v);
                          runAutoDetect(audioBuffer, 'transient', sliceSensitivity, v, sliceGridCount);
                        }}
                      />
                    </>
                  ) : (
                    <PrecisionSlider
                      compact
                      label="Grid Slice Count"
                      value={sliceGridCount}
                      defaultValue={6}
                      min={2}
                      max={16}
                      step={1}
                      integer
                      unit="slices"
                      accent="cyan"
                      onChange={(v) => {
                        setSliceGridCount(v);
                        runAutoDetect(audioBuffer, 'grid', sliceSensitivity, sliceMinGapMs, v);
                      }}
                    />
                  )}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click anywhere on the waveform below to insert a manual slice boundary.
                  </div>
                </div>

                {/* Waveform + Slice Markers Canvas */}
                <div className="rounded-md overflow-hidden border border-slate-300 dark:border-slate-700">
                  <canvas
                    ref={slicerCanvasRef}
                    onClick={handleWaveformClickAddCut}
                    className="w-full h-32 block cursor-crosshair select-none"
                  />
                </div>

                {/* Extraction Action Bar */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1 max-w-sm">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300 shrink-0">
                      Wavetable Name
                    </label>
                    <input
                      type="text"
                      value={extractName}
                      onChange={(e) => setExtractName(e.target.value)}
                      className="flex-1 h-9 px-2.5 text-xs bg-slate-50 dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleExtractCombinedWavetable}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap"
                    >
                      <AudioWaveform className="w-3.5 h-3.5" />
                      <span>Extract as 1 Morphing Wavetable</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExtractOctaveMappedSlices}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded border border-cyan-600/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-900 dark:text-cyan-200 transition-colors whitespace-nowrap"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Extract &amp; Auto-Map Across Octaves</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Detected Slices List */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {detectedSlices.map((sl, idx) => {
                  const isPlayingThis = playingSliceId === sl.id;
                  return (
                    <div
                      key={sl.id}
                      className={`bg-white dark:bg-[#111622] border rounded-lg p-3 space-y-2 transition-colors ${
                        sl.selected
                          ? 'border-slate-300 dark:border-slate-700'
                          : 'border-slate-200 dark:border-slate-800 opacity-55'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <input
                            type="checkbox"
                            checked={sl.selected}
                            onChange={(e) =>
                              setDetectedSlices((prev) =>
                                prev.map((item) =>
                                  item.id === sl.id ? { ...item, selected: e.target.checked } : item
                                )
                              )
                            }
                            className="rounded border-slate-400 text-amber-600 focus:ring-amber-500"
                          />
                          <span>Slice S{idx + 1}</span>
                          <span className="font-mono tabular-nums text-[11px] font-normal text-slate-500">
                            {sl.startSec.toFixed(2)}s – {sl.endSec.toFixed(2)}s
                          </span>
                        </label>
                        {detectedSlices.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSliceCut(idx)}
                            title="Remove slice boundary"
                            className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Extracted single-cycle waveform preview */}
                      <div className="flex items-center gap-2.5">
                        <svg
                          viewBox="0 0 110 40"
                          className="w-28 h-10 shrink-0 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B12]"
                        >
                          <line
                            x1="0"
                            y1="20"
                            x2="110"
                            y2="20"
                            className="stroke-slate-300/70 dark:stroke-slate-700"
                            strokeWidth="0.7"
                          />
                          <path
                            d={frameToSvgPath(sl.previewFrame, 110, 40)}
                            fill="none"
                            className="stroke-amber-600 dark:stroke-amber-400"
                            strokeWidth="1.6"
                          />
                        </svg>
                        <div className="flex-1 min-w-0 space-y-1 text-[11px] font-mono tabular-nums">
                          <div className="text-slate-800 dark:text-slate-200">
                            Pitch: {sl.detectedHz} Hz ({midiToNoteName(sl.detectedMidi)})
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            Lock: {Math.round(sl.pitchConfidence * 100)}%
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            isPlayingThis
                              ? stopRawPlayback()
                              : playAudioSegment(sl.startSec, sl.endSec - sl.startSec, sl.id)
                          }
                          className={`flex-1 inline-flex items-center justify-center gap-1 h-7 px-2 text-[11px] font-medium rounded border transition-colors ${
                            isPlayingThis
                              ? 'bg-amber-500 border-amber-500 text-slate-950 font-semibold'
                              : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500/60'
                          }`}
                        >
                          {isPlayingThis ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>Raw Slice</span>
                        </button>
                        <button
                          type="button"
                          onPointerDown={() => playExtractedCycleTone(sl)}
                          onPointerUp={stopCyclePreview}
                          onPointerLeave={stopCyclePreview}
                          onPointerCancel={stopCyclePreview}
                          title="Hold to audition extracted single-cycle wavetable frame"
                          className="flex-1 inline-flex items-center justify-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-cyan-600/45 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 select-none"
                        >
                          <Volume2 className="w-3 h-3" />
                          <span>Hold Cycle</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
