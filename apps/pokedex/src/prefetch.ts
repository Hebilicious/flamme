/**
 * The hover/preload prefetch this app uses: warming the **route** a species link points at, so the
 * navigation that follows is answered by the cache.
 *
 * The route is the unit, not the document. A species page's documents compile into one composed
 * operation (`src/pages/[[id]]/+page.gql` is the `Info` query, `src/pages/[[id]]/(types)/+page.gql`
 * is the group's `SpeciesTypes`), and the navigation reads that composition. `prefetchRoute` runs
 * exactly that read: the record's own composed artifact with the variables its own resolver
 * produces for the location. The navigation's loader finds either a complete cache answer or,
 * when the warm is still in flight, an identical request to join (one shared request, and the
 * loader settles on its first payload like any other read).
 *
 * Warming a participant document instead (`prefetch`/`prefetchFragment`) would leave the composed
 * read incomplete and cost the navigation a request of its own, which is what this module existed to
 * work around before `prefetchRoute` existed.
 *
 * The client comes from the app (`useFlamme()`) and the router from vue-router (`useRouter()`), so no
 * call site passes either and no module-scope client is needed (one client per page load, spec §8.11).
 */
import { prefetchRoute } from '@flamme/router';
import { useFlamme } from '@flamme/vue';
import { useRouter } from 'vue-router';

import { speciesPath } from './species-path.js';

/**
 * Returns the prefetch this app's components call on hover, on pointer-down, and for the species
 * either side of the one on screen.
 *
 * The returned function resolves once the route's composed document has been read (its deferred
 * patches included), so a caller that needs the data (the species screen preloading a neighbour's
 * sprite) can read it back. The call sites that only want the request started ignore the promise,
 * and a prefetch that fails is not an error any of them renders: the navigation fetches it itself.
 */
export function useSpeciesPrefetch(): (id: number) => Promise<void> {
  const client = useFlamme();
  const router = useRouter();
  return async (id: number): Promise<void> => {
    try {
      await prefetchRoute(client, router, speciesPath(id));
    } catch {
      // a failed warm is not a failure the reader sees: the navigation reads (or fetches) it again
    }
  };
}
