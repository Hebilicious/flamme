import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

import { flamme } from '@flamme/vite';

/**
 * The app's vitest entry point.
 *
 * It replaces `server/vitest.config.ts` as the config the moon `test` task uses,
 * for one reason: the app's components declare documents with `graphql()` tags,
 * `.gql` imports and gql blocks, and those need `flamme()` in the plugin list
 * before `@vue/compiler-vue` compiles the SFC. All the server fixture's tests are
 * declared here too (the `pokedex-server` project), so one run still covers the
 * whole project; `server/vitest.config.ts` is left untouched and still works
 * standalone.
 *
 * `flamme()` also runs codegen through its `configureServer` hook, but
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
  plugins: [flamme(), vue()],
  resolve: {
    alias: {
      // Tests run against sources, so no build is required first.
      '@flamme/core': fromHere('../../packages/core/src/index.ts'),
      // the subpath entry must precede the bare one: Vite picks the first alias whose key is a
      // prefix of the specifier, so `@flamme/router` would otherwise swallow `/auto`
      '@flamme/router/auto': fromHere('../../packages/router/src/auto.ts'),
      '@flamme/router': fromHere('../../packages/router/src/index.ts'),
      '@flamme/runtime': fromHere('../../packages/runtime/src/index.ts'),
      '@flamme/vue': fromHere('../../packages/vue/src/index.ts'),
      '@flamme/vite': fromHere('../../packages/vite/src/index.ts'),
      '@flamme/cli': fromHere('../../packages/cli/src/index.ts'),
      // the same prefix rule for `@flamme/local`: `/vue` must precede the bare entry
      '@flamme/local/vue': fromHere('../../packages/local/src/vue.ts'),
      '@flamme/local': fromHere('../../packages/local/src/index.ts'),
      // The generated tree is a directory alias; `flamme()` injects the same
      // pair, and repeating it keeps a bare `vitest` run working without the
      // plugin's `config` hook.
      '$flamme': fromHere('.flamme'),
      '$flamme/*': fromHere('.flamme/*'),
    },
  },
  test: {
    passWithNoTests: false,
    // The fixture API answers `Info` after a 500 ms artificial delay (the example's shimmers need
    // it), and the integration suite navigates several times per test.
    testTimeout: 20000,
    // Same bound as the root config: `moon run :test` starts every project at once, and the app
    // suite also spawns the fixture server, so unbounded workers oversubscribe the host and fail
    // with worker-start timeouts that have nothing to do with the code under test.
    maxWorkers: 2,
    projects: [
      project('pokedex-app', 'test/**/*.test.ts', 'jsdom'),
      project('pokedex-server', 'server/test/**/*.test.ts', 'node'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/pokedex',
      include: ['src/**/*.ts', 'server/**/*.ts', 'shared/**/*.ts'],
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
