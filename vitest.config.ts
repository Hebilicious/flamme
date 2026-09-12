/// <reference types="node" />
import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Owned sources: everything under a project's `src`, minus entry points. */
const COVERAGE_INCLUDE = ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'];
const COVERAGE_EXCLUDE = ['**/main.ts'];

/**
 * The one and only coverage gate: 90/90/85/90 over `COVERAGE_INCLUDE`.
 *
 * `coverage` is a root-only option in vitest 5, but a project that supplies its
 * own config file (`apps/pokedex` runs `server/vitest.config.ts`) replaces this
 * object wholesale and would silently drop the thresholds. The moon `test` task
 * therefore repeats these numbers as `--coverage.thresholds.*` CLI arguments,
 * which win over any config file. Change the numbers here *and* in
 * `.moon/tasks/all.yml`; the moon task is what makes them non-optional.
 */
const COVERAGE_THRESHOLDS = {
  lines: 90,
  functions: 90,
  branches: 85,
  statements: 90,
} as const;

/**
 * Declares one vitest project per workspace package. `coverage` is a root-only
 * option in vitest 5, so the per-project coverage globs and report directories
 * are supplied by the moon `test` task on the CLI instead.
 *
 * `typecheck` runs `tsc` once per project and is enabled for every package that
 * publishes types. `typecheck.tsconfig` is mandatory: without it vitest spawns
 * `tsc --noEmit` with no `-p`, tsc loads the repo-root `tsconfig.json` (which is
 * `files: []`), and every `*-d.ts` suite silently passes against an empty
 * program. A per-project `tsconfig` is used rather than one dedicated
 * typecheck project so that each project's own `lib`/`types` (DOM for `vue`,
 * `types: ["node"]` for `cli`/`vite`) applies to its type tests.
 *
 * `checker` must be set here and not on the CLI: vitest 5.0.0 silently ignores
 * `--typecheck.checker=vue-tsc` (verified by instrumenting the spawn), and
 * without `vue-tsc` a `.vue` import is an unresolved module.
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
    // The CLI suite spawns the built `dist/bin.js` and reads its pipes; those
    // spawns are slow when all projects run in parallel, and the default 5s
    // budget produced intermittent failures under load (they pass in isolation).
    // A process-spawning suite is worth a longer budget than a unit suite.
    ...(name === 'cli' ? { testTimeout: 30_000, hookTimeout: 30_000 } : {}),
    include: [`${dir}/test/**/*.test.ts`],
    typecheck: {
      enabled: true,
      include: [`${dir}/test/**/*.test-d.ts`],
      tsconfig: `${dir}/tsconfig.json`,
      checker: name === 'vue' ? 'vue-tsc' : 'tsc',
    },
  },
});

export default defineConfig({
  // `.vue` single file components have to be compiled before vitest can import
  // them. Project entries use `extends: true`, so every project (including the
  // jsdom `vue` and `pokedex` projects) inherits this plugin.
  plugins: [vue()],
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
      thresholds: COVERAGE_THRESHOLDS,
    },
  },
});
