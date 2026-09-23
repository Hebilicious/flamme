import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

import { flamme } from '@flamme/vite';

/**
 * The app's vitest entry point: the same plugin list as `vite.config.ts`, minus the two fixture
 * endpoints (the tests drive the handlers themselves, and the app's transports are replaced with
 * recording ones).
 *
 * `flamme()` is in the list for the same reason `vite.config.ts` has it: it injects the `$flamme`
 * alias, writes the generated route table and compiles any `graphql()` tag or `.gql` import an app
 * adds. `moon.yml` declares `deps: ['~:codegen']`, so the tree exists before vitest starts, and this
 * run's own pass then rewrites nothing.
 *
 * Two projects: the app (jsdom) and the two endpoints (node). One run covers both, and the coverage
 * thresholds are the workspace's.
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
      // Tests run against sources, so no package build is required first.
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
      // The generated tree is a directory alias; `flamme()` injects the same pair, and repeating it
      // keeps a bare `vitest` run working without the plugin's `config` hook.
      $flamme: fromHere('.flamme'),
      '$flamme/*': fromHere('.flamme/*'),
    },
  },
  test: {
    passWithNoTests: false,
    testTimeout: 20000,
    // Same bound as the root config: `moon run :test` starts every project at once, and unbounded
    // workers oversubscribe the host.
    maxWorkers: 2,
    projects: [
      project('storefront-app', 'test/**/*.test.ts', 'jsdom'),
      project('storefront-server', 'server/test/**/*.test.ts', 'node'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/storefront',
      include: ['src/**/*.ts', 'server/**/*.ts'],
      // `src/main.ts` is the browser entry point (mounting `#app`), which the mount helper replaces.
      exclude: ['src/main.ts', 'server/test/**', 'vitest.config.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
