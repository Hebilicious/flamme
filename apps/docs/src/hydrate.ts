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

import type { SerializedCache } from '@flamme/runtime';

/** The global the prerendered page carries. No underscores: the repository's linter bans them. */
declare global {
  var flammeHydrate: SerializedCache | undefined;
}

/** `true` for the shape `client.serialize()` writes, as far as a page can check it cheaply. */
function isSerializedCache(value: unknown): value is SerializedCache {
  return typeof value === 'object' && value !== null && 'records' in value && 'version' in value;
}

/** The prerendered cache payload, or `undefined` on a page that has none (a dev server render). */
export function readHydratePayload(): SerializedCache | undefined {
  const payload = globalThis.flammeHydrate;
  return isSerializedCache(payload) ? payload : undefined;
}
