/**
 * Cloudflare Worker entrypoint for the documentation site.
 *
 * Serves `/api/graphql` and `/api/graphql/sse`, negotiates `Accept: text/markdown` on documentation
 * routes by serving the corresponding generated `.md` asset, and proxies all other requests to the
 * `ASSETS` binding with real HTTP 404 responses for unknown paths.
 */

import { handleGraphqlRequest } from './graphql-handler.js';
import { appendVary, markdownPathFor, prefersMarkdown } from './markdown-negotiation.js';

/** Minimal subset of Cloudflare's Fetcher binding used for static assets. */
export interface AssetsFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/** Bindings passed to the Worker `fetch` handler. */
export interface WorkerEnv {
  readonly ASSETS?: AssetsFetcher;
}

function notFoundResponse(varyAccept: boolean): Response {
  const headers = new Headers({ 'content-type': 'text/plain; charset=utf-8' });
  if (varyAccept) {
    headers.set('vary', 'Accept');
  }
  return new Response('Not found\n', { status: 404, headers });
}

export default {
  async fetch(request: Request, env: WorkerEnv = {}): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/graphql' || url.pathname === '/api/graphql/sse') {
      return handleGraphqlRequest(request);
    }
    if (env.ASSETS === undefined) {
      return notFoundResponse(false);
    }
    const method = request.method.toUpperCase();
    const markdownPath = markdownPathFor(url.pathname);
    if (
      markdownPath !== null &&
      (method === 'GET' || method === 'HEAD') &&
      prefersMarkdown(request.headers.get('accept'))
    ) {
      const assetUrl = new URL(markdownPath, url.origin);
      const mdResponse = await env.ASSETS.fetch(new Request(assetUrl, { method }));
      if (mdResponse.ok) {
        const headers = new Headers(mdResponse.headers);
        headers.set('content-type', 'text/markdown; charset=utf-8');
        appendVary(headers, 'Accept');
        return new Response(method === 'HEAD' ? null : mdResponse.body, {
          status: 200,
          headers,
        });
      }
      return notFoundResponse(true);
    }
    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status === 404) {
      return notFoundResponse(markdownPath !== null);
    }
    if (markdownPath !== null || url.pathname.endsWith('.md')) {
      const headers = new Headers(assetResponse.headers);
      if (markdownPath !== null) {
        appendVary(headers, 'Accept');
      } else {
        headers.set('content-type', 'text/markdown; charset=utf-8');
      }
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }
    return assetResponse;
  },
};
