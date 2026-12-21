/**
 * Item 3, type level: the frame branch of a document-level `@loading` types a list
 * field without `@loading(count:)` as a single `LoadingType` (`Pending`), because that
 * is the value the runtime builds (`kind: 'value'` → `PendingValue`, §7.1/§7.2), and
 * types an `@loading(count: n)` list as an array of frames.
 *
 * The types below mirror the emitter's output for the PoC `Info` document; the
 * compiler-side test that the emitter really writes these lines is
 * `loading-frame.test.ts` (`frameBranch`), and the golden tree pins them byte for byte.
 */
import { expectTypeOf, test } from 'vitest';

import {
  isLoaded,
  isPending,
  type LoadedBranchOf,
  type LoadingType,
} from '@flamme-graphql/runtime';

/** The loaded branch: a real list of resolved elements. */
type LoadedSpecies = {
  readonly id: number;
  readonly evolution_chain: ReadonlyArray<{ readonly id: number }>;
  readonly moves: {
    readonly edges: ReadonlyArray<{ readonly node: { readonly learned_at: number } | null }>;
  };
};

/** The frame branch: `evolution_chain` has no count, `moves.edges` has `@loading(count: 2)`. */
type FrameSpecies = {
  readonly id: LoadingType;
  readonly evolution_chain: LoadingType;
  readonly moves: {
    readonly edges: ReadonlyArray<{
      readonly node: { readonly ' $loadingFrame': true } | null;
      readonly ' $loadingFrame': true;
    }>;
    readonly ' $loadingFrame': true;
  };
  readonly ' $loadingFrame': true;
};

type Frames$result =
  | { readonly species: LoadedSpecies | null }
  | { readonly species: FrameSpecies };

test('a list without @loading(count:) is one Pending, not an array of frames', () => {
  expectTypeOf<FrameSpecies['evolution_chain']>().toEqualTypeOf<LoadingType>();
  expectTypeOf<FrameSpecies['evolution_chain']>().not.toEqualTypeOf<ReadonlyArray<LoadingType>>();
  // @ts-expect-error an array of frames is what the runtime does NOT return for a bare list
  const wrong: FrameSpecies['evolution_chain'] = [] as ReadonlyArray<LoadingType>;
  expectTypeOf(wrong).toEqualTypeOf<FrameSpecies['evolution_chain']>();
});

test('an @loading(count: n) list stays an array of frames', () => {
  expectTypeOf<FrameSpecies['moves']['edges']>().toEqualTypeOf<
    ReadonlyArray<{
      readonly node: { readonly ' $loadingFrame': true } | null;
      readonly ' $loadingFrame': true;
    }>
  >();
  expectTypeOf<FrameSpecies['moves']['edges'][number]>().toHaveProperty(' $loadingFrame');
});

/** A frame's bare list is a Pending; a loaded species' list is its elements. */
const frameList = (species: FrameSpecies): LoadingType => species.evolution_chain;
const loadedList = (species: LoadedSpecies): ReadonlyArray<{ readonly id: number }> =>
  species.evolution_chain;

test('the loaded branch keeps the array shape and narrows through the frame discriminant', () => {
  expectTypeOf<LoadedBranchOf<FrameSpecies | LoadedSpecies>>().toEqualTypeOf<LoadedSpecies>();
  expectTypeOf<
    Extract<Frames$result, { readonly species: { readonly ' $loadingFrame': true } }>
  >().toEqualTypeOf<{ readonly species: FrameSpecies }>();
  expectTypeOf<
    Exclude<Frames$result, { readonly species: { readonly ' $loadingFrame': true } }>
  >().toEqualTypeOf<{ readonly species: LoadedSpecies | null }>();
  expectTypeOf<LoadedSpecies['evolution_chain']>().toEqualTypeOf<
    ReadonlyArray<{ readonly id: number }>
  >();
  expectTypeOf(frameList).returns.toEqualTypeOf<LoadingType>();
  expectTypeOf(loadedList).returns.toEqualTypeOf<ReadonlyArray<{ readonly id: number }>>();
  expectTypeOf(isPending).toBeFunction();
  expectTypeOf(isLoaded).toBeFunction();
});
