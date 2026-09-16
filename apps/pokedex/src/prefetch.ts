/**
 * The hover/preload prefetch this app uses: warming a species' page so the navigation that follows
 * is answered by the cache.
 *
 * This is the **imperative** seam of `@flamme/router` (REQ-3's escape hatch), not the convention: a
 * prefetch happens on a `mouseenter` or an arrow key, outside any navigation, so there is no route
 * loader to carry it. The route's own query is generated (`src/pages/[[id]].vue` -> `Info` ->
 * `/:id`); this module only says "warm species N now".
 *
 * **Both** of the route's participant documents are warmed, and the page's `Info` is warmed as the
 * *document*, not as a fragment:
 *
 * - `Info` is what the navigation's composed loader reads. `prefetchFragment` is not enough on its
 *   own: a fragment read that the cache can already answer (a species whose `SpeciesPreview` came in
 *   with its neighbour's evolution chain) resolves without running the parent, so the fields `Info`
 *   selects and the fragment does not — the flavour text, the moves, the chain — would still be
 *   missing, and the navigation would pay a request for them. Warming the document is what makes
 *   "the cache has the species" mean the *page* is ready;
 * - `SpeciesTypes` is the `[[id]]/(types)` group's own document, and the composed loader reads it
 *   too, so a page whose group document is cold is a cold page.
 *
 * `client.query` runs under the client's default `CacheOrNetwork` policy, so a species the cache can
 * answer completely costs **no request**: warming is idempotent, and walking up and down the dex
 * with the arrow keys asks the network for nothing.
 */
import { prefetch } from '@flamme/router';
import { useFlamme } from '@flamme/vue';
import { Info, SpeciesTypes } from '$flamme';

/**
 * Returns the prefetch this app's components call on hover, on pointer-down, and for the species
 * either side of the one on screen. The client comes from the app (`useFlamme()`), so no call site
 * passes one and no module-scope client is needed (one client per page load, spec §8.11).
 *
 * The returned function resolves once both documents are in the cache, so a caller that needs the
 * data (the species screen preloading a neighbour's sprite) can read it back. The call sites that
 * only want the request started ignore the promise, and a prefetch that fails is not an error any of
 * them renders: the navigation fetches it itself.
 */
export function useSpeciesPrefetch(): (id: number) => Promise<void> {
  const client = useFlamme();
  return async (id: number): Promise<void> => {
    await Promise.all([
      prefetch(client, Info, { id }),
      // the page's second document, so the navigation's other participant is a cache read too
      prefetch(client, SpeciesTypes, { id }),
    ]).catch(() => undefined);
  };
}
