/**
 * The list view's types, derived from the generated `SpeciesList` artifact.
 *
 * The artifact's `$result` is a union: the answered shape, and the shape a still-loading document has
 * (`speciesCount` and the type list are leaves, `speciesList` is `@loading(count: 8)` row frames).
 * Every leaf of the loading branch is a frame object, so `typeof speciesCount === 'number'` is the
 * discriminator both at the type level (`Extract`) and at runtime ({@link loadedSpeciesList}) — and
 * `Extract` is what makes the row type below a real row rather than a union with a frame.
 *
 * The row selects `id`, `name`, `types` and `generation` itself **and** spreads `...DexRow`, which is
 * what lets the page filter on those fields while the row component renders from its own masked
 * fragment.
 */
import { isPending } from '@flamme-graphql/vue';

import type { SpeciesList$result } from './pages/dex/+page.gql';

/** One element of the raw `speciesList` array: a loaded row, or a loading frame. */
export type SpeciesListEntry = SpeciesList$result['speciesList'][number];

/** The answered branch of the list document. */
export type LoadedSpeciesList = Extract<SpeciesList$result, { readonly speciesCount: number }>;

/** One loaded row. */
export type DexNode = LoadedSpeciesList['speciesList'][number];

/** The type filter's options, as the schema's `Type` enum. */
export type SpeciesType = LoadedSpeciesList['types'][number];

/**
 * True when the document has answered.
 *
 * A pending `speciesCount` is the `Pending` sentinel, and `isPending` walks the whole document, so
 * this is false for every leaf of a loading frame and true once the document is real.
 */
export function isLoadedSpeciesList(value: SpeciesList$result): value is LoadedSpeciesList {
  return typeof value.speciesCount === 'number' && !isPending(value);
}

/** The answered document, or `null` while it is still a loading frame. */
export function loadedSpeciesList(
  value: SpeciesList$result | null | undefined,
): LoadedSpeciesList | null {
  if (value === undefined || value === null || !isLoadedSpeciesList(value)) {
    return null;
  }
  return value;
}
