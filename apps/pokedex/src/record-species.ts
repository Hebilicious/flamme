/**
 * The species behind a move or an ability, ready before the reader picks one.
 *
 * The indexes leave them out. Each cached record loads them through its own key instead, and
 * everything asked for in one tick travels in one request, so warming a screen of rows costs one
 * round trip and a picked record reads the cache.
 */
import { onBeforeUnmount } from 'vue';
import type { Artifact } from '@flamme-graphql/runtime';
import { createFragmentRef, useFlamme } from '@flamme-graphql/vue';

import AbilityHolders from './components/AbilityHolders.gql';
import MoveLearners from './components/MoveLearners.gql';
import { canWarmSpecies } from './prefetch.js';

/** How long the list has to rest before its rows are warmed. */
const REST_MS = 120;

export type RecordKind = 'move' | 'ability';

export function useRecordSpecies(kind: RecordKind) {
  const client = useFlamme();
  const artifact: Artifact<'fragment'> = kind === 'move' ? MoveLearners : AbilityHolders;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Loads the species these records lack, in one request. */
  async function load(slugs: readonly string[]): Promise<void> {
    await Promise.all(
      slugs
        .map((slug) => createFragmentRef(artifact, slug))
        .filter((record) => client.readFragment(artifact, record).partial)
        .map((record) => client.fetchMissingFields(artifact, record)),
    );
  }

  /** Warms the rows on screen once the list rests; the last call wins. */
  function warm(slugs: readonly string[]): void {
    clearTimeout(timer);
    if (!canWarmSpecies()) return;
    timer = setTimeout(() => {
      void load(slugs).catch(() => undefined);
    }, REST_MS);
  }

  onBeforeUnmount(() => clearTimeout(timer));
  return { warm };
}
