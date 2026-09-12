import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

/**
 * Project-local vitest entry point for the Pokédex app.
 *
 * The app test project (jsdom, `test/`) is the one the root `vitest.config.ts`
 * also knows about; the server fixture got its own project here so that the
 * `server/test/**` specs run in a node environment without touching the
 * root-only configuration.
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
  root: fromHere('..'),
  plugins: [vue()],
  resolve: {
    alias: {
      // Tests run against sources, so no build is required first.
      '@houdini-vue/core': fromHere('../../../packages/core/src/index.ts'),
      '@houdini-vue/runtime': fromHere('../../../packages/runtime/src/index.ts'),
      '@houdini-vue/vue': fromHere('../../../packages/vue/src/index.ts'),
      '@houdini-vue/vite': fromHere('../../../packages/vite/src/index.ts'),
      '@houdini-vue/cli': fromHere('../../../packages/cli/src/index.ts'),
    },
  },
  test: {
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
      exclude: ['src/main.ts', 'server/test/**', 'server/vitest.config.ts'],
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
