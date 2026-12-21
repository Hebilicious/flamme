import cssforge from '@hebilicious/cssforge-unplugin/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { flamme } from '@flamme-graphql/vite';

import { pokedexApi } from './vite.fixture-api.js';

/**
 * The app's default Vite config: `cssforge()` generates `virtual:cssforge.css` design tokens,
 * `flamme()` runs next (its `transform` plugin is `enforce: 'pre'`, so it must precede the Vue
 * compiler, spec §10.1), then `@vitejs/plugin-vue`, then the fixture API. `vite.config.vize.ts` is
 * the same app under `vize()` (D8, REQ-5.5).
 *
 * `flamme()` injects the `$flamme` alias and writes `.flamme/`
 * (codegen) in `configureServer`/`buildStart`; it also writes the generated
 * `tsconfig.json` the app's own tsconfig extends.
 */
export default defineConfig({
  plugins: [cssforge({ config: './cssforge.config.ts' }), flamme(), vue(), pokedexApi()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
