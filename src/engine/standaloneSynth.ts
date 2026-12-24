import { createAudio } from 'audiofxjs/core';
import { createPatchSynth, type PatchSynth, type SynthPatch } from 'audiofxjs/synth';

// The engine that users download. vite.config.ts bundles this file, with the library, into one text.

export interface TimbreLabSynthOptions {
  /** The page's own context. Default: a new one. */
  audioContext?: AudioContext;
  /** Default: the context's destination. */
  destination?: AudioNode;
  onProgramChange?: (program: number) => void;
}

const NO_PATCH: SynthPatch = { id: '', name: '', polyphony: 1, glideMs: 0, nodes: [], connections: [] };
const VOLUME = 0.85;

const clamp = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** What the app's two safety stages do to loud sound, in one curve. */
function safetyCurve(): Float32Array<ArrayBuffer> {
  const bend = (x: number, from: number, room: number) => (x <= from ? x : from + room * Math.tanh((x - from) / room));
  return Float32Array.from({ length: 1024 }, (_, i) => {
    const x = (i * 2) / 1023 - 1;
    return Math.sign(x) * bend(bend(Math.abs(x), 0.78, 0.2), 0.92, 0.14);
  });
}

export class TimbreLabSynth {
  ctx: AudioContext | null;
  patch: SynthPatch | null = null;
  masterGain: GainNode | null = null;
  analyser: AnalyserNode | null = null;
  private readonly destination: AudioNode | null;
  private readonly onProgramChange: ((program: number) => void) | null;
  private synth: PatchSynth | null = null;
  private building: Promise<void> | null = null;
  private macroX = 0.5;
  private macroY = 0.5;
  private modWheel = 0;
  private bend = 0;
  private brightness = 0;
  private volume = VOLUME;
  private pedal = false;
  private latch = false;
  private readonly latched = new Set<number>();
  /** Counts key presses, so that one still waiting for the audio to start can be called off. */
  private presses = 0;
  private readonly calledOff = new Map<number, number>();
  private allCalledOff = 0;
  private startMs = 0;
  private inputMs = 0;

  constructor(options: TimbreLabSynthOptions = {}) {
    this.ctx = options.audioContext ?? null;
    this.destination = options.destination ?? null;
    this.onProgramChange = options.onProgramChange ?? null;
  }

  /** Prepares the audio. Browsers only let sound start after a click, tap or key press. */
  async init(): Promise<AudioContext> {
    if (this.ctx?.state === 'closed') this.forgetContext();
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    const { ctx } = this;
    // Asked every time, as an earlier request may have come before the first click
    const running = ctx.state === 'running' ? undefined : ctx.resume().catch(() => undefined);
    this.building ??= this.build(ctx).finally(() => {
      this.building = null;
    });
    await Promise.all([this.building, running]);
    return ctx;
  }

  warmUp(): Promise<AudioContext> {
    return this.init();
  }

  /**
   * Plays this patch from now on. If only settings changed, notes that are playing follow. Throws if the patch
   * cannot be played, for example because its modules form a loop; before init() has finished, init() does.
   */
  loadPatch(patch: SynthPatch | string): void {
    const next = (typeof patch === 'string' ? JSON.parse(patch) : patch) as SynthPatch;
    if (this.ctx?.state === 'closed') this.forgetContext();
    this.synth?.load(next);
    this.patch = next;
    if (next.macroDefaults) this.setMacroXY(next.macroDefaults.x, next.macroDefaults.y);
    else this.synth?.macros(this.macroX, this.macroY);
  }

  setMacroXY(x: number, y: number): void {
    this.macroX = clamp(x, 0, 1, 0.5);
    this.macroY = clamp(y, 0, 1, 0.5);
    this.synth?.macros(this.macroX, this.macroY);
  }

  /** While latched, notes sound until their key is pressed again. */
  setLatchEnabled(enabled: boolean): void {
    this.latch = Boolean(enabled);
    if (this.latch) return;
    const notes = [...this.latched];
    this.latched.clear();
    for (const note of notes) this.noteOff(note);
  }

  /** `velocity` is 0 to 127. `inputTimeStampMs`, such as MIDIMessageEvent.timeStamp, is only used to measure delays. */
  async noteOn(midi: number, velocity = 100, inputTimeStampMs?: number): Promise<void> {
    if (!this.patch) return;
    if (this.latch) {
      if (this.latched.delete(midi)) return this.noteOff(midi);
      this.latched.add(midi);
    }
    const press = ++this.presses;
    if (!this.synth || this.ctx?.state !== 'running') await this.init();
    if (!this.synth || press <= this.allCalledOff || press <= (this.calledOff.get(midi) ?? 0)) return;
    const start = performance.now();
    this.synth.noteOn(midi, clamp(velocity / 127, 0.02, 1, 0.78));
    const end = performance.now();
    this.startMs = end - start;
    this.inputMs = Number.isFinite(inputTimeStampMs) ? clamp(end - inputTimeStampMs!, 0, 250, 0) : this.startMs;
  }

  noteOff(midi: number): void {
    if (this.latch && this.latched.has(midi)) return;
    this.calledOff.set(midi, this.presses);
    this.synth?.noteOff(midi);
  }

  allNotesOff(): void {
    this.allCalledOff = this.presses;
    this.latched.clear();
    this.synth?.allNotesOff(true);
  }

  /** Takes the bytes of a MIDI message, on any channel. */
  handleMidiMessage(data: ArrayLike<number>, inputTimeStampMs?: number): void {
    if (data.length < 2) return;
    const [status = 0, a = 0, b = 0] = Array.from(data);
    switch (status & 0xf0) {
      case 0x80:
        return this.noteOff(a);
      case 0x90:
        if (b === 0) return this.noteOff(a);
        this.noteOn(a, b, inputTimeStampMs).catch((error: unknown) => console.error('Timbre Lab:', error));
        return;
      case 0xb0:
        return this.controlChange(a, b);
      case 0xc0:
        return this.onProgramChange?.(a);
      case 0xe0:
        this.bend = (((b << 7) | a) - 8192) / 8192;
        this.synth?.pitchBend(this.bend);
    }
  }

  attachMidiAccess(midiAccess: MIDIAccess): void {
    midiAccess.inputs.forEach((input) => {
      input.onmidimessage = (event) => {
        if (event.data) this.handleMidiMessage(event.data, event.timeStamp);
      };
    });
  }

  getLatencyMetrics() {
    const { ctx } = this;
    const open = ctx !== null && ctx.state !== 'closed';
    const sampleRate = open ? ctx.sampleRate : 48000;
    const baseLatencyMs = open ? (ctx.baseLatency || 128 / sampleRate) * 1000 : 0;
    const outputLatencyMs = open ? (ctx.outputLatency || 0) * 1000 : 0;
    return {
      state: open ? ctx.state : 'standby', sampleRate, baseLatencyMs, outputLatencyMs,
      dspBuildMs: this.startMs, inputToDspMs: this.inputMs, lookaheadMs: 0,
      totalMs: open ? this.inputMs + baseLatencyMs + outputLatencyMs : 0,
    };
  }

  private async build(ctx: AudioContext): Promise<void> {
    if (this.synth) return;
    const audio = await createAudio({ context: ctx, effects: [], autoResume: false });
    const synth = await createPatchSynth(audio, NO_PATCH);
    // Only its worklets are needed: the master bus is below
    await audio.dispose();
    try {
      if (this.patch) synth.load(this.patch);
    } catch (error) {
      synth.dispose();
      this.patch = null;
      throw error;
    }
    this.masterGain = new GainNode(ctx, { gain: this.volume });
    this.analyser = new AnalyserNode(ctx, { fftSize: 2048 });
    const safety = new WaveShaperNode(ctx, { curve: safetyCurve() });
    synth.connect(safety);
    const destination = this.destination?.context === ctx ? this.destination : ctx.destination;
    safety.connect(this.masterGain).connect(this.analyser).connect(destination);
    synth.macros(this.macroX, this.macroY);
    synth.modWheel(this.modWheel);
    synth.pitchBend(this.bend);
    synth.brightness(this.brightness);
    synth.sustain(this.pedal);
    this.synth = synth;
  }

  private controlChange(controller: number, value: number): void {
    switch (controller) {
      case 1:
        this.modWheel = value / 127;
        return this.synth?.modWheel(this.modWheel);
      case 7:
        this.volume = (value / 127) * 1.1;
        this.masterGain?.gain.setTargetAtTime(this.volume, this.ctx!.currentTime, 0.02);
        return;
      case 64:
        this.pedal = value >= 64;
        return this.synth?.sustain(this.pedal);
      case 74:
        this.brightness = (value / 127 - 0.5) * 4000;
        return this.synth?.brightness(this.brightness);
      case 120:
      case 123:
        return this.allNotesOff();
    }
  }

  private forgetContext(): void {
    this.allNotesOff();
    this.synth?.dispose();
    this.synth = null;
    this.masterGain = null;
    this.analyser = null;
    this.building = null;
    this.ctx = null;
  }
}
