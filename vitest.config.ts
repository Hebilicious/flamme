/// <reference types="node" />
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Owned sources: everything under a project's `src`, minus entry points. */
const COVERAGE_INCLUDE = ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts'];
const COVERAGE_EXCLUDE = ['**/main.ts'];

/**
 * `graphql` as Node itself resolves it (the CommonJS entry), for the `local` project.
 *
 * GraphQL Yoga is loaded by Node and gets that entry, while a source file vite transforms would get
 * the `module` entry: two copies of `GraphQLError`. With two copies Yoga masks every error message
 * as "Unexpected error.", the resolvers' own included; a refusal's status and code still arrive,
 * because `@flamme-graphql/local/envelop` puts them on the result's `extensions` too (the envelop suite
 * passes without this pin except for the test that compares a replayed error's message). The pin
 * gives the suite the one copy a deployed server has.
 */
const nodeGraphql = createRequire(fromRoot('./packages/local/package.json')).resolve('graphql');
const pothosGraphql = createRequire(fromRoot('./packages/pothos/package.json')).resolve('graphql');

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
  ...(name === 'local'
    ? { resolve: { alias: [{ find: /^graphql$/, replacement: nodeGraphql }] } }
    : name === 'pothos'
      ? { resolve: { alias: [{ find: /^graphql$/, replacement: pothosGraphql }] } }
      : {}),
  test: {
    name,
    environment,
    ...(name === 'cli' ? { testTimeout: 60_000, hookTimeout: 60_000 } : {}),
    include: [`${dir}/test/**/*.test.ts`],
    ...(name === 'vue' ? { exclude: [`${dir}/test/**/*.vapor.test.ts`] } : {}),
    typecheck: {
      enabled: true,
      include: [`${dir}/test/**/*.test-d.ts`],
      tsconfig: `${dir}/tsconfig.json`,
      checker: fromRoot('./scripts/tsc-ext'),
    },
  },
});

const vueVaporProject: TestProjectConfiguration = {
  extends: true,
  resolve: {
    alias: [
      { find: /^vue$/, replacement: 'vue/dist/vue.runtime.esm-bundler.js' },
      {
        find: /^@vue\/runtime-core$/,
        replacement: '@vue/runtime-core/dist/runtime-core.esm-bundler.js',
      },
      {
        find: /^@vue\/runtime-dom$/,
        replacement: '@vue/runtime-dom/dist/runtime-dom.esm-bundler.js',
      },
      { find: '@flamme-graphql/runtime', replacement: fromRoot('./packages/runtime/src/index.ts') },
      { find: '@flamme-graphql/vue/ssr', replacement: fromRoot('./packages/vue/src/ssr.ts') },
      { find: '@flamme-graphql/vue', replacement: fromRoot('./packages/vue/src/index.ts') },
    ],
  },
  test: {
    name: 'vue-vapor',
    environment: 'jsdom',
    server: {
      deps: {
        inline: ['vue', /^@vue\//],
      },
    },
    include: ['packages/vue/test/**/*.vapor.test.ts'],
  },
};

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@flamme-graphql/content-mapper': fromRoot('./packages/content-mapper/src/index.ts'),
      '@flamme-graphql/core/persisted': fromRoot('./packages/core/src/persisted.ts'),
      '@flamme-graphql/core': fromRoot('./packages/core/src/index.ts'),
      '@flamme-graphql/runtime/testing': fromRoot('./packages/runtime/src/testing.ts'),
      '@flamme-graphql/runtime': fromRoot('./packages/runtime/src/index.ts'),
      '@flamme-graphql/vue/ssr': fromRoot('./packages/vue/src/ssr.ts'),
      '@flamme-graphql/vue/testing': fromRoot('./packages/vue/src/testing.ts'),
      '@flamme-graphql/vue': fromRoot('./packages/vue/src/index.ts'),
      '@flamme-graphql/effect/vue': fromRoot('./packages/effect/src/vue/index.ts'),
      '@flamme-graphql/effect': fromRoot('./packages/effect/src/index.ts'),
      '@flamme-graphql/pothos/vite': fromRoot('./packages/pothos/src/vite.ts'),
      '@flamme-graphql/pothos': fromRoot('./packages/pothos/src/index.ts'),
      '@flamme-graphql/vite': fromRoot('./packages/vite/src/index.ts'),
      '@flamme-graphql/cli': fromRoot('./packages/cli/src/index.ts'),
      '@flamme-graphql/router/auto': fromRoot('./packages/router/src/auto.ts'),
      '@flamme-graphql/router/codegen': fromRoot('./packages/router/src/codegen.ts'),
      '@flamme-graphql/router': fromRoot('./packages/router/src/index.ts'),
      '@flamme-graphql/local/vue': fromRoot('./packages/local/src/vue.ts'),
      '@flamme-graphql/local/server': fromRoot('./packages/local/src/server.ts'),
      '@flamme-graphql/local/envelop': fromRoot('./packages/local/src/envelop.ts'),
      '@flamme-graphql/local': fromRoot('./packages/local/src/index.ts'),
    },
  },
  test: {
    passWithNoTests: false,
    maxWorkers: 2,
    projects: [
      project('content-mapper', 'packages/content-mapper', 'node'),
      project('core', 'packages/core', 'node'),
      project('runtime', 'packages/runtime', 'node'),
      project('vue', 'packages/vue', 'jsdom'),
      vueVaporProject,
      project('effect', 'packages/effect', 'node'),
      project('pothos', 'packages/pothos', 'node'),
      project('vite', 'packages/vite', 'node'),
      project('router', 'packages/router', 'node'),
      project('local', 'packages/local', 'jsdom'),
      project('cli', 'packages/cli', 'node'),
      project('nuxt', 'packages/nuxt', 'node'),
      project('pokedex', 'apps/pokedex', 'jsdom'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage/all',
      include: COVERAGE_INCLUDE,
      exclude: COVERAGE_EXCLUDE,
    },
  },
});
