/**
 * Type-level contract of the page read: `usePageQuery()` is typed from the generated page registry,
 * takes only `useRouteQuery`'s switches, the retired `{ document }` option is a compile error, and
 * the type argument names one of the app's own records rather than any invented type.
 *
 * The augmentation below is what the generated `$flamme/routes` module writes for an app whose index
 * page and page inside a route group declare two different documents, which is the case the registry
 * exists for.
 */
import { expectTypeOf, test } from 'vitest';

import { usePageQuery, type RouteQueryHandle } from '../src/auto.js';

interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

interface TypesData {
  readonly species: { readonly id: number; readonly types: readonly string[] } | null;
}

declare module '../src/auto.js' {
  interface FlammeGeneratedRoutes {
    readonly species: SpeciesData;
    readonly 'species.(types).panel': TypesData;
  }
}

test('the no-argument read is typed from the generated page registry', () => {
  const primary = usePageQuery();
  const switches = usePageQuery({ fetchOnMount: false });

  expectTypeOf(primary).toEqualTypeOf<RouteQueryHandle<SpeciesData | TypesData>>();
  expectTypeOf(primary.data.value).toEqualTypeOf<SpeciesData | TypesData | null>();
  expectTypeOf(switches).toEqualTypeOf<RouteQueryHandle<SpeciesData | TypesData>>();
});

test('the retired document option is a compile error', () => {
  expectTypeOf(usePageQuery({ fetchOnMount: false })).toEqualTypeOf<
    RouteQueryHandle<SpeciesData | TypesData>
  >();
  // @ts-expect-error -- a record reads its own document; a fragment or `useQuery` replaces this
  usePageQuery({ document: 'types' });
  // @ts-expect-error -- the indexed spelling is gone with it
  usePageQuery({ document: 0 });
});

test('an invented data type is a compile error', () => {
  expectTypeOf(usePageQuery<TypesData>().data.value).toEqualTypeOf<TypesData | null>();

  // @ts-expect-error -- `number` is not in FlammeGeneratedRoutes
  usePageQuery<number>();
});

test('every record reads through the same no-argument call', () => {
  const group = usePageQuery();

  expectTypeOf(group.data.value).toEqualTypeOf<SpeciesData | TypesData | null>();
});
