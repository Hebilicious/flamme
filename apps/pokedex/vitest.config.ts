import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

import { houdiniVue } from '@houdini-vue/vite';

/**
 * The app's vitest entry point.
 *
 * It replaces `server/vitest.config.ts` as the config the moon `test` task uses,
 * for one reason: the app's components declare documents with `graphql()` tags,
 * `.gql` imports and gql blocks, and those need `houdiniVue()` in the plugin list
 * before `@vue/compiler-vue` compiles the SFC. All the server fixture's tests are
 * declared here too (the `pokedex-server` project), so one run still covers the
 * whole project; `server/vitest.config.ts` is left untouched and still works
 * standalone.
 *
 * `houdiniVue()` also runs codegen through its `configureServer` hook, but
 * `moon.yml` declares `deps: ['~:codegen']` so the tree exists before vitest
 * starts (and is part of this task's input hash).
 */
const fromHere = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const project = (
  name: string,
  include: string,
  environment: 'node' | 'jsdom',
): TestProjectConfiguration => ({
  extends: true,
  test: { name, environment, include: [include] },
});

export default defineConfig({
  root: fromHere('.'),
  plugins: [houdiniVue(), vue()],
  resolve: {
    alias: {
      // Tests run against sources, so no build is required first.
      '@houdini-vue/core': fromHere('../../packages/core/src/index.ts'),
      '@houdini-vue/router': fromHere('../../packages/router/src/index.ts'),
      '@houdini-vue/runtime': fromHere('../../packages/runtime/src/index.ts'),
      '@houdini-vue/vue': fromHere('../../packages/vue/src/index.ts'),
      '@houdini-vue/vite': fromHere('../../packages/vite/src/index.ts'),
      '@houdini-vue/cli': fromHere('../../packages/cli/src/index.ts'),
      // The generated tree is a directory alias; `houdiniVue()` injects the same
      // pair, and repeating it keeps a bare `vitest` run working without the
      // plugin's `config` hook.
      '$houdini-vue': fromHere('.houdini-vue'),
      '$houdini-vue/*': fromHere('.houdini-vue/*'),
    },
  },
  test: {
    passWithNoTests: false,
    // The fixture API answers `Info` after a 500 ms artificial delay (the example's shimmers need
    // it), and the integration suite navigates several times per test.
    testTimeout: 20000,
    projects: [
      project('pokedex-app', 'test/**/*.test.ts', 'jsdom'),
      project('pokedex-server', 'server/test/**/*.test.ts', 'node'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/pokedex',
      include: ['src/**/*.ts', 'server/**/*.ts'],
      // `data/generate.ts` is exercised by `server/test/dataset.test.ts`, but its
      // CLI entry point is not part of the app's runtime coverage scope.
      exclude: ['src/main.ts', 'server/test/**', 'server/vitest.config.ts', 'vitest.config.ts'],
      // Same gates as the workspace packages and the root configuration
      // (root `vitest.config.ts`: lines 90, functions 90, branches 85,
      // statements 90). A project-local config must not lower them.
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
