/**
 * The species behind a move or an ability, ready before the reader picks one.
 *
 * The indexes leave them out. Each cached record loads them through its own key instead, and
 * everything asked for in one tick travels in one request, so warming a screen of rows costs one
 * round trip and a picked record reads the cache.
 */
import { onBeforeUnmount } from 'vue';
import { fragmentKey, type Artifact } from '@flamme-graphql/runtime';
import { useFlamme } from '@flamme-graphql/vue';

import AbilityHolders, { type AbilityHolders$key } from './components/AbilityHolders.gql';
import MoveLearners, { type MoveLearners$key } from './components/MoveLearners.gql';
import { canWarmSpecies } from './prefetch.js';

/** How long the list has to rest before its rows are warmed. */
const REST_MS = 120;

export type RecordKind = 'move' | 'ability';

const reference = (type: string, slug: string) => ({ parent: `${type}:${slug}`, variables: {} });

/** The key of a cached move's learners. */
export function learnersOf(slug: string): MoveLearners$key {
  return { [fragmentKey]: { MoveLearners: reference('Move', slug) } };
}

/** The key of a cached ability's holders. */
export function holdersOf(slug: string): AbilityHolders$key {
  return { [fragmentKey]: { AbilityHolders: reference('Ability', slug) } };
}

export function useRecordSpecies(kind: RecordKind) {
  const client = useFlamme();
  const artifact: Artifact<'fragment'> = kind === 'move' ? MoveLearners : AbilityHolders;
  const type = kind === 'move' ? 'Move' : 'Ability';
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Loads the species these records lack, in one request. */
  async function load(slugs: readonly string[]): Promise<void> {
    await Promise.all(
      slugs
        .map((slug) => reference(type, slug))
        .filter((record) => client.readFragment(artifact, record).partial)
        .map((record) => client.fetchMissingFields(artifact, record)),
    );
  }

  /** Asks again for one record, even for what the server refused before. */
  async function retry(slug: string): Promise<void> {
    const companion = artifact.refetchArtifact;
    if (companion !== undefined) await client.refetchFragment(companion, reference(type, slug));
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
  return { retry, warm };
}
