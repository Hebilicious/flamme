import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

import { flamme } from '@flamme/vite';

/**
 * The app's vitest entry point, which the moon `test` task runs.
 *
 * `flamme()` is first for the same reason it is first in `vite.config.ts`: the components and the
 * check modules declare documents with `graphql()` tags, and those have to be compiled away before
 * `@vue/compiler-sfc` (and esbuild) see them. The plugin also runs codegen, but `moon.yml` declares
 * `deps: ['~:codegen', '~:content']`, so both generated trees exist before vitest starts and are part
 * of the task's input hash.
 *
 * Unlike the pokedex app's config, this one does not alias `@flamme/*` to package sources: the
 * documentation app is checked against the same built packages the browser bundle uses, so a check
 * that passes here cannot fail in the browser because of a different module instance.
 */
const fromHere = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: fromHere('.'),
  plugins: [flamme(), vue()],
  resolve: {
    alias: {
      // The generated tree is a directory alias; `flamme()` injects the same pair, and repeating it
      // keeps a bare `vitest` run working without the plugin's `config` hook.
      $flamme: fromHere('.flamme'),
      '$flamme/*': fromHere('.flamme/*'),
    },
  },
  test: {
    name: 'docs-app',
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    // Same bound as the root config: `moon run :test` starts every project at once, and each project
    // spawns its own worker pool.
    maxWorkers: 2,
    // The proof suite runs three real client lifecycles, each of which restores a snapshot.
    testTimeout: 20000,
  },
});
