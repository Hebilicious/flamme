/**
 * Types derived from the generated `Info` artifact, named once so the page and its panels agree.
 *
 * `Info$result['species']` is the union `loaded | loadingFrame | null`; `LoadedBranchOf` removes the
 * frame and `NonNullable` removes `null`, which is exactly the shape a panel can read
 * (`spec/spec.md` §8.3, §8.9).
 */
import type { Info$result } from './pages/[[id]]/+page.gql';

/** Strips `@loading` frame branches from a document result union. */
type LoadedBranchOf<T> = Exclude<T, { readonly ' $loadingFrame': true }>;

/** The loaded form of `Info.species`. */
export type InfoSpecies = NonNullable<LoadedBranchOf<Info$result['species']>>;

/**
 * One loaded evolution-chain entry, as `...SpeciesPreview` sees it.
 *
 * The chain is a plain field of the species screen's one read (`src/pages/[[id]]/+page.gql`), so it
 * is there whenever the species is; `NonNullable` is what names one entry of it, since the generated
 * type allows the field to be absent for a document that does not select it.
 */
export type EvolutionForm = NonNullable<InfoSpecies['evolution_chain']>[number];

/**
 * One loaded move node, carrying its generation filter key and the `MoveDisplay` fragment reference
 * (`SpeciesMove` is keyed in `flamme.config.ts`).
 */
export type MoveEntry = NonNullable<InfoSpecies['moves']['edges'][number]['node']>;

/** The evolution chain keeps this many slots; the rest render as placeholders (behaviour 3). */
export const EVOLUTION_SLOTS = 3;
