import { prefetchRoute } from '@flamme-graphql/router';
import { useFlamme } from '@flamme-graphql/vue';
import { useRouter } from 'vue-router';
import Info from './pages/[[id]]/+page.gql';

import { speciesPath, specimenView } from './species-path.js';
import { preloadSprite } from './sprite-preload.js';
import { spriteRecordId, useSpriteUrl } from './components/Sprite/sprite-url.js';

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
    } catch {}
  };
}

/**
 * Warms the route, local sprites and artwork from the same cached Info result.
 * The active viewer also requests its shiny artwork and matching sprite variant.
 */
export function useSpeciesWarm(): (id: number) => Promise<void> {
  const prefetch = useSpeciesPrefetch();
  const router = useRouter();
  const spriteUrl = useSpriteUrl();
  const client = useFlamme();
  return async (id: number): Promise<void> => {
    await prefetch(id);
    preloadSprite(spriteUrl({ parent: spriteRecordId(id), variables: {} }));
    try {
      const species = client.readQuery(Info, { id }).data?.species;
      for (const form of species?.evolution_chain ?? []) {
        if (typeof form.id === 'number') {
          preloadSprite(spriteUrl({ parent: spriteRecordId(form.id), variables: {} }));
        }
      }
      if (!canWarmSpecies()) return;
      const { shiny, view, facing } = specimenView(router.currentRoute.value.query);
      const media = species?.media;
      if (typeof media?.artwork === 'string') preloadSprite(media.artwork);
      if (shiny && typeof media?.artworkShiny === 'string') preloadSprite(media.artworkShiny);
      if (view === 'sprite' && species?.sprites) {
        const { back, backShiny, frontShiny } = species.sprites;
        const sprite = facing === 'back' ? (shiny ? backShiny : back) : shiny ? frontShiny : null;
        if (typeof sprite === 'string') preloadSprite(sprite);
      }
    } catch {}
  };
}

export function canWarmSpecies(): boolean {
  const connection = 'connection' in navigator ? navigator.connection : null;
  return (
    navigator.onLine &&
    !(
      connection &&
      typeof connection === 'object' &&
      'saveData' in connection &&
      connection.saveData
    )
  );
}
