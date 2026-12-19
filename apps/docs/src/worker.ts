/**
 * Cloudflare Worker entrypoint for the documentation site.
 *
 * Static assets are served directly by Cloudflare's edge asset layer; requests matching `/api/*`
 * (`runWorkerFirst: ['/api/*']`) invoke this Worker to handle live GraphQL queries, mutations,
 * APQ persisted queries, and GraphQL-over-SSE streams.
 */

import { handleGraphqlRequest } from './graphql-handler.js';

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/graphql' || pathname === '/api/graphql/sse') {
      return handleGraphqlRequest(request);
    }
    return new Response('Not found', { status: 404 });
  },
};
