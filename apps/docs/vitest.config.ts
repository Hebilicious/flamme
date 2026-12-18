import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

import { flamme } from '@flamme-graphql/vite';

/**
 * The app's vitest entry point, which the moon `test` task runs.
 *
 * `flamme()` is first for the same reason it is first in `vite.config.ts`: the components and the
 * check modules declare documents with `graphql()` tags, and those have to be compiled away before
 * `@vue/compiler-sfc` (and esbuild) see them. The plugin also runs codegen, but `moon.yml` declares
 * `deps: ['~:codegen', '~:content']`, so both generated trees exist before vitest starts and are part
 * of the task's input hash.
 *
 * Unlike the pokedex app's config, this one does not alias `@flamme-graphql/*` to package sources: the
 * documentation app is checked against the same built packages the browser bundle uses, so a check
 * that passes here cannot fail in the browser because of a different module instance.
 */
const fromHere = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: fromHere('.'),
  plugins: [flamme(), vue()],
  resolve: {
    alias: {
      $flamme: fromHere('.flamme'),
      '$flamme/*': fromHere('.flamme/*'),
    },
  },
  test: {
    name: 'docs-app',
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    maxWorkers: 2,
    testTimeout: 20000,
  },
});
