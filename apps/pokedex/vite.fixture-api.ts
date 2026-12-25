/**
 * Vite middleware and asset plugin serving the Pokédex fixture GraphQL API at `/graphql` and
 * Three.js's pinned Draco decoder files at `/draco/` in both dev and preview servers.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Connect, Plugin } from 'vite';

import { createGraphqlHandler } from './server/handler.js';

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
    generateBundle(_options, bundle) {
      const precache: string[] = [];
      for (const { fileName, source } of decoders) {
        this.emitFile({ type: 'asset', fileName, source });
        precache.push('/' + fileName);
      }
      for (const fileName of Object.keys(bundle)) {
        if (
          fileName.endsWith('.js') ||
          fileName.endsWith('.css') ||
          fileName.endsWith('.woff2') ||
          fileName.endsWith('.wasm')
        ) {
          precache.push('/' + fileName);
        }
      }
      precache.sort();
      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: JSON.stringify(precache),
      });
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
