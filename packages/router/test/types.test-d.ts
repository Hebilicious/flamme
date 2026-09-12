/**
 * Type-level contract of the adapter: the loader's `data` is the artifact data or `null`, the
 * variables option takes the artifact input or a route getter, the loader carries the definition a
 * component renders through (`useRouteQuery`), the client-bound factory drops the client argument,
 * and `prefetchFragment` resolves the fragment's own data.
 */
import type { Artifact, Client, GraphQLResponseError, QueryResult, Variables } from '@flamme/runtime';
import type { QueryHandle } from '@flamme/vue';
import { expectTypeOf, test } from 'vitest';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

import {
  QueryLoaderError,
  createRouteLoaders,
  prefetch,
  prefetchFragment,
  queryLoader,
  type QueryLoaderOptions,
  type RouteQueryHandle,
  type RouteQueryLoader,
} from '../src/index.js';
import type { HelloData, HelloInput, NameOnlyData } from './fixture.js';

declare const client: Client;
declare const artifact: Artifact<'query', HelloData, HelloInput>;
declare const fragment: Artifact<'fragment', NameOnlyData, never, { readonly ' $fragments': object }>;
declare const handle: RouteQueryHandle<HelloData>;

test('queryLoader returns a basic loader whose data is the artifact data or null', () => {
  const loader = queryLoader({ client, artifact, variables: { id: 1 } });

  expectTypeOf(loader).toEqualTypeOf<RouteQueryLoader<HelloData>>();
  // `undefined` too: `queryLoader` opts into `errors: true`, and vue-router types an opted-in
  // loader as the lax shape because a failed load commits no data at all.
  expectTypeOf(loader().data.value).toEqualTypeOf<HelloData | null | undefined>();
  expectTypeOf(loader().isLoading.value).toEqualTypeOf<boolean>();
  expectTypeOf<ReturnType<typeof loader>['reload']>().toBeFunction();
});

test('the loader carries the read it owns, so a page never names the document again', () => {
  const loader = queryLoader({ client, artifact, variables: { id: 1 } });

  expectTypeOf(loader.artifact).toEqualTypeOf<Artifact<'query', HelloData>>();
  expectTypeOf(loader.variables).returns.toEqualTypeOf<Variables>();
  expectTypeOf(loader.variables).parameter(0).toEqualTypeOf<RouteLocationNormalizedLoaded>();
});

test('the variables option takes the artifact input or a getter of the route', () => {
  const staticOption: QueryLoaderOptions<typeof artifact> = {
    client,
    artifact,
    variables: { id: 1 } satisfies HelloInput,
  };
  const getterOption: QueryLoaderOptions<typeof artifact> = {
    client,
    artifact,
    variables: (route) => ({ id: Number(route.params['id']) }),
    policy: 'CacheOnly',
    enabled: (route) => route.path.length > 0,
  };

  expectTypeOf(staticOption.variables).not.toBeUndefined();
  expectTypeOf(getterOption).toEqualTypeOf<QueryLoaderOptions<typeof artifact>>();
});

test('the client-bound factory drops the client argument', () => {
  const loaders = createRouteLoaders(client);
  const loader = loaders.query({ artifact, variables: { id: 1 } });

  expectTypeOf(loader).toEqualTypeOf<RouteQueryLoader<HelloData>>();
  expectTypeOf(loaders.prefetch(artifact, { id: 1 })).toEqualTypeOf<
    Promise<QueryResult<HelloData>>
  >();
  expectTypeOf(
    loaders.prefetchFragment(fragment, { parent: 'Species:1', variables: {} }, {
      parent: artifact,
      variables: { id: 1 },
    }),
  ).toEqualTypeOf<Promise<QueryResult<NameOnlyData>>>();
});

test('prefetch resolves the artifact data and takes the input', () => {
  expectTypeOf(prefetch(client, artifact, { id: 1 })).toEqualTypeOf<
    Promise<QueryResult<HelloData>>
  >();
  expectTypeOf(
    prefetchFragment(client, fragment, null, { parent: artifact, variables: { id: 1 } }),
  ).toEqualTypeOf<Promise<QueryResult<NameOnlyData>>>();
});

test('the route query handle has useQuery’s surface', () => {
  // `errors` is the one member that differs (a `computed` union of the read's and the loader's), so
  // the handle extends `useQuery`'s shape without it — this assignment is the compiler's check.
  const surface: Omit<QueryHandle<HelloData>, 'errors'> = handle;
  void surface;

  expectTypeOf(handle.errors.value).toEqualTypeOf<readonly GraphQLResponseError[] | null>();
  expectTypeOf(handle.loaderError.value).toEqualTypeOf<QueryLoaderError | null>();
  expectTypeOf(handle.data.value).toEqualTypeOf<HelloData | null>();
});

test('QueryLoaderError exposes the response errors', () => {
  const error = new QueryLoaderError([{ message: 'x' }]);

  expectTypeOf(error.errors).toEqualTypeOf<readonly GraphQLResponseError[]>();
  expectTypeOf(error).toMatchTypeOf<Error>();
});
