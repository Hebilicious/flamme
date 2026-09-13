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
    ...(name === 'cli' ? { testTimeout: 60_000, hookTimeout: 60_000 } : {}),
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
      '@flamme/core': fromRoot('./packages/core/src/index.ts'),
      '@flamme/runtime': fromRoot('./packages/runtime/src/index.ts'),
      '@flamme/vue': fromRoot('./packages/vue/src/index.ts'),
      // the same prefix rule for `@flamme/effect`: `/vue` must precede the bare entry
      '@flamme/effect/vue': fromRoot('./packages/effect/src/vue/index.ts'),
      '@flamme/effect': fromRoot('./packages/effect/src/index.ts'),
      '@flamme/vite': fromRoot('./packages/vite/src/index.ts'),
      '@flamme/cli': fromRoot('./packages/cli/src/index.ts'),
      // the subpath entry must precede the bare one: Vite picks the first alias whose key is a
      // prefix of the specifier, so `@flamme/router` would otherwise swallow `/auto`
      '@flamme/router/auto': fromRoot('./packages/router/src/auto.ts'),
      '@flamme/router/codegen': fromRoot('./packages/router/src/codegen.ts'),
      '@flamme/router': fromRoot('./packages/router/src/index.ts'),
      // the same prefix rule for `@flamme/local`: `/vue` must precede the bare entry
      '@flamme/local/vue': fromRoot('./packages/local/src/vue.ts'),
      '@flamme/local': fromRoot('./packages/local/src/index.ts'),
    },
  },
  test: {
    passWithNoTests: false,
    // Bound the process fan-out. `moon run :test` starts all seven projects at
    // once, and each project spawns its own worker pool plus, for `cli`, real
    // `dist/bin.js` child processes. Unbounded, that oversubscribes the machine
    // and vitest fails with worker-start timeouts that have nothing to do with
    // the code under test (observed on a busy host, and on an idle one only
    // after raising the parallelism). Two workers per project keeps every suite
    // comfortably above its timeout without changing what is tested.
    maxWorkers: 2,
    minWorkers: 1,
    projects: [
      project('core', 'packages/core', 'node'),
      project('runtime', 'packages/runtime', 'node'),
      project('vue', 'packages/vue', 'jsdom'),
      project('effect', 'packages/effect', 'node'),
      project('vite', 'packages/vite', 'node'),
      project('router', 'packages/router', 'node'),
      project('local', 'packages/local', 'jsdom'),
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
