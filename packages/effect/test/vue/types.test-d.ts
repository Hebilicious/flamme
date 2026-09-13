/**
 * The client type surface, checked by `tsc` (the vitest `typecheck.include` glob and
 * `moon run effect:typecheck` both cover `test/**`).
 *
 * These assertions are the contract of the atom entry: what an atom's value is, what a selector
 * returns, what a mutation is written with, and that a generated artifact's data type reaches the
 * atom without a type argument at the call site.
 */
import type * as Atom from 'effect/unstable/reactivity/Atom';
import type * as AsyncResult from 'effect/unstable/reactivity/AsyncResult';
import type { QueryResult } from '@flamme/runtime';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { expectTypeOf, test } from 'vitest';

import type { FlammeError } from '../../src/errors.js';
import {
  queryData,
  queryErrors,
  queryFetching,
  queryPartial,
  queryResult,
  querySelect,
} from '../../src/vue/index.js';
import type {
  FlammeAtoms,
  FragmentAtom,
  MutationAtom,
  PageQuerySource,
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
declare const parent: Atom.Atom<unknown>;
declare const route: RouteLocationNormalizedLoaded;
declare const loader: PageQuerySource<SpeciesInfoData>;

test('a query atom is the artifact’s data, writable with void (one refetch)', () => {
  expectTypeOf(atoms.query(SpeciesInfo, { id: 1 })).toEqualTypeOf<QueryAtom<SpeciesInfoData>>();
  expectTypeOf(atoms.query(SpeciesInfo, { id: 1 })).toEqualTypeOf<
    Atom.Writable<AsyncResult.AsyncResult<QueryResult<SpeciesInfoData>, FlammeError>, void>
  >();
  expectTypeOf(atoms.query(SpeciesFavourite, { id: 1 })).toEqualTypeOf<
    QueryAtom<SpeciesFavouriteData>
  >();
});

test('the selectors read the data, the errors, the fetching flag and the partial flag', () => {
  expectTypeOf(queryData(atoms.query(SpeciesInfo, { id: 1 }))).toEqualTypeOf<
    Atom.Atom<SpeciesInfoData | null>
  >();
  expectTypeOf(queryFetching(atoms.query(SpeciesInfo, { id: 1 }))).toEqualTypeOf<
    Atom.Atom<boolean>
  >();
  expectTypeOf(queryPartial(atoms.query(SpeciesInfo, { id: 1 }))).toEqualTypeOf<
    Atom.Atom<boolean>
  >();
  expectTypeOf(queryResult(atoms.query(SpeciesInfo, { id: 1 }))).toEqualTypeOf<
    Atom.Atom<QueryResult<SpeciesInfoData> | null>
  >();
  expectTypeOf(queryErrors(atoms.query(SpeciesInfo, { id: 1 }))).not.toBeAny();
  // the selection keeps the derived atom's own value type, which is how a fragment gets its parent
  expectTypeOf(
    querySelect(atoms.query(SpeciesInfo, { id: 1 }), (data) => data?.species ?? null),
  ).toEqualTypeOf<Atom.Atom<SpeciesInfoData['species']>>();
});

test('a mutation atom is written with its variables and its optimistic payload', () => {
  expectTypeOf(atoms.mutate(SetFavourite)).toEqualTypeOf<
    MutationAtom<SetFavouriteData, { id: number; favourite: boolean }>
  >();
  expectTypeOf(atoms.mutate(SetFavourite)).toMatchTypeOf<
    Atom.Writable<
      AsyncResult.AsyncResult<QueryResult<SetFavouriteData>, FlammeError>,
      | { readonly variables: { id: number; favourite: boolean } }
      | {
          readonly variables: { id: number; favourite: boolean };
          readonly optimistic: Readonly<Record<string, unknown>>;
        }
    >
  >();
});

test('a subscription atom carries the subscription’s data', () => {
  expectTypeOf(atoms.subscribe(FavouriteChanged)).toEqualTypeOf<
    SubscriptionAtom<FavouriteChangedData>
  >();
});

test('a fragment atom carries the fragment’s data', () => {
  expectTypeOf(atoms.fragment(FavouriteBadge, parent)).toEqualTypeOf<
    FragmentAtom<FavouriteBadgeData>
  >();
});

test('a page atom carries the loader’s data, whoever supplies the loader', () => {
  expectTypeOf(atoms.page(loader, route)).toEqualTypeOf<QueryAtom<SpeciesInfoData>>();
  expectTypeOf(queryData(atoms.page(loader, route))).toEqualTypeOf<
    Atom.Atom<SpeciesInfoData | null>
  >();
});
