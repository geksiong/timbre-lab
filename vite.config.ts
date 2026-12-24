import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {build} from 'esbuild';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const ENGINE_BANNER = `/**
 * Timbre Lab: a synthesizer for web pages, in one file without dependencies.
 *
 *   import { TimbreLabSynth } from './timbre-lab-engine.mjs';
 *   const synth = new TimbreLabSynth();
 *   synth.loadPatch(patchJson);
 *   await synth.init(); // after a click or key press
 *   synth.handleMidiMessage([0x90, 60, 110]); // Note On C4
 */`;

/** Bundles the engine that users can download into the text of one file. */
function standaloneEngine(): Plugin {
  const id = 'virtual:timbre-lab-engine';
  return {
    name: 'standalone-engine',
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    async load(resolved) {
      if (resolved !== `\0${id}`) return undefined;
      const entry = path.resolve(__dirname, 'src/engine/standaloneSynth.ts');
      this.addWatchFile(entry);
      const {outputFiles} = await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: 'esm',
        target: 'es2022',
        legalComments: 'none',
        banner: {js: ENGINE_BANNER},
      });
      return `export default ${JSON.stringify(outputFiles[0].text)};`;
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), standaloneEngine()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
