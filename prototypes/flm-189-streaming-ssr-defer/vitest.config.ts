/**
 * Throwaway Vitest runner for the FLM-189 streaming SSR `@defer` prototype.
 *
 * Run with:
 *   pnpm exec vitest run --config prototypes/flm-189-streaming-ssr-defer/vitest.config.ts
 */
import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url));

const workspaceAliases = [
  { find: '@flamme-graphql/local/vue', replacement: fromRoot('packages/local/src/vue.ts') },
  { find: '@flamme-graphql/local', replacement: fromRoot('packages/local/src/index.ts') },
  { find: '@flamme-graphql/runtime', replacement: fromRoot('packages/runtime/src/index.ts') },
  { find: '@flamme-graphql/vue', replacement: fromRoot('packages/vue/src/index.ts') },
  { find: '@flamme-graphql/router', replacement: fromRoot('packages/router/src/index.ts') },
  { find: '@flamme-graphql/nuxt', replacement: fromRoot('packages/nuxt/src/index.ts') },
];

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: workspaceAliases,
  },
  test: {
    passWithNoTests: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'flm-189-node',
          environment: 'node',
          include: ['prototypes/flm-189-streaming-ssr-defer/streaming-ssr.test.ts'],
        },
      },
      {
        extends: true,
        define: {
          __VUE_OPTIONS_API__: true,
          __VUE_PROD_DEVTOOLS__: false,
          __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
        },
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
            ...workspaceAliases,
          ],
        },
        test: {
          name: 'flm-189-vapor',
          environment: 'jsdom',
          server: {
            deps: {
              inline: ['vue', /^@vue\//],
            },
          },
          include: ['prototypes/flm-189-streaming-ssr-defer/vapor-hydration.vapor.test.ts'],
        },
      },
    ],
  },
});
