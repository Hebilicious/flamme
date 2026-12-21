import { fileURLToPath } from 'node:url';

import vue from '@vitejs/plugin-vue';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

import { flamme } from '@flamme-graphql/vite';

const ROUTER_VIEW_ID = 'virtual:docs-router-view';
const ROUTER_VIEW_CLIENT = '\0docs-router-view:client';

function docsRouterViewTest(): Plugin {
  return {
    name: 'docs:router-view-test',
    resolveId(id) {
      return id === ROUTER_VIEW_ID ? ROUTER_VIEW_CLIENT : null;
    },
    load(id) {
      return id === ROUTER_VIEW_CLIENT
        ? "export { RouterView } from 'vue-router/experimental/vapor';\n"
        : null;
    },
  };
}

/**
 * The app's vitest entry point, which the moon `test` task runs.
 *
 * `flamme()` is first for the same reason it is first in `vite.config.ts`: the components and the
 * check modules declare documents with `graphql()` tags, and those have to be compiled away before
 * `@vue/compiler-sfc` (and esbuild) see them. The plugin also runs codegen, but `moon.yml` declares
 * `deps: ['~:codegen', '~:content']`, so both generated trees exist before vitest starts and are part
 * of the task's input hash.
 *
 * Unlike the pokedex app's config, this one does not alias `@flamme-graphql/*` to package sources: the
 * documentation app is checked against the same built packages the browser bundle uses, so a check
 * that passes here cannot fail in the browser because of a different module instance.
 */
const fromHere = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: fromHere('.'),
  plugins: [docsRouterViewTest(), flamme(), vue()],
  resolve: {
    alias: [
      { find: '$flamme', replacement: fromHere('.flamme') },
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
  test: {
    name: 'docs-app',
    environment: 'jsdom',
    server: {
      deps: {
        inline: ['vue', 'vue-router', /^@vue\//],
      },
    },
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    maxWorkers: 2,
    testTimeout: 20000,
  },
});
