/// <reference types="node" />
import { fileURLToPath } from 'node:url';

import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Owned sources: everything under a project's `src`, minus entry points. */
const COVERAGE_INCLUDE = ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'];
const COVERAGE_EXCLUDE = ['**/main.ts'];

/**
 * Declares one vitest project per workspace package. `coverage` is a root-only
 * option in vitest 5, so the per-project coverage globs and report directories
 * are supplied by the moon `test` task on the CLI instead.
 */
const project = (
  name: string,
  dir: string,
  environment: 'node' | 'jsdom',
): TestProjectConfiguration => ({
  extends: true,
  test: {
    name,
    environment,
    include: [`${dir}/test/**/*.test.ts`],
    typecheck: {
      enabled: name === 'core',
      include: [`${dir}/test/**/*.test-d.ts`],
    },
  },
});

export default defineConfig({
  resolve: {
    alias: {
      // Tests and the example app run against sources, so no build is required
      // before `moon run :test`. Production builds resolve through the
      // `exports` field of each package manifest instead.
      '@houdini-vue/core': fromRoot('./packages/core/src/index.ts'),
      '@houdini-vue/runtime': fromRoot('./packages/runtime/src/index.ts'),
      '@houdini-vue/vue': fromRoot('./packages/vue/src/index.ts'),
      '@houdini-vue/vite': fromRoot('./packages/vite/src/index.ts'),
      '@houdini-vue/cli': fromRoot('./packages/cli/src/index.ts'),
      '@houdini-vue/router': fromRoot('./packages/router/src/index.ts'),
    },
  },
  test: {
    passWithNoTests: false,
    projects: [
      project('core', 'packages/core', 'node'),
      project('runtime', 'packages/runtime', 'node'),
      project('vue', 'packages/vue', 'jsdom'),
      project('vite', 'packages/vite', 'node'),
      project('router', 'packages/router', 'node'),
      project('cli', 'packages/cli', 'node'),
      project('pokedex', 'apps/pokedex', 'jsdom'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage/all',
      include: COVERAGE_INCLUDE,
      exclude: COVERAGE_EXCLUDE,
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
