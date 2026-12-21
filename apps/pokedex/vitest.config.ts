import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

import { flamme } from '@flamme-graphql/vite';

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
  ...(environment === 'jsdom'
    ? {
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
          ],
        },
      }
    : {}),
  test: {
    name,
    environment,
    include: [include],
    ...(environment === 'jsdom'
      ? { server: { deps: { inline: ['vue', 'vue-router', '@vue/test-utils', /^@vue\//] } } }
      : {}),
  },
});

export default defineConfig({
  root: fromHere('.'),
  plugins: [flamme(), vue()],
  resolve: {
    alias: {
      '@flamme-graphql/core': fromHere('../../packages/core/src/index.ts'),
      '@flamme-graphql/router/auto': fromHere('../../packages/router/src/auto.ts'),
      '@flamme-graphql/router': fromHere('../../packages/router/src/index.ts'),
      '@flamme-graphql/runtime': fromHere('../../packages/runtime/src/index.ts'),
      '@flamme-graphql/vue': fromHere('../../packages/vue/src/index.ts'),
      '@flamme-graphql/vite': fromHere('../../packages/vite/src/index.ts'),
      '@flamme-graphql/cli': fromHere('../../packages/cli/src/index.ts'),
      '@flamme-graphql/local/vue': fromHere('../../packages/local/src/vue.ts'),
      '@flamme-graphql/local/server': fromHere('../../packages/local/src/server.ts'),
      '@flamme-graphql/local': fromHere('../../packages/local/src/index.ts'),
      $flamme: fromHere('.flamme'),
      '$flamme/*': fromHere('.flamme/*'),
    },
  },
  test: {
    passWithNoTests: false,
    testTimeout: 20000,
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
      exclude: ['src/main.ts', 'server/test/**', 'server/vitest.config.ts', 'vitest.config.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
