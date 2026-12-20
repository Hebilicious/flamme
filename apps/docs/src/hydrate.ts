/**
 * Prerendering, from the app's side.
 *
 * `scripts/prerender.ts` renders every route with the SSR entry and writes one static HTML file per
 * route. That HTML already contains the reader's content, so the first load paints before any
 * JavaScript runs. To make the *second* thing that happens (hydration) cheap and exact, the
 * prerender also serializes the client's cache into the page as `flammeHydrate`, and this module is
 * how the browser entry reads it: `createDocsClient({ hydrate })` puts the same records in the cache
 * synchronously, so the first client render matches the HTML and the router's loaders read the cache
 * instead of resolving a document.
 *
 * The payload is the app's own `client.serialize()` output, not a bespoke shape.
 */

import type { SerializedCache } from '@flamme-graphql/runtime';

/** The globals the prerendered page carries. No underscores: the repository's linter bans them. */
declare global {
  var flammeHydrate: SerializedCache | undefined;
  var flammeHydrateRoute: string | undefined;
}

function normaliseRoutePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/u, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * The prerendered cache payload when it matches the active URL, or `undefined` when absent or
 * belonging to a fallback shell for another route (such as an offline reload or case-variant URL).
 */
export function readHydratePayload(
  currentPathname: string = typeof location === 'undefined' ? '/' : location.pathname,
): SerializedCache | undefined {
  const payload = globalThis.flammeHydrate;
  if (payload === undefined) return undefined;
  const renderedRoute = globalThis.flammeHydrateRoute;
  if (
    renderedRoute !== undefined &&
    normaliseRoutePath(renderedRoute) !== normaliseRoutePath(currentPathname)
  ) {
    return undefined;
  }
  return payload;
}
