/**
 * Type-level contract of the page read: `usePageQuery()` is typed from the generated page registry,
 * takes only `useRouteQuery`'s switches, and the retired `{ document }` option is a compile error.
 *
 * The augmentation below is what the generated `$flamme/routes` module writes for an app.
 */
import { expectTypeOf, test } from 'vitest';

import { usePageQuery, type RouteQueryHandle } from '../src/auto.js';

interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

declare module '../src/auto.js' {
  interface FlammeGeneratedRoutes {
    readonly species: SpeciesData;
    readonly 'species/(types)': SpeciesData;
  }
}

test('the no-argument read is typed from the generated page registry', () => {
  const primary = usePageQuery();
  const switches = usePageQuery({ fetchOnMount: false });

  expectTypeOf(primary).toEqualTypeOf<RouteQueryHandle<SpeciesData>>();
  expectTypeOf(primary.data.value).toEqualTypeOf<SpeciesData | null>();
  expectTypeOf(switches).toEqualTypeOf<RouteQueryHandle<SpeciesData>>();
});

test('the retired document option is a compile error', () => {
  expectTypeOf(usePageQuery).toBeFunction();
  // @ts-expect-error -- a second document is a route group now, read with `usePageQuery()` there
  usePageQuery({ document: 'types' });
  // @ts-expect-error -- the indexed spelling is gone with it
  usePageQuery({ document: 0 });
});

test('every record reads through the same no-argument call', () => {
  // the group's component calls the same function; the generated registry carries an entry per
  // record, and the runtime resolves the caller's own
  const group = usePageQuery();

  expectTypeOf(group.data.value).toEqualTypeOf<SpeciesData | null>();
});
