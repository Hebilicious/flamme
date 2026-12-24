/**
 * The list view's types, derived from the generated `SpeciesList` artifact.
 *
 * The artifact's `$result` is a union: the answered shape, and the shape a still-loading document has
 * (`speciesCount` and the type list are leaves, `speciesList` is `@loading(count: 8)` row frames).
 * `LoadedBranchOf` narrows to the answered branch at the type level and `isLoaded` discriminates it
 * at runtime.
 */
import { isLoaded, type LoadedBranchOf } from '@flamme-graphql/vue';

import type { SpeciesList$result } from './pages/dex/+page.gql';

/** One element of the raw `speciesList` array: a loaded row, or a loading frame. */
export type SpeciesListEntry = SpeciesList$result['speciesList'][number];

/** The answered branch of the list document. */
export type LoadedSpeciesList = LoadedBranchOf<SpeciesList$result>;

/** One loaded row. */
export type DexNode = LoadedSpeciesList['speciesList'][number];

/** The type filter's options, as the schema's `Type` enum. */
export type SpeciesType = LoadedSpeciesList['types'][number];

/** The answered document, or `null` while it is still a loading frame. */
export function loadedSpeciesList(
  value: SpeciesList$result | null | undefined,
): LoadedSpeciesList | null {
  if (value === undefined || value === null || !isLoaded(value)) {
    return null;
  }
  return value;
}
