import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Connect, Plugin } from 'vite';

import { createGraphqlHandler } from './server/handler.js';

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
/**
 * The fixture bound to the dev/preview server, with one deliberate slow-down: `@defer` patches are
 * written 600 ms after the initial payload, so the deferred evolution chain is visible as a
 * skeleton in a browser rather than arriving within the same frame (`server/handler.ts`,
 * `deferDelayMs`). The client emits the initial payload as soon as its own bytes are complete
 * (`parseMultipart`), so the skeleton is on screen for the whole window without the fixture writing
 * anything a real server would not.
 *
 * `POKEDEX_DEFER_DELAY_MS` overrides the 600 ms delay, so a browser check can hold the patch long
 * enough to screenshot the pending state on purpose.
 */
const deferDelayMs = Number(process.env['POKEDEX_DEFER_DELAY_MS'] ?? 600);
const handler = createGraphqlHandler({ deferDelayMs });

const mount: Connect.NextHandleFunction = (request, response) => {
  void handler(request, response);
};

const resolve = createRequire(import.meta.url).resolve;
const decoders = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'].map(
  (name) => ({
    fileName: 'draco/' + name,
    source: readFileSync(resolve('three/addons/libs/draco/gltf/' + name)),
  }),
);

/** The plugin both Vite configs list, after the Vue compiler plugin. */
export function pokedexApi(): Plugin {
  return {
    name: 'pokedex-api',
    generateBundle() {
      for (const { fileName, source } of decoders)
        this.emitFile({ type: 'asset', fileName, source });
    },
    configureServer(server) {
      for (const { fileName, source } of decoders) {
        server.middlewares.use('/' + fileName, (_request, response) => {
          response.setHeader(
            'Content-Type',
            fileName.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
          );
          response.end(source);
        });
      }
      server.middlewares.use('/graphql', mount);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/graphql', mount);
    },
  };
}
