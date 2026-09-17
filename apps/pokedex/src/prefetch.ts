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
import { SpriteInfo } from '$flamme';

import { speciesPath } from './species-path.js';
import { preloadSprite } from './sprite-preload.js';
import { useSpriteUrl } from './sprite-url.js';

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

/**
 * Returns the warm the species screen's own navigation uses: a species' **page and its sprite**.
 *
 * The sprite is the half that matters for the screen the reader lands on. A neighbour's documents
 * being warm is not enough: the destination hero paints its own `<img>`, and an `<img>` whose bytes
 * are not in the cache yet is an empty plate in the frames the reader is looking at — precisely the
 * frames a view transition is animating. So the page is read first (the URL of the sprite is what
 * that read answers with: `sprites.front` is a field, not a pattern the app may guess) and the bitmap
 * is then fetched and `decode()`d through the app's preloader (`src/sprite-preload.ts`), which keeps
 * it in the concurrency budget and in the decoded LRU. By the time the reader presses the slab, the
 * chain entry or the arrow key, the bitmap is decoded rather than on its way.
 *
 * The warm is idempotent per species: the route read is deduplicated by the client and the sprite by
 * the registry, so mount, hover, focus and pointer-down can all ask for the same species.
 */
export function useSpeciesWarm(): (id: number) => Promise<void> {
  const prefetch = useSpeciesPrefetch();
  const spriteUrl = useSpriteUrl();
  return async (id: number): Promise<void> => {
    await prefetch(id);
    preloadSprite(spriteUrl({ parent: `${SpriteInfo.rootType}:${String(id)}`, variables: {} }));
  };
}
