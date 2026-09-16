/**
 * The sprite URL of a species, read from the cache through the fragment that selects it.
 *
 * `sprites.front` is not a field of the list document's row type or of the species page's: both
 * spread `...SpriteInfo`, so the URL is only reachable *through* that fragment's reference (spec
 * §9.2's masking). Preloading a sprite therefore means reading the fragment, not reaching around it:
 * this module is the one place that does, so `Sprite` stays masked and the preloader still gets a
 * real URL.
 *
 * The read is a cache read (`Client.readFragment`), so it is synchronous and costs no request: it is
 * called for the rows around the viewport and for a species' two neighbours, never for all 1025.
 */
import { isPending, useFlamme } from '@flamme/vue';
import type { FragmentReference } from '@flamme/runtime';
import { SpriteInfo } from '$flamme';

/**
 * Returns the reader. A fragment reference that is missing, still loading, or whose leaf is a
 * loading frame yields `null`, which callers treat as "nothing to preload".
 */
export function useSpriteUrl(): (
  reference: FragmentReference | null | undefined,
) => string | null {
  const client = useFlamme();
  return (reference) => {
    if (reference === null || reference === undefined) {
      return null;
    }
    try {
      const read = client.readFragment(SpriteInfo, reference);
      const front = read.data?.sprites?.front;
      return typeof front === 'string' && !isPending(front) ? front : null;
    } catch {
      // A read after the client was disposed (an unmount raced the call) is not an error a
      // preloader reports: there is nothing left to preload for.
      return null;
    }
  };
}
