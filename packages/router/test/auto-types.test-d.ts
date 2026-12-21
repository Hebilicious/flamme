/**
 * Type-level contract of the page read: `usePageQuery(Doc)` requires a compiled query artifact,
 * infers the exact result type of `Doc`, accepts only `useRouteQuery`'s switches, and rejects the
 * retired `{ document }` option and zero-argument calls.
 */
import type { Artifact } from '@flamme-graphql/runtime';
import { expectTypeOf, test } from 'vitest';

import { usePageQuery, type RouteQueryHandle } from '../src/auto.js';

interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

interface TypesData {
  readonly species: { readonly id: number; readonly types: readonly string[] } | null;
}

declare const SpeciesDoc: Artifact<'query', SpeciesData, { readonly id: number }>;
declare const TypesDoc: Artifact<'query', TypesData, { readonly id: number }>;
declare const FragmentDoc: Artifact<'fragment', SpeciesData, Record<string, never>>;

test('usePageQuery(Doc) infers the exact artifact result type', () => {
  const primary = usePageQuery(SpeciesDoc);
  const switches = usePageQuery(SpeciesDoc, { fetchOnMount: false });
  const group = usePageQuery(TypesDoc);

  expectTypeOf(primary).toEqualTypeOf<RouteQueryHandle<SpeciesData>>();
  expectTypeOf(primary.data.value).toEqualTypeOf<SpeciesData | null>();
  expectTypeOf(switches).toEqualTypeOf<RouteQueryHandle<SpeciesData>>();
  expectTypeOf(group.data.value).toEqualTypeOf<TypesData | null>();
});

test('missing artifact, non-query artifact, and retired document option are compile errors', () => {
  expectTypeOf(usePageQuery).toBeFunction();
  // @ts-expect-error -- a query artifact is required
  usePageQuery();
  // @ts-expect-error -- fragments are read with useFragment(), not usePageQuery()
  usePageQuery(FragmentDoc);
  // @ts-expect-error -- a record reads its own document; a fragment or `useQuery` replaces this
  usePageQuery(SpeciesDoc, { document: 'types' });
  // @ts-expect-error -- the indexed spelling is gone with it
  usePageQuery(SpeciesDoc, { document: 0 });
});
