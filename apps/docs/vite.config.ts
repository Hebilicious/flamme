import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

import { flamme } from '@flamme-graphql/vite';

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
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: 'docs-sections',
              name: (id) => /[\\/]\.content[\\/](section-[a-z-]+|error-codes)\.ts$/.exec(id)?.[1],
            },
          ],
        },
      },
    },
    cssCodeSplit: false,
  },
  ssr: {
    external: ['@flamme-graphql/core', '@flamme-graphql/vite'],
  },
});
