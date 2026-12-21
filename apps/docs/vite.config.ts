import cssforge from '@hebilicious/cssforge-unplugin/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';

import { flamme } from '@flamme-graphql/vite';

import { docsContent } from './scripts/content-plugin.js';

const ROUTER_VIEW_ID = 'virtual:docs-router-view';
const ROUTER_VIEW_CLIENT = '\0docs-router-view:client';
const ROUTER_VIEW_SSR = '\0docs-router-view:ssr';

/**
 * Resolves `RouterView` to `vue-router/experimental/vapor` for the browser bundle and to
 * `vue-router` for the Node SSR prerender bundle, keeping the client 100% pure Vapor without
 * `vaporInteropPlugin`.
 */
function docsRouterView(): Plugin {
  return {
    name: 'docs:router-view',
    resolveId(id, _importer, options) {
      if (id === ROUTER_VIEW_ID) {
        return options?.ssr === true ? ROUTER_VIEW_SSR : ROUTER_VIEW_CLIENT;
      }
      return null;
    },
    load(id) {
      if (id === ROUTER_VIEW_SSR) {
        return "export { RouterView } from 'vue-router';\n";
      }
      if (id === ROUTER_VIEW_CLIENT) {
        return "export { RouterView } from 'vue-router/experimental/vapor';\n";
      }
      return null;
    },
  };
}

/**
 * The documentation app's Vite config.
 *
 * `docsContent()` is the markdown pipeline: it turns this app's own `content/**\/*.md` into the typed
 * content module `src/content.ts` re-exports, and regenerates it when a page changes during
 * `vite dev`.
 *
 * `flamme()` must precede the Vue compiler (its `transform` plugin is `enforce: 'pre'`, spec §10.1).
 * It injects the `$flamme` alias and writes `.flamme/` (artifacts, route table, cache keys) in
 * `buildStart`/`configureServer`, so the app has a generated tree in dev and in build without a
 * separate step. The moon `codegen` task runs the same pass through the CLI.
 */
export default defineConfig({
  plugins: [
    cssforge({ config: './cssforge.config.ts' }),
    docsContent(),
    docsRouterView(),
    flamme(),
    vue(),
  ],
  build: {
    outDir: 'dist',
    sourcemap: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: 'docs-sections',
              name: (id) => /[\\/]\.content[\\/](section-[a-z-]+|error-codes)\.ts$/.exec(id)?.[1],
            },
          ],
        },
      },
    },
    cssCodeSplit: false,
  },
  ssr: {
    external: ['@flamme-graphql/core', '@flamme-graphql/vite'],
  },
});
