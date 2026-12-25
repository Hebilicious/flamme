import { computed, type ComputedRef } from 'vue';

import { isLoaded, useQuery } from '@flamme-graphql/vue';
import Info from '../../src/pages/[[id]]/+page.gql';

import type { InfoSpecies } from '../../src/species-types.js';

/** The loaded `Info.species` of a harness's query, or `null` while it is a loading frame. */
export function useSpecies(getId: () => number): ComputedRef<InfoSpecies | null> {
  const { data } = useQuery(Info, () => ({ id: getId() }));
  return computed<InfoSpecies | null>(() => {
    const value = data.value?.species ?? null;
    return value !== null && isLoaded(value) ? value : null;
  });
}
