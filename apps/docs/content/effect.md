---
title: "Effect"
group: "Guides"
order: 5
slug: "effect"
---

# Effect

`@flamme-graphql/effect` is the seam between Flamme and Effect v4, in two directions:

- **Effect to Flamme.** The client is a `Context.Service` provided by a `Layer`. A query, a mutation,
  a subscription and an incremental response are `Effect`s and `Stream`s: failures are tagged errors,
  interruption aborts the request, and their scopes own what they opened.
- **Flamme to Effect.** Those same reads are atoms over the same client, with `AsyncResult` as the
  loading state, so a component that already calls `useAtom` needs no new API.

## Install

```bash
pnpm add @flamme-graphql/effect effect@4.0.0-rc.115 @effect/atom-vue@4.0.0-rc.115 vue
```

`effect` is pinned to `4.0.0-rc.115`, the newest published version of the Effect 4 line: the
`latest` dist-tag on npm still points at Effect 3, which has a different API. `@effect/atom-vue` and
`vue` are optional peers, needed only by the `/vue` entry. The package depends on `@flamme-graphql/runtime`
and nothing else: the queue enters through one interface it declares.

::: warning The packages are not published yet
Every package in the workspace is `"private": true` at `0.0.0`, so the command above does not
resolve from a registry; [Getting started](/getting-started) has the `link:`/`file:` form.
:::

## The service and the layer

```ts
import { Effect } from "effect";
import { Flamme, flammeLayer } from "@flamme-graphql/effect";

const program = Effect.gen(function* () {
  const flamme = yield* Flamme; // { client, queue, query, mutate, prefetch, subscribe, incremental }
  return flamme.client;
});
const layer = flammeLayer({ url: "https://api.example/graphql", headers: { authorization } });
```

`Flamme` is a `Context.Service`: the class is the context key, and `yield* Flamme` yields the
service, which holds the runtime `Client`, the local-first queue (or `null`), and the operations
bound to both. The free functions `query`, `mutate`, `prefetch`, `subscribe` and `incremental` are
those calls with `Flamme` left in their requirements.

`flammeLayer(config)` builds the HTTP transport from `url`, `headers`, `fetch` and `credentials` (or
takes your own `transport`), creates one client, and disposes it when the layer's scope closes.
`clientLayer(client)` provides the service over a client the app already owns; pass
`{ dispose: true }` when the layer should dispose that client too.

| Config field                                                                   | Effect                                                   |
| ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `url`, `headers`, `fetch`, `credentials`                                       | The HTTP transport `createFetchTransport` builds.        |
| `transport`                                                                    | Your own `TransportFn`; the HTTP transport is skipped.   |
| `subscribe`                                                                    | The subscription transport.                              |
| `cache`, `keys`, `defaultKeys`, `scalars`, `cachePolicy`, `plugins`, `enabled` | Passed straight to `createClient`.                       |
| `hydrate`                                                                      | A `SerializedCache` loaded before anything can read.     |
| `local`                                                                        | A `FlammeQueue`, or a `(client) => FlammeQueue` factory. |

## A query

```ts
import { Effect } from "effect";
import { flammeLayer, query } from "@flamme-graphql/effect";
import { SpeciesList } from "./graphql/SpeciesList.js";

const program = Effect.gen(function* () {
  const result = yield* query(SpeciesList);
  return result.data; // QueryResult<SpeciesList$data>['data']
});
await Effect.runPromise(program.pipe(Effect.provide(flammeLayer({ url: "/graphql" }))));
```

The result is the runtime's `QueryResult`, unchanged: `data`, `errors`, `fetching`, `partial`,
`stale`, `source`, `variables`, `extensions`, `hasNext` and `deferred`. `options` carries the
request `variables` and an optional `policy` that overrides the artifact's baked cache policy, and
`prefetch(artifact, { variables })` is the same pipeline with the value discarded.

```proof
id: effect-program-runs-a-query
claim: A query as an Effect program answers with the data a component would read.
check: effect-program-runs-a-query
expected: Running the program against the app's own client yields the same title as the direct read, and the transport answered once.
```

A program provided with `clientLayer(atoms.client)` reads the cache the components read: a document
the route loader already fetched resolves from the cache, and a document nobody fetched costs one
request.

## A mutation

```ts
import { mutate } from "@flamme-graphql/effect";
import { ToggleFavorite } from "./graphql/ToggleFavorite.js";

const toggle = Effect.gen(function* () {
  const outcome = yield* mutate(ToggleFavorite, {
    variables: { id: 1 },
    optimistic: { toggleFavorite: { __typename: "Species", id: 1, favorite: true } },
  });
  if (outcome.status === "queued") return "saved on this device";
  return outcome.data?.toggleFavorite.favorite === true ? "favourite" : "not favourite";
});
```

Variables are required on a mutation. `optimistic` opens the runtime's optimistic layer, which
resolves into the cache when the server confirms it and rolls back when the request fails. The
value is the outcome union, not a `QueryResult`:

| `outcome.status` | Meaning                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `'confirmed'`    | The server answered; `outcome.data` is the payload, and it is in the cache.                |
| `'queued'`       | A local-first queue owns the write; `outcome.id` names the entry. It is durable, not lost. |

A queued mutation is a success, because from the app's point of view the write happened. A mutation
the server rejected is a failure, `FlammeParkedError`, carrying the queue entry's `id` so the app
can offer retry or discard.

## A subscription

```ts
import { Effect, Stream } from "effect";
import { subscribe } from "@flamme-graphql/effect";
import { SpeciesToggled } from "./graphql/SpeciesToggled.js";

const program = subscribe(SpeciesToggled).pipe(
  Stream.take(3),
  Stream.runForEach((data) => Effect.sync(() => console.log(data.favouriteChanged))),
);
```

The stream emits the document's **data**, one element per payload, read through the cache and masked
exactly as the atom layer reads it. Its scope owns the transport: `Stream.take`, an interruption or
the end of the run closes the subscription, and a transport failure fails it with
`FlammeSubscriptionError`. A `@defer` document has `incremental(SpeciesPage, { variables })`
instead, one element per patch.

## Pagination

Cursor arithmetic and the page cache stay in the runtime client: `client.fetchNextPage(artifact,
variables)` and `client.fetchPreviousPage(artifact, variables)` append a page to the cache, where
every reader of the connection sees it. The layer does not wrap them, so a program reaches the
client through the service:

```ts
const flamme = yield * Flamme;
const page = flamme.client.readConnection(SpeciesList, { first: 1 });
await Effect.runPromise(
  Effect.tryPromise(() =>
    flamme.client.fetchNextPage(SpeciesList, { first: 1, after: page.pageInfo.endCursor }),
  ),
);
```

## Interruption, scopes and retry

Interruption is Effect's, and it reaches the wire: every request runs inside `Effect.tryPromise`, so
the client's request carries the `AbortSignal` that interruption aborts.

```ts
// aborted through the client's AbortSignal when the timeout fires
const patient = query(SpeciesList).pipe(Effect.timeoutOption("2 seconds"));
// retried with jittered exponential backoff, or exactly three times
const resilient = query(SpeciesList).pipe(
  Effect.retry(Schedule.jittered(Schedule.exponential("50 millis"))),
);
const bounded = query(SpeciesList).pipe(Effect.retry(Schedule.recurs(3)));
```

Interruption differs by kind:

- **A request** (query, subscription, incremental) is aborted: the transport sees the abort.
- **A queued mutation** is not cancellable, on purpose: the queue wrote it durably before the effect
  resolved, so interrupting the effect stops the caller waiting and the write still lands later.

## Errors

Every failure is a `Data.TaggedError`, so `Effect.catchTag`/`catchTags` and
`AsyncResult.matchWithError` select it by name:
`query(SpeciesList).pipe(Effect.catchTag('FlammeHttpError', (e) => Effect.succeed(e.status)))`.
`toFlammeError` does the mapping; an error that is already one of these passes through unchanged.

| Tag                       | The runtime reported                                                         |
| ------------------------- | ---------------------------------------------------------------------------- |
| `FlammeTransportError`    | `NetworkError` (FLM3001): the transport rejected                             |
| `FlammeHttpError`         | `HttpError` (FLM3002): a non-2xx response; carries `status` and `body`       |
| `FlammeGraphQLHttpError`  | `GraphQLHttpError` (FLM3003): 2xx with a body that is not a GraphQL response |
| `FlammeGraphQLError`      | an error list with no data; carries `errors`                                 |
| `FlammeCacheMissError`    | a `CacheOnly` read with no data (the runtime's `CACHE_MISS`)                 |
| `FlammeDisposedError`     | `ClientDisposedError` (FLM4006)                                              |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (FLM3004)                                       |
| `FlammeParkedError`       | the local-first queue parked the mutation; carries the entry's `id`          |
| `FlammeFragmentError`     | a fragment atom was read from a value with no spread for that fragment       |
| `FlammeRuntimeFailure`    | any other runtime error; carries `code` and `hint`                           |
| `FlammeUnknownError`      | a thrown value outside the taxonomy; carries `cause`                         |

## Server: one `ManagedRuntime` per request

```ts
import { Effect } from "effect";
import { makeRuntime, query } from "@flamme-graphql/effect";
import { SpeciesList } from "./graphql/SpeciesList.js";

const runtime = makeRuntime({ url: "https://api.example/graphql", headers: { authorization } });
try {
  return await runtime.runPromise(
    Effect.gen(function* () {
      const result = yield* query(SpeciesList);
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

## The atoms entry

`@flamme-graphql/effect/vue` builds atoms over the same client. One client per app:

```ts
import { flammeLayer } from "@flamme-graphql/effect";
import { createFlammeAtoms, flammeAtomsPlugin } from "@flamme-graphql/effect/vue";

const atoms = createFlammeAtoms(flammeLayer({ url: "/graphql" }));
app.use(flammeAtomsPlugin(atoms)); // provides the registry and the client to `useAtom`/`useAtomValue`
```

`createFlammeAtoms` builds the layer eagerly, so `atoms.client` exists before the first render and
the router's loaders can be bound to it in the same `main.ts`. `atoms.dispose()`, which the plugin
runs at unmount, closes the layer's scope and with it the client, the queue and every atom.

| Member                                        | Value                                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `atoms.query(artifact, variables?, options?)` | `Atom<AsyncResult<Data, FlammeError>>`                                                             |
| `atoms.fragment(artifact, key)`               | `Atom<AsyncResult<FragmentData, FlammeError>>`                                                     |
| `atoms.mutate(artifact)`                      | `AtomResultFn<{ variables, optimistic? }, MutationResult, FlammeError>`                            |
| `atoms.subscribe(artifact, variables?)`       | `Atom<AsyncResult<Data, FlammeError \| NoSuchElementError>>`                                       |
| `atoms.meta(atom)`                            | `Atom<FlammeAtomMeta>`: `partial`, `stale`, `source`, `errors`, `hasNext`, `deferred`, `variables` |
| `atoms.refetch(atom)`                         | Re-runs the query atom's request with `NetworkOnly`.                                               |

`atoms.query(artifact, variables?, { policy, enabled })`: `policy` overrides the artifact's baked
cache policy for this atom's requests, and `enabled: false` reads the cache and never sends. Atoms
are shared by identity, so two components asking for one document get one atom, one store and one
request.

::: tip Build atoms where you keep state
`useAtomValue(() => …)` re-runs its factory on every render, so the factory must return the _same_
atom each time. Module scope and `setup` both do, and `atoms.query` and `atoms.mutate` are shared
anyway, which is why `atoms.query(SpeciesList)` inline is fine while a hand-built atom is not.
:::

### A query atom

```vue
<script setup lang="ts">
import { AsyncResult, useAtomValue } from "@effect/atom-vue";
import * as Option from "effect/Option";

const list = useAtomValue(() => app.list);
const rows = computed(() => Option.getOrNull(AsyncResult.value(list.value))?.species ?? []);
// `AsyncResult.isWaiting(list)` is the loading flag, `AsyncResult.error(list)` the typed failure
</script>
```

The states are `AsyncResult`'s: `Initial(true)` when nothing is cached and the request is on its way,
`Success(data, { waiting: true })` when the cache has data and a request is in flight over it,
`Success(data)` when settled, and `Failure(cause, { previousSuccess })` when the request failed but
the previous data is still in `previousSuccess`. `AsyncResult.value` keeps the screen alive while the
error goes to the error channel.

The read itself is the cache: the atom observes the document and follows its cache subscription, so
a write to any record the document read re-renders exactly the atoms that read it, whoever wrote it.
The request behind it is the `query` effect, run by the atom runtime with `Flamme` provided and a
`Scope` of its own, which is why typed errors arrive in the failure channel and why unmounting the
last reader interrupts the request.

### A fragment atom

```ts
const keyOf = Atom.family((id: number) =>
  Atom.mapResult(list, (data) => data.species.find((row) => row.id === id) ?? null),
);
const cardOf = Atom.family((id: number) => atoms.fragment(SpeciesCard, keyOf(id)));
```

Masking is preserved in both directions. `SpeciesCard$key` carries only the ` $fragments` marker, so
a value the parent did not spread is not assignable, and the atom's value is `SpeciesCard$data`, so
the card cannot read the list's `name` even though both read the same cache record. The read uses
the fragment's own selection and the subscription is at fragment granularity, so a write to an
unrelated record re-renders nobody. `Atom.mapResult` maps the value _inside_ the `AsyncResult`, so a
fragment key says "the row, when the list has one".

### A mutation atom

```vue
<script setup lang="ts">
import { AsyncResult, useAtom } from "@effect/atom-vue";

const [outcome, toggle] = useAtom(() => atoms.mutate(ToggleFavorite), { mode: "promise" });

function onToggle(): void {
  void toggle({
    variables: { id: props.id },
    optimistic: { toggleFavorite: { __typename: "Species", id: props.id, favorite: true } },
  });
}
</script>

<template>
  <button :disabled="AsyncResult.isWaiting(outcome)" @click="onToggle">favourite</button>
</template>
```

`AsyncResult.isWaiting` is the pending flag and `AsyncResult.value(outcome)` is
`{ status: 'confirmed' | 'queued' }`. The optimistic payload is in the cache before the atom
settles, so every query and fragment atom that read the record has already re-rendered.

### A page query

A page's document is the route's contract: `+page.gql` (or `+page.ts`) compiles to the route
record's loader, and the loader runs against the client the atoms share, so the cache holds the read
before the page renders.

```ts
const atoms = createFlammeAtoms(flammeLayer({ url: "/graphql" }));
const { router, dataLoader } = await createFlammeRouter({ client: atoms.client });
```

A component then reads the same document with `atoms.query(Info, { id })`: the atom seeds from
`client.readQuery`, so the loader's request is the page's only request. [Routing](/routing) is the
loader convention.

## Local-first through the seam

`@flamme-graphql/local`'s `LocalFirst` satisfies the package's `FlammeQueue` interface as it is:

```ts
import { createLocalFirst, memoryAdapter } from "@flamme-graphql/local";
import { buildClient, clientLayer } from "@flamme-graphql/effect";

const client = buildClient({ url: "/graphql" });
const local = createLocalFirst({
  client,
  adapter: memoryAdapter(),
  online: () => navigator.onLine,
});
await local.restore();

const atoms = createFlammeAtoms(clientLayer(client, { local }));
```

What the seam guarantees: an **offline write resolves** with `{ status: 'queued' }` rather than
failing, its **optimistic payload is visible** in the atoms immediately because the queue writes it
into the cache they read, and when the queue drains the **confirmed payload is what the atoms
show**. [Local-first](/local-first) is the store behind the queue.

## What an app that uses it writes

The generated artifacts do not change; the wiring does.

| Without the bindings                                          | With them                                                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `createFlamme({ fetch, keys, defaultKeys })`                  | `createFlammeAtoms(flammeLayer({ url, local }))`, and `atoms.client` goes to `createFlammeRouter`. |
| `useQuery(document)` returning `{ data, fetching, errors }`   | `useAtomValue(() => atoms.query(document))` returning an `AsyncResult`.                            |
| A mutation composable whose promise resolves with the payload | `atoms.mutate(document)` written with `useAtom`, resolving with the outcome union.                 |
| `try`/`catch` around a call                                   | `Effect.catchTag` in a program, `AsyncResult.matchWithError` in a component.                       |
| A per-request client on the server                            | `makeRuntime(config)` disposed in a `finally`.                                                     |

The rest is reachable through the service's `client` or `atoms.client`, deliberately unwrapped: the
cache (`client.cache`, `readQuery`, `readFragment`, `subscribeFragment`), pagination, `serialize()`
and `hydrate()` (`hydrate` is a config option of `flammeLayer`), and the route loaders, which run
against the same client so the cache they write is what the atoms read.

Not wired yet: `createFlammeAtoms` is a browser-side runtime, and `Atom.serializable`,
`Atom.withServerValue` and `Hydration` are not connected to `client.serialize()`/`hydrate()`, so an
atom-rendered page has no server-rendered value.
