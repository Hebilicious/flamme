import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { flamme } from '@flamme/vite';

import { docsContent } from './scripts/content-plugin.js';

/**
 * The documentation app's Vite config.
 *
 * `docsContent()` is the markdown pipeline: it turns this app's own `content/**\/*.md` into the typed
 * content module `src/content.ts` re-exports, and regenerates it when a page changes during
 * `vite dev`.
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
    // One stylesheet for the whole app, linked from `<head>` and therefore render-blocking. With the
    // default (a CSS file per async chunk) a page's component styles arrive *after* the first paint:
    // the shell renders unstyled for a moment and then moves, which is the layout shift this app
    // measured at 1.75 CLS on a throttled cold load. The whole stylesheet is a few kB.
    cssCodeSplit: false,
  },
  ssr: {
    // The workspace packages ship ESM with `.js` specifiers that Node resolves through their
    // `exports` map, so the SSR build can leave them external. `@flamme/vue` and friends are
    // ordinary node_modules-shaped packages by the time Vite sees them.
    external: ['@flamme/core', '@flamme/vite'],
  },
});
