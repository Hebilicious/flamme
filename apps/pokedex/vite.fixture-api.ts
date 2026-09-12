import type { Connect, Plugin } from 'vite';

import { graphqlHandler } from './server/handler.js';

/**
 * The fixture API (`apps/pokedex/server/`) mounted at `/graphql`, for the dev
 * server *and* the preview server, so `vite dev` and `vite preview` answer the
 * same endpoint the app's documents run against.
 *
 * Vite 8.3.0 types both hooks with the same `middlewares: Connect.Server`
 * (`node_modules/vite/dist/node/index.d.ts`: `configureServer` line 2253,
 * `configurePreviewServer` line 2263), so one middleware serves both.
 *
 * The fixture exports `graphqlHandler(req, res): Promise<void>`; connect's
 * `use()` wants a `(req, res) => void` callback, and type-aware lint
 * (`typescript/no-misused-promises`) rejects passing the async function
 * directly. The wrapper below is that adapter: it hands the raw Node
 * `req`/`res` straight to the fixture and discards the promise, because the
 * fixture writes its own response and catches its own request errors.
 *
 * This lives outside `vite.config.ts` because the app ships two configs (the
 * `@vitejs/plugin-vue` one and the Vize one, `vite.config.vize.ts`) and both
 * must serve the identical endpoint.
 */
const mount: Connect.NextHandleFunction = (request, response) => {
  void graphqlHandler(request, response);
};

/** The plugin both Vite configs list, after the Vue compiler plugin. */
export function pokedexApi(): Plugin {
  return {
    name: 'pokedex-api',
    configureServer(server) {
      server.middlewares.use('/graphql', mount);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/graphql', mount);
    },
  };
}
