/**
 * Type-level contract of the adapter: the loader's `data` is the artifact data or `null`, the
 * variables option takes the artifact input or a route getter, and `prefetch` resolves a
 * `QueryResult`.
 */
import type { Artifact, Client, GraphQLResponseError, QueryResult } from '@houdini-vue/runtime';
import { expectTypeOf, test } from 'vitest';

import {
  QueryLoaderError,
  prefetch,
  queryLoader,
  type QueryLoader,
  type QueryLoaderOptions,
} from '../src/index.js';
import type { HelloData, HelloInput } from './fixture.js';

declare const client: Client;
declare const artifact: Artifact<'query', HelloData, HelloInput>;

test('queryLoader returns a basic loader whose data is the artifact data or null', () => {
  const loader = queryLoader({ client, artifact, variables: { id: 1 } });

  expectTypeOf(loader).toEqualTypeOf<QueryLoader<HelloData>>();
  // `undefined` too: `queryLoader` opts into `errors: true`, and vue-router types an opted-in
  // loader as the lax shape because a failed load commits no data at all.
  expectTypeOf(loader().data.value).toEqualTypeOf<HelloData | null | undefined>();
  expectTypeOf(loader().isLoading.value).toEqualTypeOf<boolean>();
  expectTypeOf<ReturnType<typeof loader>['reload']>().toBeFunction();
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

test('prefetch resolves the artifact data and takes the input', () => {
  expectTypeOf(prefetch(client, artifact, { id: 1 })).toEqualTypeOf<
    Promise<QueryResult<HelloData>>
  >();
});

test('QueryLoaderError exposes the response errors', () => {
  const error = new QueryLoaderError([{ message: 'x' }]);

  expectTypeOf(error.errors).toEqualTypeOf<readonly GraphQLResponseError[]>();
  expectTypeOf(error).toMatchTypeOf<Error>();
});
