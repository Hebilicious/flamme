import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { flamme } from '@flamme/vite';

import { docsContent } from './scripts/content-plugin.js';

/**
 * The documentation app's Vite config.
 *
 * `docsContent()` is the markdown pipeline: it turns `docs/**\/*.md` and this app's own
 * `content/**\/*.md` into the typed content module `src/content.ts` re-exports, and regenerates it
 * when either directory changes during `vite dev`.
 *
 * `flamme()` must precede the Vue compiler (its `transform` plugin is `enforce: 'pre'`, spec §10.1).
 * It injects the `$flamme` alias and writes `.flamme/` (artifacts, route table, cache keys) in
 * `buildStart`/`configureServer`, so the app has a generated tree in dev and in build without a
 * separate step. The moon `codegen` task runs the same pass through the CLI.
 */
export default defineConfig({
  plugins: [docsContent(), flamme(), vue()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  ssr: {
    // The workspace packages ship ESM with `.js` specifiers that Node resolves through their
    // `exports` map, so the SSR build can leave them external. `@flamme/vue` and friends are
    // ordinary node_modules-shaped packages by the time Vite sees them.
    external: ['@flamme/core', '@flamme/vite'],
  },
});
