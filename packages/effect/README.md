# @flamme/effect

The Effect-native way to use [Flamme](../../README.md): queries, mutations and subscriptions as
`Effect`s and `Stream`s, with the runtime's error taxonomy as tagged errors, dependency injection
through a `Layer`, and interruption that reaches the underlying request.

`effect` is a peer dependency. This package adds nothing to `@flamme/runtime`.

```
pnpm add @flamme/effect effect
```

## A query

```ts
import { Effect } from 'effect';
import { Flamme, flammeLayer, query } from '@flamme/effect';
import { Species } from './graphql/Species.js'; // a generated artifact

const program = Effect.gen(function* () {
  const flamme = yield* Flamme;
  const result = yield* query(Species, { variables: { id: '1' } });
  return result.data; // QueryResult<Species$result>['data']
});

const data = await Effect.runPromise(
  program.pipe(Effect.provide(flammeLayer({ url: '/graphql' }))),
);
```

`flammeLayer` builds the client from the endpoint, provides the `Flamme` service and disposes the
client when the layer's scope closes. When you already have a client (the Vue app's, or one per SSR
request) use `clientLayer(client)` instead.

## A mutation

```ts
import { Effect } from 'effect';
import { mutate } from '@flamme/effect';
import { ToggleFavourite } from './graphql/ToggleFavourite.js';

const toggle = mutate(ToggleFavourite, {
  variables: { id: '1' },
  optimistic: { toggleFavourite: { id: '1', favourite: true } }, // rolled back on failure
});
```

## A subscription

```ts
import { Effect, Stream } from 'effect';
import { subscribe } from '@flamme/effect';
import { SpeciesToggled } from './graphql/SpeciesToggled.js';

const program = subscribe(SpeciesToggled).pipe(
  Stream.take(3),
  Stream.runForEach((result) => Effect.sync(() => console.log(result.data))),
);
```

The stream's scope owns the transport: `Stream.take`, an interruption, or the end of the run closes
the subscription, and a transport failure fails the stream with `FlammeSubscriptionError`.

A document with `@defer`/`@stream` has `incremental` for its patches:

```ts
import { incremental } from '@flamme/effect';

const frames = incremental(SpeciesPage, { variables: { id: '1' } }); // one element per patch
```

## Typed errors

Every failure the runtime can produce is a `Data.TaggedError`, so `Effect.catchTag` selects it:

```ts
const program = query(Species, { variables: { id: '1' } }).pipe(
  Effect.catchTags({
    FlammeHttpError: (error) => Effect.succeed(`HTTP ${error.status}: ${error.body}`),
    FlammeGraphQLError: (error) => Effect.succeed(error.errors.map((e) => e.message).join(', ')),
    FlammeCacheMissError: () => Effect.succeed('not in the cache'),
    FlammeTransportError: () => Effect.succeed('offline'),
    FlammeGraphQLHttpError: () => Effect.succeed('not a GraphQL endpoint'),
    FlammeDisposedError: () => Effect.succeed('the client was disposed'),
    FlammeSubscriptionError: () => Effect.succeed('the subscription dropped'),
    FlammeRuntimeFailure: (error) => Effect.succeed(error.code),
    FlammeUnknownError: () => Effect.succeed('unknown'),
  }),
);
```

| Tag                       | The runtime reported                                                         |
| ------------------------- | ---------------------------------------------------------------------------- |
| `FlammeTransportError`    | `NetworkError` (FLM3001): the transport rejected                             |
| `FlammeHttpError`         | `HttpError` (FLM3002): a non-2xx response; carries `status` and `body`       |
| `FlammeGraphQLHttpError`  | `GraphQLHttpError` (FLM3003): 2xx with a body that is not a GraphQL response |
| `FlammeGraphQLError`      | an error list with no data; carries `errors`                                 |
| `FlammeCacheMissError`    | a `CacheOnly` read with no data (the runtime's `CACHE_MISS`)                 |
| `FlammeDisposedError`     | `ClientDisposedError` (FLM4006)                                              |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (FLM3004)                                       |
| `FlammeRuntimeFailure`    | any other runtime error; carries `code` and `hint`                           |
| `FlammeUnknownError`      | a thrown value outside the taxonomy; carries `cause`                         |

## Interruption and retry

Interruption is Effect's, and it reaches the wire: the request runs inside `Effect.tryPromise`, so
the `AbortSignal` Effect aborts on interruption is the one the client's request carries.

```ts
import { Effect, Schedule } from 'effect';
import { query } from '@flamme/effect';

// the request is aborted through the client's AbortSignal when the timeout fires
const patient = query(Species, { variables: { id: '1' } }).pipe(Effect.timeoutOption('2 seconds'));

// retry forever with jittered exponential backoff, or exactly three times
const resilient = query(Species, { variables: { id: '1' } }).pipe(
  Effect.retry(Schedule.jittered(Schedule.exponential('50 millis'))),
);
const bounded = query(Species, { variables: { id: '1' } }).pipe(Effect.retry(Schedule.recurs(3)));
```

A mutation is the one exception: `Client.mutate` takes no signal, so interrupting a mutation stops
the fiber while the request finishes and lands in the cache (see below).

## Schema

Effect `Schema` is the bridge at an untyped boundary, not a second type system: the generated
artifact types stay the source of truth.

```ts
import { Effect, Schema } from 'effect';
import { decodeResult, decodeVariables, query } from '@flamme/effect';

const IdVariables = Schema.Struct({ id: Schema.Union([Schema.Number, Schema.String]) });
const SpeciesSchema = Schema.Struct({
  species: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

const program = Effect.gen(function* () {
  // an untrusted input becomes the client's wire variables through your own codec
  const variables = yield* decodeVariables(IdVariables)(route.params);
  const result = yield* query(Species, { variables });
  // the generated types are erased at runtime; the schema checks what a boundary handed back
  return yield* decodeResult(SpeciesSchema)(result);
});
```

## Server: one `ManagedRuntime` per request

```ts
import { makeRuntime } from '@flamme/effect';

const runtime = makeRuntime({ url: 'https://api.example/graphql', headers: { authorization } });
try {
  return await runtime.runPromise(
    Effect.gen(function* () {
      const result = yield* query(Species, { variables: { id } });
      return render(result.data);
    }),
  );
} finally {
  await runtime.dispose(); // disposes the client, which owns the normalized cache
}
```

One runtime per request, disposed in a `finally`: the client holds the cache, so a runtime shared
across requests leaks one request's records into the next request's `serialize()`. Use
`makeClientRuntime(client)` when the request already has a client.

## What this package does not wrap

Everything the runtime does is still reachable through `service.client` (`const service = yield* Flamme`): the cache
(`client.cache`), fragment reads (`readFragment`, `subscribeFragment`), pagination
(`fetchNextPage`, `fetchPreviousPage`), `serialize`/`hydrate` and the Vue layer's own composables.
Those are deliberately not duplicated here:

- **Pagination**: the cursor and page-cache rules live in the runtime, and the Vue layer already
  exposes them; an Effect program calls `client.fetchNextPage` and re-reads.
- **Mutations and interruption**: `Client.mutate` has no `signal`, so an interrupted mutation stops
  waiting but cannot abort the request. A mutation is not cancellable once sent, and the runtime's
  optimistic layer still resolves or rolls back on its own.
- **The cache**: it is deliberately mutable, synchronous and framework-free; wrapping it in an
  `Effect` would add ceremony without adding a guarantee.
- **Vue reactivity**: use `@flamme/vue` inside components. This package is for programs without a
  component tree (servers, workers, scripts, Effect services).
