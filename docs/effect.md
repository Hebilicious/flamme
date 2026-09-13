---
title: "Effect"
---

# Effect

`@flamme/effect` is the Effect-native way to use Flamme. A query, a mutation, a subscription and the
frames of an incremental response become `Effect`s and `Stream`s, every failure becomes a tagged
error `Effect.catchTag` can select, the client is provided through a `Layer`, and interrupting a
fiber aborts the request in flight. It is for programs with no component tree: a server, a worker, a
script, or an Effect service. A Vue app uses [the composables](/concepts); both surfaces run over the
same runtime client.

## Install

```bash
# `effect` is a peer dependency, and it is the rc line
pnpm add @flamme/effect effect@4.0.0-rc.115
```

`effect` is a peer dependency pinned to `4.0.0-rc.115`, the newest published version of the Effect 4
line. Install it explicitly: the `latest` dist-tag on npm still points at Effect 3 (`3.22.2` when
this was written), whose API is not this one. Effect 4 replaced `Context.Tag` with `Context.Service`
and `Stream.asyncPush` with `Stream.callback`, and `@flamme/effect` uses the v4 spellings. Nothing in
the package adds a dependency to `@flamme/runtime`.

::: warning The packages are not published yet
Like every package in this repository, `@flamme/effect` is `"private": true` at version `0.0.0` on
this branch, so the command above does not resolve from a registry. [Getting started](/getting-started)
has the `link:`/`file:` form to use until it is published.
:::

## The service and the layer

```ts
import { Effect } from 'effect';
import { Flamme, flammeLayer } from '@flamme/effect';

const program = Effect.gen(function* () {
  const flamme = yield* Flamme; // { client, query, mutate, prefetch, subscribe, incremental }
  return flamme.client;
});

const layer = flammeLayer({
  url: 'https://api.example/graphql',
  headers: { authorization: `Bearer ${token}` },
});
```

`Flamme` is a `Context.Service`: the class is the context key, and `yield* Flamme` inside `Effect.gen`
yields the service. The service holds the runtime `Client` and the five operations bound to it, so a
program can call `flamme.query(Species)` or the free function `query(Species)`, which are the same
call with `Flamme` left in the requirements.

`flammeLayer(config)` builds the HTTP transport from `url`, `headers`, `fetch` and `credentials` (or
takes your own `transport`), creates one client, provides the service, and disposes the client when
the layer's scope closes. `clientLayer(client)` provides the same service over a client you already
own; pass `{ dispose: true }` when the layer should dispose that client too, otherwise the caller
owns it.

| Config field | Effect |
| --- | --- |
| `url`, `headers`, `fetch`, `credentials` | The HTTP transport `createFetchTransport` builds. |
| `transport` | Your own `TransportFn`; the HTTP transport is skipped. |
| `subscribe` | The subscription transport. Without one, a subscription fails with `FlammeSubscriptionError`. |
| `cache`, `keys`, `defaultKeys`, `scalars`, `cachePolicy`, `plugins`, `enabled` | Passed straight to `createClient`. |
| `hydrate` | A `SerializedCache` loaded before anything can read it. |

## A query

```ts
import { Effect } from 'effect';
import { flammeLayer, query } from '@flamme/effect';
import { Species } from './graphql/Species.js';

const program = Effect.gen(function* () {
  const result = yield* query(Species, { variables: { id: '1' } });
  return result.data; // QueryResult<Species$result>['data']
});

await Effect.runPromise(program.pipe(Effect.provide(flammeLayer({ url: '/graphql' }))));
```

The result is the runtime's `QueryResult`, unchanged: `data`, `errors`, `fetching`, `partial`,
`stale`, `source`, `variables`, `extensions`, `hasNext` and `deferred`. Nothing is collapsed into an
`Option` or reshaped for Effect. `options` carries the request `variables` and an optional `policy`
that overrides the artifact's baked cache policy for that request.

`prefetch(Species, { variables })` runs the same pipeline and discards the value, which leaves the
payload in the cache for the query that reads it later.

## A mutation

```ts
import { mutate } from '@flamme/effect';
import { ToggleFavourite } from './graphql/ToggleFavourite.js';

const toggle = mutate(ToggleFavourite, {
  variables: { id: '1' },
  optimistic: { toggleFavourite: { id: '1', favourite: true } },
});
```

Variables are required on a mutation. `optimistic` opens the runtime's optimistic layer, which
resolves into the cache when the server confirms it and rolls back when the request fails.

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

One element per payload, and the stream ends when the transport completes. The stream's scope owns
the transport: `Stream.take`, an interruption or the end of the run closes the subscription. A
transport that errors, or a client with no `subscribe` transport, fails the stream with
`FlammeSubscriptionError`.

## Incremental delivery

A document with `@defer`/`@stream` uses `incremental`:

```ts
import { incremental } from '@flamme/effect';

const frames = incremental(SpeciesPage, { variables: { id: '1' } });
// one element per response commit: the initial payload, then one per patch, ending on hasNext: false
```

The stream always asks the network, because its elements are the frames of one response, and it ends
when that response reports `hasNext: false`. A response without incremental directives is a single
element. Cache re-reads are not frames: only the commits the network stage produced are elements.

## Typed errors

Every failure is a `Data.TaggedError`, one per runtime class or runtime-reported state:

| Tag | Maps from | Fields |
| --- | --- | --- |
| `FlammeTransportError` | `NetworkError` (FLM3001), the transport rejected before a response | `message`, `cause?` |
| `FlammeHttpError` | `HttpError` (FLM3002), a non-2xx response | `status`, `body`, `cause?` |
| `FlammeGraphQLHttpError` | `GraphQLHttpError` (FLM3003), a 2xx body that is not a GraphQL response | `status`, `body`, `cause?` |
| `FlammeGraphQLError` | an error list thrown with no data | `errors` |
| `FlammeCacheMissError` | a `CacheOnly` read with no data (the runtime's `CACHE_MISS` marker) | `artifact`, `variables` |
| `FlammeDisposedError` | `ClientDisposedError` (FLM4006) | `message` |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (FLM3004) | `cause?` |
| `FlammeRuntimeFailure` | any other `FlammeRuntimeError`, kept selectable by its code | `code`, `hint?`, `cause?` |
| `FlammeUnknownError` | a thrown value outside the taxonomy | `cause` |

`Effect.catchTags` selects them by tag, and TypeScript narrows the class:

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
    FlammeRuntimeFailure: (error) => Effect.succeed(`${error.code}`),
    FlammeUnknownError: () => Effect.succeed('unknown'),
  }),
);
```

A GraphQL response that carries both data and errors is not a failure: the errors stay in
`result.errors`, exactly as in the Vue layer. `FlammeGraphQLError` is the narrower case the runtime
rejects with, an error list and no data.

## Interruption, scopes and retry

```ts
import { Effect, Schedule } from 'effect';

// the request is aborted through the client's AbortSignal when the timeout fires
const patient = query(Species, { variables: { id: '1' } }).pipe(Effect.timeoutOption('2 seconds'));

// retry with backoff, or exactly three times
const resilient = query(Species, { variables: { id: '1' } }).pipe(
  Effect.retry(Schedule.jittered(Schedule.exponential('50 millis'))),
);
const bounded = query(Species, { variables: { id: '1' } }).pipe(Effect.retry(Schedule.recurs(3)));
```

Interrupting a fiber aborts the request in flight through the `AbortSignal` Effect hands the
`Effect.tryPromise` thunk, and a stream's scope closes its subscription. A mutation is the one gap:
the mutation effect does not pass a signal, so interrupting it stops the fiber while the HTTP request
completes and its payload still lands in the cache. The runtime's `MutationOptions` carries an
optional `signal`, so the fix is to thread the thunk's signal into `client.mutate`; it has not landed
in this package.

## Schema

Two combinators bridge the places where the runtime is untyped. The generated artifact types stay the
source of truth; the schemas are your own domain codecs.

```ts
import { Effect, Schema } from 'effect';
import { decodeResult, decodeVariables, query } from '@flamme/effect';

const IdVariables = Schema.Struct({ id: Schema.Union([Schema.Number, Schema.String]) });
const SpeciesSchema = Schema.Struct({
  species: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

const program = Effect.gen(function* () {
  const variables = yield* decodeVariables(IdVariables)(route.params); // unknown -> wire Variables
  const result = yield* query(Species, { variables });
  return yield* decodeResult(SpeciesSchema)(result); // result.data validated at runtime
});
```

`decodeVariables(schema)` decodes an untrusted input and encodes it back out, so the schema's
`Encoded` type is checked against `Variables` at compile time and any transformation (a branded id, a
`Date` to an ISO string, an enum) is what produces the wire variables. `decodeResult(schema)`
validates `result.data` and passes every other member of the result through untouched; a `null` data
stays `null`.

There are only two because a schema for anything else would be a second type system. The compiler
owns the artifact, the selection and the wire variables; a schema for `SerializedCache` or for a
selection tree would drift from it the first time a directive changed. Effect `Schema` earns its
place exactly where a value crosses a boundary untyped: route params, a form, an RPC frame, or a
payload read back from JSON.

## SSR and `ManagedRuntime`

```ts
import { Effect } from 'effect';
import { makeRuntime, query } from '@flamme/effect';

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

One runtime per request, disposed in a `finally`. `ManagedRuntime` keeps its services for every run
against it, and the client holds the normalized cache, so a runtime shared across requests leaks one
request's records into the next request's `serialize()`. `makeClientRuntime(client)` is the variant
for a request that already has a client, for example a Vue SSR app built with `createFlamme`.

## What is deliberately not wrapped

Everything else is reachable through the service's `client`:

- **The cache**: `client.cache`, `readQuery`, `readFragment` and `subscribeFragment`. They are
  synchronous, mutable and framework-free on purpose; an `Effect` wrapper would add ceremony without
  a guarantee.
- **Pagination**: `client.fetchNextPage` and `client.fetchPreviousPage`, whose cursor arithmetic and
  page cache live in the runtime.
- **`serialize()` and `hydrate()`**: `hydrate` is a config option of `flammeLayer`
  (`hydrate: snapshot`), and `serialize()` is a `client` call.
- **Mutations and interruption**: see above; there is no signal to thread.
- **Vue reactivity**: use `@flamme/vue` inside components. This package is for programs without a
  component tree.

## Related pages

- [Core concepts](/concepts) for the client, the cache and the document pipeline this package wraps.
- [Cache](/cache) for the layer stack `mutate` writes into.
- [Errors](/errors) for the runtime error classes behind each tag.
- [Server rendering](/ssr) for the per-request client and `serialize()`/`hydrate()`.
