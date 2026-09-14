---
title: "Effect"
---

# Effect

`@flamme/effect` is the Effect-native way to use Flamme. A query, a mutation, a subscription and the
frames of an incremental response become `Effect`s and `Stream`s, every failure becomes a tagged
error `Effect.catchTag` can select, the client is provided through a `Layer`, and interrupting a
fiber aborts the request in flight. The same client also drives a Vue app through atoms
(`@flamme/effect/vue`), with the page's query declared in a document and the router's own loader doing
the fetching. The two surfaces run over one `Client` and share its cache, its in-flight table and its
request count.

## Install

```bash
# `effect` is a required peer; the atom bindings are a peer of the /vue entry only
pnpm add @flamme/effect effect@4.0.0-rc.115 @effect/atom-vue@4.0.0-rc.115 vue vue-router
```

`effect` is a peer dependency pinned to `4.0.0-rc.115`, the newest published version of the Effect 4
line. Install it explicitly: the `latest` dist-tag on npm still points at Effect 3 (`3.22.2` when
this was written), whose API is not this one. Effect 4 replaced `Context.Tag` with `Context.Service`
and `Stream.asyncPush` with `Stream.callback`, and `@flamme/effect` uses the v4 spellings. Nothing in
the package adds a dependency to `@flamme/runtime`.

`@effect/atom-vue`, `vue` and `vue-router` are **optional** peers: only the `/vue` entry point needs
them, and the server entry imports none of them. Pin the `rc` line for `@effect/atom-vue` too
(`4.0.0-rc.115`): its `latest` dist-tag is an older Effect 4 beta (`4.0.0-beta.107`, whose peer is
`effect@^4.0.0-beta.107`).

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
`Effect.tryPromise` thunk, and a stream's scope closes its subscription. A mutation is aborted
through the same signal: the thunk's signal is threaded into `client.mutate`, so interrupting the
fiber cancels the request and rolls the optimistic layer back.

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

## In a Vue app: atoms and page queries

The surface above is for a program with no component tree. A Vue app wants the other half: the same
client, driven by `useAtom` from `@effect/atom-vue`, with the page's query declared in `+page.gql` and
the router's own loader doing the fetching.

| You are writing | Use |
| --- | --- |
| a server, a worker, a script, an Effect service | the `Effect`s and `Stream`s above |
| a component that renders a document | atoms from `@flamme/effect/vue`, read with `useAtom` and `useAtomValue` |

Both run over one `Client`, so a page's loader and the atoms that render its data share the cache,
the in-flight table and the request count.

The core atom API is not a package of its own: it lives in `effect` as `effect/unstable/reactivity`,
and `@effect/atom-vue` re-exports it as `Atom`, `AtomRegistry` and `AsyncResult`.

### `main.ts`: one client for the loaders and the atoms

```ts
import { DataLoaderPlugin } from '@flamme/router'
import { createFlammeRouter } from '@flamme/router/auto'
import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'

import { flammeLayer } from '@flamme/effect'
import { createFlammeAtoms, flammeAtomsPlugin } from '@flamme/effect/vue'

import App from './pages/+layout.vue'

// the layer is built here, once, so `atoms.client` exists before the router is created
const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }))

const { router, dataLoader } = await createFlammeRouter({
  client: atoms.client, // the same client the atoms read
  history: createWebHistory(),
})

const app = createApp(App)
app.use(DataLoaderPlugin, dataLoader())
app.use(router)
app.use(flammeAtomsPlugin(atoms))
app.mount('#app')
```

`createFlammeAtoms(layer, options?)` is the app's atom client:

| Member | What it is |
| --- | --- |
| `runtime`, `registry` | The managed runtime for the layer and the registry every atom lives in. The registry is created per app; pass your own with `createFlammeAtoms(layer, { registry })`. |
| `client` | The `Client` the layer built, synchronously, so the router can share it. |
| `query(artifact, variables?, { policy, enabled })` | The shared query atom for that document and those variables: `Atom.Writable<AsyncResult<QueryResult<TData>, FlammeError>, void>`. Writing it refetches with `NetworkOnly`. |
| `page(source, route)` | The same atom for a page loader's artifact and the variables it computes from the route. |
| `mutate(artifact)` | `AtomResultFn<{ variables, optimistic? }, QueryResult<TData>, FlammeError>`. |
| `subscribe(artifact, variables?)` | An atom fed by the `subscribe` `Stream`. |
| `fragment(artifact, parentAtom)` | Reads the ` $fragments` entry of the parent record the atom holds. |
| `refetch(atom)` | Sends a `NetworkOnly` request for a query atom. |
| `dispose()` | Runs every atom's finalizers, closes the layer's scope and disposes the client. |

The read selectors are derived, read-only atoms over any query atom: `queryData`, `queryErrors`,
`queryFetching`, `queryPartial`, `queryResult` and `querySelect(atom, (data) => …)`. A mutation atom
has `mutationPending` and `mutationError`.

`flammeAtomsPlugin` provides the app's registry under `@effect/atom-vue`'s own key, which is what makes
`useAtom` in a `<script setup>` block read this app's atoms rather than the package's module-scope
default registry, and exposes the atom client to `useFlammeAtoms()`. It also registers `app.onUnmount`:
every atom's finalizers run, the layer's scope closes, and the client is disposed, aborting whatever is
in flight.

### A page query, from `+page.gql` to an atom

`src/pages/[[id]]/+page.gql` declares the document:

```graphql
query Info($id: Int! = 1) {
  species(id: $id) {
    id
    name
  }
}
```

`flamme generate` writes the artifact (`$flamme/artifacts/Info`) and the route table
(`$flamme/routes`), whose record carries a loader built from that document.
`createFlammeRouter` materialises that loader into the record's `meta.loaders`, and
`DataLoaderPlugin` runs it **during navigation**, so the request is already in flight before the
page renders.

The page then reads the same document through an atom:

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, queryFetching, usePageAtom } from '@flamme/effect/vue'

// no argument: the loader is the one this route's record carries
const page = usePageAtom()
const data = useAtomValue(() => queryData(page()))
const fetching = useAtomValue(() => queryFetching(page()))
</script>

<template>
  <p v-if="fetching && data === null">Loading…</p>
  <h1 v-else>{{ data?.species?.name }}</h1>
</template>
```

**One request.** `usePageAtom()` resolves the loader the route record carries for the component it
is called from: vue-router's `matchedRouteKey` provides the record that renders the calling
component, so a page and a route group nested inside it each read their own document, and a
component outside a `<RouterView>` falls back to the deepest matched record whose `meta.flamme` is
`'page'` (`meta.pageLoaders` before `meta.loaders`, layouts skipped). It takes that loader's
artifact and the variables it computes from the route, and returns the shared query atom for that
pair. The atom is keyed by the
artifact's hash and the *marshalled* variables, so `{ id: '1' }`, `{ id: 1 }` and a variable left to
its document default are one atom. It seeds synchronously from `client.readQuery` (the cache entry the
loader wrote) and its own request is a `CacheOrNetwork` read the cache answers without a round trip.
Two components reading the same page atom share one store, one cache subscription and one request; a
param change selects the atom for the new variables, which the loader's next navigation fills. The
package's own test mounts the real router over a counting transport and asserts the count: one request
for one page render, no second request for a second reader of the same atom, and the loader's own
request for a param change.

`usePageAtom()` takes its data type from a declaration the app owns, one line next to the generated
routes:

```ts
declare module '@flamme/effect/vue' {
  interface FlammePageRegistry {
    readonly '[[id]]': SpeciesData
  }
}
```

A page that prefers to name its loader passes one, and the types are inferred from it:
`usePageAtom(loaders.info)`.

### A mutation, and who re-renders

```vue
<script setup lang="ts">
import { useAtom, useAtomValue } from '@effect/atom-vue'
import { mutationPending, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
const [result, setFavorite] = useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' })
const pending = useAtomValue(() => mutationPending(atoms.mutate(ToggleFavorite)))

async function toggle(id: number) {
  // the optional `optimistic` member is the payload the response is expected to carry: the runtime
  // writes it into an optimistic layer first and rolls it back when the request fails
  await setFavorite({
    variables: { id },
    optimistic: { toggleFavorite: { id, favorite: true } },
  })
}
</script>
```

The write runs through the Effect service (`mutate`, the same function a Node program calls), so the
atom's value is the `AsyncResult` of that run and `AsyncResult.isWaiting` is the pending flag. The
runtime's mutation plugin writes the response into the cache, so every query and fragment atom that
read a record the mutation touched re-renders on its own: no invalidation keys, no refetch call.
`useAtom(..., { mode: 'promise' })` is what turns the atom into the write function and a ref of its
`AsyncResult`.

### Fragments re-render only their own readers

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, querySelect, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
// the parent record the fragment reads, straight off the query atom's own value
const record = querySelect(atoms.query(Info, { id }), (data) => data?.species ?? null)
const badge = atoms.fragment(SpriteInfo, record)
const sprite = useAtomValue(() => queryData(badge))
</script>
```

`atoms.fragment` performs the same ` $fragments` lookup `useFragment` does, subscribes at fragment
granularity, and re-reads only when the reference's record or variables change. A write to a field
the parent's document does not select re-renders the fragment's readers and nobody else.

### Subscriptions

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
const spawned = useAtomValue(() => queryData(atoms.subscribe(SpeciesSpawned)))
</script>
```

`atoms.subscribe` is `subscribe`'s `Stream` exposed as an atom: unmounting the component interrupts
the stream, which closes the transport.

### What does not work yet

- **SSR and hydration**: `createFlammeAtoms` is a browser-side runtime. `Atom.serializable`,
  `Atom.withServerValue` and `Hydration` are not wired to `client.serialize()`/`hydrate()`, so an
  atom-rendered page has no server-rendered value yet.
- **Pagination**: `loadNextPage`/`loadPreviousPage` live on `useQuery`'s handle. The atom surface has
  `atoms.refetch(atom)` (or writing the atom) but no cursor arrows; a paginated page should render
  `useRouteQuery`/`usePageQuery` and let the atoms render everything else.
- **The page registry is a hand-written line.** `usePageAtom()` types its data from
  `FlammePageRegistry`, an interface this package declares and the app augments by hand (the one-line
  block above). The generated `$flamme/routes` module already augments `@flamme/router/auto`'s
  `FlammeGeneratedRoutes` with exactly that value, so the line is a generation change away from
  disappearing.
- **Optimistic writes through an atom** are typed (`{ variables, optimistic }`) but untested here.
- **`@flamme/local`** has no atom integration: the atoms read the same client, so a local store's
  writes still reach them, but there is no queue-status atom.

## What is deliberately not wrapped

Everything else is reachable through the service's `client`:

- **The cache**: `client.cache`, `readQuery`, `readFragment` and `subscribeFragment`. They are
  synchronous, mutable and framework-free on purpose; an `Effect` wrapper would add ceremony without
  a guarantee.
- **Pagination**: `client.fetchNextPage` and `client.fetchPreviousPage`, whose cursor arithmetic and
  page cache live in the runtime.
- **`serialize()` and `hydrate()`**: `hydrate` is a config option of `flammeLayer`
  (`hydrate: snapshot`), and `serialize()` is a `client` call.
- **Mutations outside the shape `mutate` covers**: `client.mutate` directly, with the runtime's own
  `MutationOptions`. The wrapped call threads the fiber's signal, so interruption already works there.
- **Vue reactivity**: the composables of `@flamme/vue`, or the atoms of `@flamme/effect/vue` above,
  which are the same client with `useAtom` on top.

## Related pages

- [Core concepts](/concepts) for the client, the cache and the document pipeline this package wraps.
- [Cache](/cache) for the layer stack `mutate` writes into.
- [Errors](/errors) for the runtime error classes behind each tag and the `FLM4013`/`FLM4014` wiring
  errors of the atom client.
- [Server rendering](/ssr) for the per-request client and `serialize()`/`hydrate()`.
- [Routing and route loaders](/routing) for the `meta.loaders` the page atom reads.
