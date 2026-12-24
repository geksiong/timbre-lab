import { createAudio } from 'audiofxjs/core';
import { createPatchSynth, type PatchSynth } from 'audiofxjs/synth';
import type { SynthPatch } from './types';

const NO_PATCH = { id: '', name: '', polyphony: 1, glideMs: 0, nodes: [], connections: [] };
let checker: Promise<PatchSynth> | null = null;

/** Why the downloadable engine cannot play a patch, or null if it can. */
export async function whyNotExportable(patch: SynthPatch): Promise<string | null> {
  checker ??= (async () => {
    const context = new OfflineAudioContext(2, 128, 44100);
    return createPatchSynth(await createAudio({ context, effects: [], autoResume: false }), NO_PATCH);
  })();
  const synth = await checker;
  try {
    synth.load(patch);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
