/**
 * The atom type surface, checked by `tsc` (the vitest `typecheck.include` glob and
 * `moon run effect:typecheck` both cover `test/**`).
 *
 * These assertions are the contract of the atom entry: what an atom's value is (the natural Effect
 * shape, not a bespoke union), what a mutation's write and value are, and that masking survives the
 * atom API in both directions.
 */
import * as Atom from 'effect/unstable/reactivity/Atom';
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import type * as Cause from 'effect/Cause';
import { expectTypeOf, test } from 'vitest';

import type { FragmentReference } from '@flamme/runtime';

import type { FlammeError } from '../../src/errors.js';
import type { FlammeMutationResult } from '../../src/operations.js';
import type {
  FlammeAtoms,
  FlammeAtomMeta,
  FragmentAtom,
  FragmentAtomKey,
  MutationAtom,
  MutationInput,
  QueryAtom,
  SubscriptionAtom,
} from '../../src/vue/index.js';
import {
  FavouriteBadge,
  FavouriteChanged,
  SetFavourite,
  SpeciesFavourite,
  SpeciesInfo,
  type FavouriteBadgeData,
  type FavouriteChangedData,
  type SetFavouriteData,
  type SpeciesFavouriteData,
  type SpeciesInfoData,
} from './fixture.js';

/* None of these values is ever run: a `.test-d.ts` file is typechecked, never executed. */
declare const atoms: FlammeAtoms;
declare const parentValue: SpeciesInfoData['species'];
declare const parentAtom: Atom.Atom<SpeciesInfoData['species']>;
// an atom of a parent object without the marker
declare const unmaskedAtom: Atom.Atom<{ readonly id: number; readonly favourite: boolean }>;
// a parent object that carries no ` $fragments` entry for this fragment
declare const unmaskedParent: { readonly id: number; readonly favourite: boolean };
// a value whose marker names a different fragment
declare const otherMarker: { readonly ' $fragments': { readonly Other: FragmentReference } };

test('a query atom is an AsyncResult of the document data and its error channel', () => {
  expectTypeOf(atoms.query(SpeciesInfo, { id: 1 })).toEqualTypeOf<QueryAtom<SpeciesInfoData>>();
  expectTypeOf(atoms.query(SpeciesInfo)).toEqualTypeOf<QueryAtom<SpeciesInfoData>>();
  expectTypeOf(atoms.query(SpeciesFavourite, { id: 1 }, { enabled: false })).toEqualTypeOf<
    QueryAtom<SpeciesFavouriteData>
  >();
  // the value is the natural Effect shape: no bespoke `{ loading }` member anywhere
  expectTypeOf<QueryAtom<SpeciesInfoData>>().toEqualTypeOf<
    Atom.Atom<AsyncResult.AsyncResult<SpeciesInfoData, FlammeError>>
  >();
});

test('a mutation atom is an AtomResultFn over MutationInput and the outcome union', () => {
  expectTypeOf(atoms.mutate(SetFavourite)).toEqualTypeOf<
    MutationAtom<SetFavouriteData, { id: number; favourite: boolean }>
  >();
  expectTypeOf<MutationAtom<SetFavouriteData, { id: number; favourite: boolean }>>().toEqualTypeOf<
    Atom.AtomResultFn<
      MutationInput<{ id: number; favourite: boolean }>,
      FlammeMutationResult<SetFavouriteData>,
      FlammeError
    >
  >();
  expectTypeOf<MutationInput<{ id: number }>['variables']>().toEqualTypeOf<{ id: number }>();
  expectTypeOf<MutationInput<{ id: number }>['optimistic']>().toEqualTypeOf<
    Readonly<Record<string, unknown>> | undefined
  >();
});

test('a subscription atom is an AsyncResult of the payload, plus the stream’s empty case', () => {
  expectTypeOf(atoms.subscribe(FavouriteChanged)).toEqualTypeOf<
    SubscriptionAtom<FavouriteChangedData>
  >();
  expectTypeOf<SubscriptionAtom<FavouriteChangedData>>().toEqualTypeOf<
    Atom.Atom<AsyncResult.AsyncResult<FavouriteChangedData, FlammeError | Cause.NoSuchElementError>>
  >();
});

test('a fragment atom takes the generated $key and yields the fragment’s $data', () => {
  expectTypeOf(atoms.fragment(FavouriteBadge, parentAtom)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
  expectTypeOf(atoms.fragment(FavouriteBadge, parentValue)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
  expectTypeOf(atoms.fragment(FavouriteBadge, null)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
  expectTypeOf<FragmentAtom<FavouriteBadgeData>>().toEqualTypeOf<
    Atom.Atom<AsyncResult.AsyncResult<FavouriteBadgeData, FlammeError>>
  >();
});

test('masking is enforced: a value without the marker is not a key', () => {
  // @ts-expect-error a plain object is not a `FavouriteBadge$key`
  void atoms.fragment(FavouriteBadge, unmaskedParent);
  // @ts-expect-error an atom of a plain object is not an atom of a key
  void atoms.fragment(FavouriteBadge, unmaskedAtom);
  // @ts-expect-error the marker names another fragment
  void atoms.fragment(FavouriteBadge, otherMarker);
  expectTypeOf<Parameters<typeof atoms.fragment>[1]>().not.toBeAny();
});

test('masking is enforced: the parent’s own fields are not reachable through the fragment', () => {
  const badge = atoms.fragment(FavouriteBadge, parentAtom);
  const value = atoms.registry.get(badge);
  if (AsyncResult.isSuccess(value)) {
    expectTypeOf(value.value).toEqualTypeOf<FavouriteBadgeData>();
    expectTypeOf(value.value.favourite).toEqualTypeOf<boolean>();
    // @ts-expect-error `name` belongs to the parent document, not to the fragment
    void value.value.name;
    // @ts-expect-error `species` belongs to the parent document, not to the fragment
    void value.value.species;
  }
});

test('an AsyncResult of a key is a key, so a fragment reads a query atom directly', () => {
  const species = atoms.query(SpeciesInfo, { id: 1 });
  const selected = Atom.mapResult(species, (data) => data.species ?? null);

  expectTypeOf(selected).toEqualTypeOf<
    Atom.Atom<AsyncResult.AsyncResult<SpeciesInfoData['species'], FlammeError>>
  >();
  expectTypeOf(atoms.fragment(FavouriteBadge, selected)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
});

test('meta is an atom of the Flamme signals, and refetch takes a query atom', () => {
  const species = atoms.query(SpeciesInfo, { id: 1 });
  expectTypeOf(atoms.meta(species)).toEqualTypeOf<Atom.Atom<FlammeAtomMeta>>();
  expectTypeOf(atoms.meta(atoms.fragment(FavouriteBadge, parentAtom))).toEqualTypeOf<
    Atom.Atom<FlammeAtomMeta>
  >();
  expectTypeOf<Parameters<FlammeAtoms['refetch']>[0]>().toEqualTypeOf<QueryAtom<unknown>>();
});

test('FragmentAtomKey is the key, an AsyncResult of it, an atom of either, or nothing', () => {
  type Key = FragmentAtomKey<typeof FavouriteBadge>;
  expectTypeOf<Extract<Key, null | undefined>>().toEqualTypeOf<null | undefined>();
  expectTypeOf<ArtifactKeyOf<typeof FavouriteBadge>>().toExtend<Key>();
  expectTypeOf<Extract<Key, Atom.Atom<unknown>>>().toExtend<Atom.Atom<unknown>>();
  expectTypeOf(atoms.fragment(FavouriteBadge, null)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
});

type ArtifactKeyOf<A extends Parameters<typeof atoms.fragment>[0]> = Parameters<
  typeof atoms.fragment<A>
>[1] extends infer K
  ? Extract<K, { readonly ' $fragments': unknown }>
  : never;
