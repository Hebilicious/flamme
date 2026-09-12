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
 * Vize composes as an ordinary Vite plugin, but it resolves every `.vue` request to its own
 * compiled id (`<abs>.vue.ts?vue&vize`) before our transform sees the SFC. `houdiniVue()` detects
 * that id and rewrites the surviving `graphql()` tags and `.gql` specifiers in the compiled module,
 * then asserts that no tag survived: a bundle with an uncompiled document fails the build with
 * HV2004 instead of shipping and throwing at runtime.
 */
export default defineConfig({
  plugins: [houdiniVue(), vize(), pokedexApi()],
  build: {
    outDir: 'dist-vize',
    sourcemap: true,
  },
});
