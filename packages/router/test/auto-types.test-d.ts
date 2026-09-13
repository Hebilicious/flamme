/**
 * Type-level contract of several documents on one route: a named read is typed from the generated
 * handle registry, an indexed read from the generated per-route tuple, and a handle the app never
 * declared is a compile error (there is no such document to read).
 *
 * The augmentation below is what the generated `$flamme/routes` module writes for such an app.
 */
import { expectTypeOf, test } from 'vitest';

import { usePageQuery, type RouteQueryHandle } from '../src/auto.js';
import type { HelloData } from './fixture.js';

interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

declare module '../src/auto.js' {
  interface FlammeGeneratedRoutes {
    readonly species: SpeciesData;
  }
  interface FlammeGeneratedPageDocuments {
    readonly hello: HelloData;
  }
  interface FlammeGeneratedRouteDocuments {
    readonly species: readonly [SpeciesData, HelloData];
  }
}

test('a named read is typed from the handle registry', () => {
  const named = usePageQuery({ document: 'hello' });

  expectTypeOf(named).toEqualTypeOf<RouteQueryHandle<HelloData>>();
  expectTypeOf(named.data.value).toEqualTypeOf<HelloData | null>();

  // a handle the app never declared is a compile error: there is no such document to read
  // @ts-expect-error -- no `+page.moves.gql` exists
  const missing = usePageQuery({ document: 'moves' });
  void missing;
});

test('an indexed read is typed from the per-route tuple', () => {
  const indexed = usePageQuery({ document: 1 });

  expectTypeOf(indexed.data.value).toEqualTypeOf<SpeciesData | HelloData | null>();
});

test('a handle the app never declared is a compile error', () => {
  // `expectTypeOf` on the call's return type is the assertion: the `@ts-expect-error` below is the
  // negative case, and the positive one keeps the type test from being an empty body.
  expectTypeOf(usePageQuery).toBeFunction();
  // @ts-expect-error -- no `+page.moves.gql` exists, so there is no such document to read
  usePageQuery({ document: 'moves' });
});

test('the primary read keeps the no-argument overload', () => {
  const primary = usePageQuery({ fetchOnMount: false });

  expectTypeOf(primary.data.value).toEqualTypeOf<SpeciesData | null>();
});
