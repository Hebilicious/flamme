/**
 * The public type surface, checked by `tsc` (the vitest `typecheck.include` glob and
 * `moon run effect:typecheck` both cover `test/**`).
 *
 * These assertions are the contract of the package: what a query is, what a mutation resolves with,
 * what a subscription is, which services a program requires, what `catchTag` narrows to, and that
 * `@flamme-graphql/local`'s store fits the seam without an adapter.
 */
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import type * as Stream from 'effect/Stream';
import { expectTypeOf, test } from 'vitest';

import type { LocalFirst } from '@flamme-graphql/local';
import type {
  Client,
  FetchHeaders,
  GraphQLResponseError,
  QueryResult,
  RecordPatch,
  WriteResult,
} from '@flamme-graphql/runtime';

import type {
  Flamme,
  FlammeCacheMissError,
  FlammeConfig,
  FlammeDisposedError,
  FlammeEndpointConfig,
  FlammeError,
  FlammeFragmentError,
  FlammeGraphQLError,
  FlammeGraphQLHttpError,
  FlammeHttpError,
  FlammeMutationResult,
  FlammeParkedError,
  FlammeQueue,
  FlammeRuntimeFailure,
  FlammeService,
  FlammeSubscriptionError,
  FlammeTransportError,
  FlammeUnknownError,
} from '../src/index.js';
import {
  clientLayer,
  flammeLayer,
  incremental,
  makeRuntime,
  mutate,
  patchRecord,
  patchStream,
  prefetch,
  query,
  subscribe,
} from '../src/index.js';
import { DeferredSpecies, Species, SpeciesToggled, ToggleFavourite } from './fakes/artifacts.js';
import type { SpeciesData, SpeciesToggledData, ToggleFavouriteData } from './fakes/artifacts.js';

test('query is an Effect of the artifact data, with the tagged union and the Flamme requirement', () => {
  expectTypeOf(query(Species)).toEqualTypeOf<
    Effect.Effect<QueryResult<SpeciesData>, FlammeError, Flamme>
  >();
  expectTypeOf(query(Species, { variables: { id: '1' }, policy: 'CacheOnly' })).toEqualTypeOf<
    Effect.Effect<QueryResult<SpeciesData>, FlammeError, Flamme>
  >();
  expectTypeOf(prefetch(Species)).toEqualTypeOf<Effect.Effect<void, FlammeError, Flamme>>();
});

test('mutate resolves with the outcome union, so `queued` is not a failure', () => {
  expectTypeOf(mutate(ToggleFavourite, { variables: { id: '1' } })).toEqualTypeOf<
    Effect.Effect<FlammeMutationResult<ToggleFavouriteData>, FlammeError, Flamme>
  >();

  const program = Effect.gen(function* () {
    const outcome = yield* mutate(ToggleFavourite, { variables: { id: '1' } });
    if (outcome.status === 'queued') {
      expectTypeOf(outcome.id).toEqualTypeOf<string>();
      return yield* Effect.succeed('queued' as const);
    }
    expectTypeOf(outcome.data).toEqualTypeOf<ToggleFavouriteData | null>();
    return yield* Effect.succeed('confirmed' as const);
  });

  expectTypeOf(program).toEqualTypeOf<Effect.Effect<'queued' | 'confirmed', FlammeError, Flamme>>();
});

test('a subscription and an incremental query are Streams of the document data', () => {
  expectTypeOf(subscribe(SpeciesToggled)).toEqualTypeOf<
    Stream.Stream<SpeciesToggledData, FlammeError, Flamme>
  >();
  expectTypeOf(incremental(DeferredSpecies)).toEqualTypeOf<
    Stream.Stream<SpeciesData, FlammeError, Flamme>
  >();
});

interface CustomFeedEnv {
  readonly endpoint: string;
}
declare const feed: Stream.Stream<
  RecordPatch | readonly RecordPatch[],
  'SocketClosed',
  CustomFeedEnv
>;

test('patchRecord and patchStream preserve Effect error and requirement channels', () => {
  expectTypeOf(
    patchRecord({ typename: 'Species', id: '1', fields: { name: 'Ivysaur' } }),
  ).toEqualTypeOf<Effect.Effect<WriteResult, FlammeError, Flamme>>();

  expectTypeOf(patchStream(feed, { create: false })).toEqualTypeOf<
    Effect.Effect<void, 'SocketClosed' | FlammeError, CustomFeedEnv | Flamme>
  >();
  expectTypeOf<ReturnType<FlammeService['patchRecord']>>().toEqualTypeOf<
    Effect.Effect<WriteResult, FlammeError>
  >();
});

test('the layers provide Flamme and demand nothing', () => {
  const config: FlammeConfig = { url: 'https://api.example/graphql' };
  expectTypeOf(flammeLayer(config)).toEqualTypeOf<Layer.Layer<Flamme>>();
  expectTypeOf(clientLayer).returns.toEqualTypeOf<Layer.Layer<Flamme>>();
  expectTypeOf(makeRuntime(config)).toEqualTypeOf<ManagedRuntime.ManagedRuntime<Flamme, never>>();
  expectTypeOf<FlammeEndpointConfig['headers']>().toEqualTypeOf<FetchHeaders | undefined>();
  const dynamicSync: FlammeEndpointConfig = {
    url: 'https://api.example/graphql',
    headers: () => ({ authorization: 'Bearer token' }),
  };
  const dynamicAsync: FlammeEndpointConfig = {
    url: 'https://api.example/graphql',
    headers: async (_request, _signal) => ({ authorization: 'Bearer token' }),
  };
  expectTypeOf(flammeLayer(dynamicSync)).toEqualTypeOf<Layer.Layer<Flamme>>();
  expectTypeOf(flammeLayer(dynamicAsync)).toEqualTypeOf<Layer.Layer<Flamme>>();
});

declare const store: FlammeQueue;

test("@flamme-graphql/local's store is a FlammeQueue without an adapter", () => {
  expectTypeOf<LocalFirst>().toExtend<FlammeQueue>();
  expectTypeOf(clientLayer).parameter(1).toEqualTypeOf<
    | {
        readonly local?: FlammeQueue | ((client: Client) => FlammeQueue);
        readonly dispose?: boolean;
      }
    | undefined
  >();
  const config: FlammeConfig = {
    url: '/graphql',
    local: (client) => {
      expectTypeOf(client).toEqualTypeOf<Client>();
      return store;
    },
  };
  expectTypeOf(config).toExtend<FlammeConfig>();
});

test('the service exposes the client, the queue and the operations', () => {
  expectTypeOf<FlammeService['client']>().toEqualTypeOf<Client>();
  expectTypeOf<FlammeService['queue']>().toEqualTypeOf<FlammeQueue | null>();
  expectTypeOf<FlammeService['query']>().toBeFunction();
  expectTypeOf<ReturnType<FlammeService['query']>>().toEqualTypeOf<
    Effect.Effect<QueryResult, FlammeError>
  >();
  expectTypeOf<ReturnType<FlammeService['mutate']>>().toEqualTypeOf<
    Effect.Effect<FlammeMutationResult<unknown>, FlammeError>
  >();
});

test('every failure is a class with a literal tag, and the union is not any', () => {
  expectTypeOf<FlammeError>().not.toBeAny();
  expectTypeOf<FlammeHttpError['_tag']>().toEqualTypeOf<'FlammeHttpError'>();
  expectTypeOf<FlammeTransportError['_tag']>().toEqualTypeOf<'FlammeTransportError'>();
  expectTypeOf<FlammeGraphQLHttpError['_tag']>().toEqualTypeOf<'FlammeGraphQLHttpError'>();
  expectTypeOf<FlammeGraphQLError['_tag']>().toEqualTypeOf<'FlammeGraphQLError'>();
  expectTypeOf<FlammeCacheMissError['_tag']>().toEqualTypeOf<'FlammeCacheMissError'>();
  expectTypeOf<FlammeDisposedError['_tag']>().toEqualTypeOf<'FlammeDisposedError'>();
  expectTypeOf<FlammeSubscriptionError['_tag']>().toEqualTypeOf<'FlammeSubscriptionError'>();
  expectTypeOf<FlammeParkedError['_tag']>().toEqualTypeOf<'FlammeParkedError'>();
  expectTypeOf<FlammeFragmentError['_tag']>().toEqualTypeOf<'FlammeFragmentError'>();
  expectTypeOf<FlammeRuntimeFailure['_tag']>().toEqualTypeOf<'FlammeRuntimeFailure'>();
  expectTypeOf<FlammeUnknownError['_tag']>().toEqualTypeOf<'FlammeUnknownError'>();
  expectTypeOf<FlammeHttpError>().toExtend<FlammeError>();
  expectTypeOf<FlammeRuntimeFailure['code']>().toEqualTypeOf<`FLM${number}`>();
});

test('catchTags narrows every tag, and the map is exhaustive over the union', () => {
  const program = Effect.catchTags(query(Species), {
    FlammeHttpError: (error) => {
      expectTypeOf(error).toEqualTypeOf<FlammeHttpError>();
      expectTypeOf(error.status).toEqualTypeOf<number>();
      return Effect.succeed(error.body);
    },
    FlammeTransportError: (error) => {
      expectTypeOf(error).toEqualTypeOf<FlammeTransportError>();
      return Effect.succeed('transport');
    },
    FlammeGraphQLHttpError: (error) => Effect.succeed(`${error.status}`),
    FlammeGraphQLError: (error) => {
      expectTypeOf(error.errors).toEqualTypeOf<readonly GraphQLResponseError[]>();
      return Effect.succeed('graphql');
    },
    FlammeCacheMissError: (error) => Effect.succeed(error.artifact),
    FlammeDisposedError: () => Effect.succeed('disposed'),
    FlammeSubscriptionError: () => Effect.succeed('subscription'),
    FlammeParkedError: (error) => Effect.succeed(error.id),
    FlammeFragmentError: (error) => Effect.succeed(error.fragment),
    FlammeRuntimeFailure: (error) => Effect.succeed(error.code),
    FlammeUnknownError: (error) => Effect.succeed(String(error.cause)),
  });

  expectTypeOf(program).toEqualTypeOf<
    Effect.Effect<QueryResult<SpeciesData> | string, never, Flamme>
  >();
});

test('catchTag removes exactly the tag it handles', () => {
  const program = Effect.catchTag(query(Species), 'FlammeHttpError', (error) => {
    expectTypeOf(error).toEqualTypeOf<FlammeHttpError>();
    return Effect.succeed(error.status);
  });

  expectTypeOf(program).toEqualTypeOf<
    Effect.Effect<QueryResult<SpeciesData> | number, Exclude<FlammeError, FlammeHttpError>, Flamme>
  >();
});

test('catchTag rejects a tag outside the union', () => {
  const program = query(Species);
  // @ts-expect-error `FlammeMissingError` is not a tag of the FlammeError union
  const recovered = Effect.catchTag(program, 'FlammeMissingError', () => Effect.void);
  expectTypeOf(recovered).not.toBeAny();
});
