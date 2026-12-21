import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

import { flamme } from '@flamme-graphql/vite';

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
      project('storefront-app', 'test/**/*.test.ts', 'jsdom'),
      project('storefront-server', 'server/test/**/*.test.ts', 'node'),
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage/storefront',
      include: ['src/**/*.ts', 'server/**/*.ts'],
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
