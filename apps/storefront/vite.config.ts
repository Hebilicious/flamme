import vue from '@vitejs/plugin-vue';
import { defineConfig, type Connect, type Plugin } from 'vite';

import { flamme } from '@flamme-graphql/vite';

import { cmsHandler } from './server/cms.js';
import type { GraphqlHandler } from './server/handler.js';
import { shopHandler } from './server/shop.js';

/**
 * Connect's `use()` wants a `(req, res) => void` callback, and type-aware lint
 * (`typescript/no-misused-promises`) rejects passing the async handler directly: this wrapper is that
 * adapter, and it discards the promise because the handler writes its own response and catches its own
 * request errors.
 */
const mount = (handler: GraphqlHandler): Connect.NextHandleFunction => {
  return (request, response) => {
    void handler(request, response);
  };
};

/**
 * The two fixture endpoints, mounted on the dev server **and** the preview server, so `vite dev` and
 * `vite preview` answer the same URLs the app's transports POST to.
 *
 * Vite 8.3.0 types both hooks with the same `middlewares: Connect.Server` (`configureServer` line
 * 2253, `configurePreviewServer` line 2263 in `node_modules/vite/dist/node/index.d.ts`), so one
 * registration function serves both.
 */
function storefrontApi(): Plugin {
  const routes: readonly (readonly [string, Connect.NextHandleFunction])[] = [
    ['/graphql/shop', mount(shopHandler)],
    ['/graphql/cms', mount(cmsHandler)],
  ];
  const register = (middlewares: Connect.Server): void => {
    for (const [path, handler] of routes) {
      middlewares.use(path, handler);
    }
  };
  return {
    name: 'storefront-api',
    configureServer(server) {
      register(server.middlewares);
    },
    configurePreviewServer(server) {
      register(server.middlewares);
    },
  };
}

/**
 * `flamme()` first (its `transform` plugin is `enforce: 'pre'`, so it must precede the Vue compiler),
 * then `@vitejs/plugin-vue`, then the two endpoints. `flamme()` injects the `$flamme` alias and writes
 * `.flamme/` in `configureServer`/`buildStart`.
 */
export default defineConfig({
  plugins: [flamme(), vue(), storefrontApi()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
