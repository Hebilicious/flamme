/**
 * Cloudflare Worker entrypoint for the Pokédex example app.
 *
 * Serves `/graphql` (including `@defer` multipart streaming and idempotent offline-outbox mutation
 * receipts) and delegates all other requests to the static `ASSETS` binding configured for SPA
 * routing.
 */
import schemaSdl from '../server/schema.graphql?raw';
import { createFetchGraphqlHandler } from '../server/worker-handler.js';

/** Minimal subset of Cloudflare's Fetcher binding used for static assets. */
export interface AssetsFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/** Bindings passed to the Worker `fetch` handler. */
export interface WorkerEnv {
  readonly ASSETS?: AssetsFetcher;
}

const handleGraphqlRequest = createFetchGraphqlHandler({
  typeDefs: schemaSdl,
  deferDelayMs: 300,
});

export default {
  async fetch(request: Request, env: WorkerEnv = {}): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/graphql') {
      return handleGraphqlRequest(request);
    }
    if (env.ASSETS === undefined) {
      return new Response('Not found\n', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
