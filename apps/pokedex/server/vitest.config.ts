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
      '@flamme-graphql/core': fromHere('../../../packages/core/src/index.ts'),
      '@flamme-graphql/runtime': fromHere('../../../packages/runtime/src/index.ts'),
      '@flamme-graphql/vue': fromHere('../../../packages/vue/src/index.ts'),
      '@flamme-graphql/vite': fromHere('../../../packages/vite/src/index.ts'),
      '@flamme-graphql/cli': fromHere('../../../packages/cli/src/index.ts'),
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
      exclude: ['src/main.ts', 'server/test/**', 'server/vitest.config.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
