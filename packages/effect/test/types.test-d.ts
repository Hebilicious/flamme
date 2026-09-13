/**
 * The public type surface, checked by `tsc` (the vitest `typecheck.include` glob and
 * `moon run effect:typecheck` both cover `test/**`).
 *
 * These assertions are the contract of the package: what a query is, what a subscription is, which
 * services a program requires, and what `catchTag` narrows to.
 */
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Schema from 'effect/Schema';
import type * as Stream from 'effect/Stream';
import { expectTypeOf, test } from 'vitest';

import type { Client, GraphQLResponseError, QueryResult } from '@flamme/runtime';
import type { SchemaError } from 'effect/Schema';

import type {
  Flamme,
  FlammeCacheMissError,
  FlammeDisposedError,
  FlammeGraphQLError,
  FlammeGraphQLHttpError,
  FlammeHttpError,
  FlammeRuntimeFailure,
  FlammeSubscriptionError,
  FlammeTransportError,
  FlammeUnknownError,
  FlammeConfig,
  FlammeError,
  FlammeService,
} from '../src/index.js';
import {
  clientLayer,
  decodeResult,
  decodeVariables,
  flammeLayer,
  incremental,
  makeRuntime,
  mutate,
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
  expectTypeOf(mutate(ToggleFavourite, { variables: { id: '1' } })).toEqualTypeOf<
    Effect.Effect<QueryResult<ToggleFavouriteData>, FlammeError, Flamme>
  >();
});

test('a subscription and an incremental query are Streams of results', () => {
  expectTypeOf(subscribe(SpeciesToggled)).toEqualTypeOf<
    Stream.Stream<QueryResult<SpeciesToggledData>, FlammeError, Flamme>
  >();
  expectTypeOf(incremental(DeferredSpecies)).toEqualTypeOf<
    Stream.Stream<QueryResult<SpeciesData>, FlammeError, Flamme>
  >();
});

test('the layers provide Flamme and demand nothing', () => {
  const config: FlammeConfig = { url: 'https://api.example/graphql' };
  expectTypeOf(flammeLayer(config)).toEqualTypeOf<Layer.Layer<Flamme>>();
  expectTypeOf(clientLayer).returns.toEqualTypeOf<Layer.Layer<Flamme>>();
  expectTypeOf(makeRuntime(config)).toEqualTypeOf<ManagedRuntime.ManagedRuntime<Flamme, never>>();
});

test('the service exposes the client and the five operations', () => {
  expectTypeOf<FlammeService['client']>().toEqualTypeOf<Client>();
  expectTypeOf<FlammeService['query']>().toBeFunction();
  expectTypeOf<ReturnType<FlammeService['query']>>().toEqualTypeOf<
    Effect.Effect<QueryResult, FlammeError>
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
    FlammeRuntimeFailure: (error) => Effect.succeed(error.code),
    FlammeUnknownError: (error) => Effect.succeed(String(error.cause)),
  });

  // a handler for every tag: the union is exactly these nine, and E is empty afterwards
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

test('the Schema bridge takes a user codec and returns the wire types', () => {
  const IdVariables = Schema.Struct({ id: Schema.Union([Schema.Number, Schema.String]) });
  const decode = decodeVariables(IdVariables);
  expectTypeOf(decode).parameters.toEqualTypeOf<[unknown]>();
  expectTypeOf<ReturnType<typeof decode>>().toEqualTypeOf<
    Effect.Effect<{ readonly id: string | number }, SchemaError>
  >();

  const SpeciesSchema = Schema.Struct({
    species: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  });
  const decodeSpecies = decodeResult(SpeciesSchema);
  expectTypeOf(decodeSpecies<SpeciesData>).returns.toEqualTypeOf<
    Effect.Effect<QueryResult<{ readonly species: { readonly id: string } | null }>, SchemaError>
  >();
});
