import { defineConfig } from 'vite';
import { vize } from '@vizejs/vite-plugin';

import { houdiniVue } from '@houdini-vue/vite';

import { pokedexApi } from './vite.fixture-api.js';

/**
 * The second Vite config (D8, REQ-5.5): the same app compiled by Vize instead of
 * `@vitejs/plugin-vue`. `houdiniVue()` still comes first because its transform
 * plugin is `enforce: 'pre'`; it also detects `vize()` in the plugin list and
 * uses `@vizejs/native` as its SFC analyzer (`sfc: 'auto'`, spec §10.1), which is
 * what exercises the Vize custom-block seam.
 *
 * `moon run pokedex:build-vize` builds it; `pnpm dev:vize` serves it.
 *
 * **Known failure (reported, not silently dropped).** The bundle *builds*, but it
 * is broken at runtime: under `vize@0.419.0` the `houdiniVue()` transform never
 * rewrites the `graphql()` tags in `.vue` files, so the shipped bundle contains
 * the uncompiled tag source and throws `graphql() must be compiled away: …` before
 * the app mounts. `vize({ scanPatterns: [] })` (disable startup pre-compilation)
 * and `houdiniVue({ sfc: 'vue-compiler' })` were both tried and neither changed
 * the result. Details and evidence are in `research/slice7-report.md`.
 */
export default defineConfig({
  plugins: [houdiniVue(), vize(), pokedexApi()],
  build: {
    outDir: 'dist-vize',
    sourcemap: true,
  },
});
