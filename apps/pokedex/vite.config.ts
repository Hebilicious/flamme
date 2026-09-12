import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { houdiniVue } from '@houdini-vue/vite';

import { pokedexApi } from './vite.fixture-api.js';

/**
 * The app's default Vite config: `houdiniVue()` first (its `transform` plugin is
 * `enforce: 'pre'`, so it must precede the Vue compiler, spec §10.1), then
 * `@vitejs/plugin-vue`, then the fixture API. `vite.config.vize.ts` is the same
 * app under `vize()` (D8, REQ-5.5).
 *
 * `houdiniVue()` injects the `$houdini-vue` alias and writes `.houdini-vue/`
 * (codegen) in `configureServer`/`buildStart`; it also writes the generated
 * `tsconfig.json` the app's own tsconfig extends.
 */
export default defineConfig({
  plugins: [houdiniVue(), vue(), pokedexApi()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
