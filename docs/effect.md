---
title: "Effect"
---

# Effect

`@flamme/effect` is the seam between Flamme and Effect v4. It has two directions, and an app can use
either without giving up the other:

- **Effect → Flamme.** The Flamme client is a `Context.Service` provided by a `Layer`, and a query,
  a mutation, a subscription and an incremental response are `Effect`s and `Stream`s whose failures
  are tagged errors, whose interruption aborts the request, and whose scopes own what they opened.
  The same layer carries the local-first queue, so a mutation resolves with the queue's outcome
  instead of pretending an offline write reached the server.
- **Flamme → Effect.** A query, a fragment, a mutation and a subscription are atoms over the same
  client, with the natural Effect shape for loading state (`AsyncResult`), so a component that
  already uses `useAtom` gains nothing new to learn: the normalized cache is the source of truth, and
  a write to a record re-renders exactly the atoms that read it.

The worked example (`packages/effect/example`) is the running example on this page: a species list
whose rows are fragment atoms, a favourite button that is a mutation atom, and an offline write the
queue holds and later confirms.

## Install

```bash
# `effect` is a required peer; the atom bindings are a peer of the /vue entry only
pnpm add @flamme/effect effect@4.0.0-rc.115 @effect/atom-vue@4.0.0-rc.115 vue
```

`effect` is a peer dependency pinned to `4.0.0-rc.115`, the newest published version of the Effect 4
line. Install it explicitly: the `latest` dist-tag on npm still points at Effect 3 (`3.22.2` when
this was written), whose API is not this one. Effect 4 replaced `Context.Tag` with `Context.Service`
and `Stream.asyncPush` with `Stream.callback`, and `@flamme/effect` uses the v4 spellings.

`@effect/atom-vue` and `vue` are **optional** peers: only the `/vue` entry point needs them, and the
Effect entry imports neither. Pin the `rc` line for `@effect/atom-vue` too (`4.0.0-rc.115`): its
`latest` dist-tag is an older Effect 4 beta.

::: warning The packages are not published yet
Like every package in this repository, `@flamme/effect` is `"private": true` at version `0.0.0` on
this branch, so the command above does not resolve from a registry. [Getting started](/getting-started)
has the `link:`/`file:` form to use until it is published.
:::

`@flamme/effect` depends on `@flamme/runtime` and nothing else. It does not depend on
`@flamme/local`: the queue enters through one interface this package declares, and `@flamme/local`'s
store satisfies it structurally.

## The app this slots into

Nothing about the layer is Flamme-specific. An app that already composes layers and reads atoms
writes this, and Flamme is the part in the middle:

```ts
// example/src/app.ts — the whole wiring, abridged
import * as Atom from 'effect/unstable/reactivity/Atom';
import { createLocalFirst, memoryAdapter } from '@flamme/local';
import { flammeLayer } from '@flamme/effect';
import { createFlammeAtoms } from '@flamme/effect/vue';
import { SpeciesCard, SpeciesList, ToggleFavorite } from './graphql.js';

export function createApp({ transport, online }) {
  const atoms = createFlammeAtoms(
    flammeLayer({
      transport,
      // the layer builds the client and hands it to the store: one client, one cache
      local: (client) => createLocalFirst({ client, adapter: memoryAdapter(), online, events: null }),
    }),
  );

  const list = atoms.query(SpeciesList);
  const toggle = atoms.mutate(ToggleFavorite);
  const keyOf = Atom.family((id) =>
    Atom.mapResult(list, (data) => data.species.find((row) => row.id === id) ?? null),
  );
  const cardOf = Atom.family((id) => atoms.fragment(SpeciesCard, keyOf(id)));

  return { atoms, list, toggle, cardOf };
}
```

```ts
// example/src/main.ts
const app = createApp({ transport: fixture.transport, online: () => navigator.onLine });
await app.ready; // restores the durable cache and the queue
createVueApp(App).use(app.plugin).mount('#app');
```

A component then reads it with the `@effect/atom-vue` composables it already uses:

```vue
<script setup lang="ts">
import { AsyncResult, useAtom, useAtomValue } from '@effect/atom-vue';
import * as Option from 'effect/Option';

const props = defineProps<{ id: number }>();
const app = useApp();
const card = useAtomValue(() => app.cardOf(props.id));
const [outcome, toggle] = useAtom(() => app.toggle, { mode: 'promise' });

const favorite = computed(() => Option.getOrNull(AsyncResult.value(card.value))?.favorite ?? null);
</script>
```

## From Effect to Flamme

### The service and the layer

```ts
import { Effect } from 'effect';
import { Flamme, flammeLayer } from '@flamme/effect';

const program = Effect.gen(function* () {
  const flamme = yield* Flamme; // { client, queue, query, mutate, prefetch, subscribe, incremental }
  return flamme.client;
});

const layer = flammeLayer({
  url: 'https://api.example/graphql',
  headers: { authorization: `Bearer ${token}` },
});
```

`Flamme` is a `Context.Service`: the class is the context key, and `yield* Flamme` inside `Effect.gen`
yields the service. The service holds the runtime `Client`, the local-first queue (or `null`), and
the operations bound to both; the free functions `query`, `mutate`, `prefetch`, `subscribe` and
`incremental` are the same calls with `Flamme` left in their requirements.

`flammeLayer(config)` builds the HTTP transport from `url`, `headers`, `fetch` and `credentials` (or
takes your own `transport`), creates one client, provides the service, and disposes the client (and
the queue) when the layer's scope closes. `clientLayer(client)` provides the same service over a
client you already own; pass `{ dispose: true }` when the layer should dispose that client too.

| Config field                                                                                  | Effect                                                   |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `url`, `headers`, `fetch`, `credentials`                                                       | The HTTP transport `createFetchTransport` builds.        |
| `transport`                                                                                    | Your own `TransportFn`; the HTTP transport is skipped.   |
| `subscribe`                                                                                    | The subscription transport.                              |
| `cache`, `keys`, `defaultKeys`, `scalars`, `cachePolicy`, `plugins`, `enabled`                 | Passed straight to `createClient`.                       |
| `hydrate`                                                                                      | A `SerializedCache` loaded before anything can read.     |
| `local`                                                                                        | A `FlammeQueue`, or a `(client) => FlammeQueue` factory. |

### A query

```ts
import { Effect } from 'effect';
import { flammeLayer, query } from '@flamme/effect';
import { SpeciesList } from './graphql/SpeciesList.js';

const program = Effect.gen(function* () {
  const result = yield* query(SpeciesList);
  return result.data; // QueryResult<SpeciesList$data>['data']
});

await Effect.runPromise(program.pipe(Effect.provide(flammeLayer({ url: '/graphql' }))));
```

The result is the runtime's `QueryResult`, unchanged: `data`, `errors`, `fetching`, `partial`,
`stale`, `source`, `variables`, `extensions`, `hasNext` and `deferred`. Nothing is collapsed into an
`Option` or reshaped for Effect. `options` carries the request `variables` and an optional `policy`
that overrides the artifact's baked cache policy for that request.

`prefetch(artifact, { variables })` runs the same pipeline and discards the value, which leaves the
payload in the cache for whoever reads it next.

### A mutation

```ts
import { mutate } from '@flamme/effect';
import { ToggleFavorite } from './graphql/ToggleFavorite.js';

const toggle = Effect.gen(function* () {
  const outcome = yield* mutate(ToggleFavorite, {
    variables: { id: 1 },
    optimistic: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
  });
  if (outcome.status === 'queued') return 'saved on this device';
  return outcome.data?.toggleFavorite.favorite === true ? 'favourite' : 'not favourite';
});
```

Variables are required on a mutation. `optimistic` opens the runtime's optimistic layer, which
resolves into the cache when the server confirms it and rolls back when the request fails.

The success value is the outcome union, not a `QueryResult`:

| `outcome.status` | Meaning                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `'confirmed'`    | The server answered; `outcome.data` is the payload, and it is in the cache.                 |
| `'queued'`       | A local-first queue owns the write; `outcome.id` names the entry. It is durable, not lost.  |

A queued mutation is a success, because from the app's point of view the write happened. A mutation
the server **rejected with a GraphQL error** is a failure, `FlammeParkedError`, carrying the queue
entry's `id` so the app can offer retry or discard.

### A subscription

```ts
import { Effect, Stream } from 'effect';
import { subscribe } from '@flamme/effect';
import { SpeciesToggled } from './graphql/SpeciesToggled.js';

const program = subscribe(SpeciesToggled).pipe(
  Stream.take(3),
  Stream.runForEach((data) => Effect.sync(() => console.log(data.favouriteChanged))),
);
```

The stream emits the document's **data**, one element per payload, read through the cache and masked
exactly as the atom layer reads it. The stream's scope owns the transport: `Stream.take`, an
interruption, or the end of the run closes the subscription, and a transport failure fails the stream
with `FlammeSubscriptionError`.

A document with `@defer`/`@stream` has `incremental` for its frames:

```ts
import { incremental } from '@flamme/effect';

const frames = incremental(SpeciesPage, { variables: { id: 1 } }); // one element per patch
```

### Interruption, scopes and retry

Interruption is Effect's, and it reaches the wire: every request runs inside `Effect.tryPromise`, so
the `AbortSignal` Effect aborts on interruption is the one the client's request carries.

```ts
import { Effect, Schedule } from 'effect';
import { query } from '@flamme/effect';

// the request is aborted through the client's AbortSignal when the timeout fires
const patient = query(SpeciesList).pipe(Effect.timeoutOption('2 seconds'));

// retry with jittered exponential backoff, or exactly three times
const resilient = query(SpeciesList).pipe(
  Effect.retry(Schedule.jittered(Schedule.exponential('50 millis'))),
);
const bounded = query(SpeciesList).pipe(Effect.retry(Schedule.recurs(3)));
```

Two kinds of interruption are worth telling apart:

- **A request** (query, subscription, incremental) is aborted: the transport sees the abort and the
  fiber stops.
- **A queued mutation** is not cancellable, on purpose. The queue wrote it durably before the effect
  resolved; interrupting the effect stops the caller waiting, and the write still lands later. That
  is the local-first contract, not a leak.

### Server: one `ManagedRuntime` per request

```ts
import { makeRuntime } from '@flamme/effect';

const runtime = makeRuntime({ url: 'https://api.example/graphql', headers: { authorization } });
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

## From Flamme to Effect

`@flamme/effect/vue` builds atoms over the same client. One client per app:

```ts
import { flammeLayer } from '@flamme/effect';
import { createFlammeAtoms, flammeAtomsPlugin } from '@flamme/effect/vue';

const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }));
app.use(flammeAtomsPlugin(atoms)); // provides the registry and the client to `useAtom`/`useAtomValue`
```

`createFlammeAtoms` builds the layer eagerly, so `atoms.client` exists before the first render and the
router's loaders can be bound to the same client in `main.ts`; `atoms.dispose()` (what the plugin runs
at unmount) closes the layer's scope, which disposes the client, the queue and every atom's scope.

The surface is small, and every value is the natural Effect shape:

| Member                                        | Value                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `atoms.query(artifact, variables?, options?)` | `Atom<AsyncResult<Data, FlammeError>>`                                                 |
| `atoms.fragment(artifact, key)`               | `Atom<AsyncResult<FragmentData, FlammeError>>`                                         |
| `atoms.mutate(artifact)`                      | `AtomResultFn<{ variables, optimistic? }, MutationResult, FlammeError>`                |
| `atoms.subscribe(artifact, variables?)`       | `Atom<AsyncResult<Data, FlammeError \| NoSuchElementError>>`                           |
| `atoms.meta(atom)`                            | `Atom<FlammeAtomMeta>`: `partial`, `stale`, `source`, `errors`, `hasNext`, `deferred`  |
| `atoms.refetch(atom)`                         | Re-runs the query atom's request with `NetworkOnly`.                                    |

`atoms.query(artifact, variables?, { policy, enabled })`: `policy` overrides the artifact's baked
cache policy for this atom's requests, and `enabled: false` reads the cache and never sends. A
refetch forces the network for that one request and then leaves the atom on its own policy again.

Atoms are shared by identity: a query atom by `(artifact, marshalled variables, policy, enabled)`, a
fragment atom by `(artifact, key atom)`, a mutation atom by artifact, a subscription atom by
`(artifact, variables)`. Two components asking for the same document get one atom, one store and one
request.

::: tip Build atoms where you keep state
`useAtomValue(() => …)` re-runs its factory on every render, so the factory must return the *same*
atom each time. Module scope and a component's `setup` both do; `atoms.query`, `atoms.mutate` and the
families are shared anyway, which is why `atoms.query(SpeciesList)` inline is fine while a hand-built
atom is not.
:::

### A query atom

```vue
<script setup lang="ts">
import { AsyncResult, useAtomValue } from '@effect/atom-vue';
import * as Option from 'effect/Option';

const list = useAtomValue(() => app.list);
const rows = computed(() => Option.getOrNull(AsyncResult.value(list.value))?.species ?? []);
</script>

<template>
  <p v-if="AsyncResult.isWaiting(list)">loading…</p>
  <p v-else-if="AsyncResult.isFailure(list)">{{ AsyncResult.error(list) }}</p>
  <ul>
    <li v-for="row in rows" :key="row.id">{{ row.name }}</li>
  </ul>
</template>
```

The states are `AsyncResult`'s, and nothing else:

| State                                 | When                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Initial(true)`                       | Nothing in the cache yet, and the request is on its way.                                                                                 |
| `Success(data, { waiting: true })`    | The cache has data and a request is in flight over it: keep rendering the data.                                                          |
| `Success(data)`                       | Settled.                                                                                                                                 |
| `Failure(cause, { previousSuccess })` | The request failed; the previous data is still in `previousSuccess`, so `AsyncResult.value` keeps the screen alive while the error goes to the error channel. |

The read itself is the cache: the atom observes the document and follows its cache subscription, so a
write to any record the document read re-renders exactly the atoms that read it, whoever wrote it (a
loader, a mutation atom, the queue, another tab's `hydrate`). The request behind it is the `query`
effect, run by the atom runtime with `Flamme` provided and a `Scope` of its own, which is why typed
errors arrive in the failure channel and why unmounting the last reader interrupts the request.

Reads that are not data live one derived atom away, because `AsyncResult` has no room for them and
none of them is a loading state:

```ts
const meta = useAtomValue(() => atoms.meta(list));
// { partial, stale, source, errors, hasNext, deferred, variables }
```

### A fragment atom

A fragment atom takes the generated `$key` a parent hands down and yields the fragment's `$data`:

```ts
// example/src/app.ts
const keyOf = Atom.family((id: number) =>
  Atom.mapResult(list, (data) => data.species.find((row) => row.id === id) ?? null),
);
const cardOf = Atom.family((id: number) => atoms.fragment(SpeciesCard, keyOf(id)));
```

```vue
<script setup lang="ts">
const props = defineProps<{ id: number }>();
const card = useAtomValue(() => app.cardOf(props.id)); // AsyncResult<SpeciesCard$data, FlammeError>
</script>
```

Masking is preserved in both directions. `SpeciesCard$key` carries only the ` $fragments` marker, so
a value the parent did not spread (its own `$unmasked` object, a hand-built record) is not assignable,
and the atom's value is `SpeciesCard$data`, so the card cannot read the list's `name` even though both
read the same cache record. At runtime the read goes through the fragment's own selection, and the
subscription is at fragment granularity: a write to an unrelated record re-renders nobody.

`Atom.mapResult` is how a parent value is derived from a query atom: it maps the value *inside* the
`AsyncResult`, so a fragment key says "the row, when the list has one". A fragment key may also be a
plain `$key`, `null`, or nothing at all, which is what a nullable prop needs.

### A mutation atom

A mutation is an action, so it is an `AtomResultFn` built with the runtime's `fn`: writing it runs the
same mutation through Effect, and its value is the `AsyncResult` of that run.

```ts
// the atom the example's button writes: `atoms.mutate` is shared per artifact
const [outcome, toggle] = useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' });
const atoms = useFlammeAtoms(); // or an atom client the app built itself, like the example
```

function onToggle(): void {
  void toggle({
    variables: { id: props.id },
    optimistic: { toggleFavorite: { __typename: 'Species', id: props.id, favorite: true } },
  });
}
</script>

<template>
  <button :disabled="AsyncResult.isWaiting(outcome)" @click="onToggle">favourite</button>
</template>
```

`AsyncResult.isWaiting` is the pending flag, `AsyncResult.value(outcome)` is
`{ status: 'confirmed' | 'queued' }`, a `FlammeParkedError` is the failure, and writing
`Atom.Interrupt` interrupts the run (which aborts the request). The optimistic payload is in the cache
before the atom settles, so every query and fragment atom that read the record has already
re-rendered.

### A subscription atom

```ts
const favourite = useAtomValue(() => atoms.subscribe(FavouriteChanged));
```

`atoms.subscribe` is the `Stream` above exposed as an atom: its current payload is the value, and
unmounting the component interrupts the stream, which closes the transport.

## Local-first through the seam

The queue enters as one interface, `FlammeQueue`:

```ts
export interface FlammeQueue {
  mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    options: { variables: Variables; optimistic?: Variables },
  ): Promise<FlammeQueueOutcome<TData>>;
  readonly dispose?: () => void;
}
```

`@flamme/local`'s `LocalFirst` satisfies it as it is, so there is no adapter and no dependency:

```ts
import { createLocalFirst, memoryAdapter } from '@flamme/local';
import { buildClient, clientLayer } from '@flamme/effect';

const client = buildClient({ url: '/graphql' });
const local = createLocalFirst({ client, adapter: memoryAdapter(), online: () => navigator.onLine });
await local.restore();

const atoms = createFlammeAtoms(clientLayer(client, { local }));
```

What the seam guarantees, and what the example's end-to-end test proves:

- an **offline write resolves** through the Effect path with `{ status: 'queued' }`; it is not an
  error, and it is not lost;
- its **optimistic payload is visible** in the query and fragment atoms immediately, because the queue
  writes it into the cache the atoms read;
- the **queue's outcome is in the atom**: a component renders `outcome.status`, and the store's own
  status (`pending`, `online`, `error`) however it likes; the example mirrors that status into an atom
  of its own;
- when the queue drains, the **confirmed payload is what the atoms show**, with no refetch and no
  invalidation key.

## Errors

Every failure is a `Data.TaggedError`, so `Effect.catchTag`/`catchTags` and
`AsyncResult.matchWithError` select it by name. `toFlammeError` is the mapping, and a value that is
already one of these passes through unchanged.

| Tag                       | The runtime reported                                                          |
| ------------------------- | ----------------------------------------------------------------------------- |
| `FlammeTransportError`    | `NetworkError` (FLM3001): the transport rejected                              |
| `FlammeHttpError`         | `HttpError` (FLM3002): a non-2xx response; carries `status` and `body`        |
| `FlammeGraphQLHttpError`  | `GraphQLHttpError` (FLM3003): 2xx with a body that is not a GraphQL response  |
| `FlammeGraphQLError`      | an error list with no data; carries `errors`                                  |
| `FlammeCacheMissError`    | a `CacheOnly` read with no data (the runtime's `CACHE_MISS`)                  |
| `FlammeDisposedError`     | `ClientDisposedError` (FLM4006)                                               |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (FLM3004)                                        |
| `FlammeParkedError`       | the local-first queue parked the mutation; carries the entry's `id`           |
| `FlammeFragmentError`     | a fragment atom was read from a value with no spread for that fragment        |
| `FlammeRuntimeFailure`    | any other runtime error; carries `code` and `hint`                            |
| `FlammeUnknownError`      | a thrown value outside the taxonomy; carries `cause`                          |

## The example app

`packages/effect/example` is a real Vue app: three documents, a fixture transport, a list, per-row
fragment cards, and an offline favourite button.

| File                             | What it shows                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| `src/graphql.ts`                 | The three documents in the compiler's shape (a real app imports generated ones).      |
| `src/fixture.ts`                 | The `TransportFn`, with `setOnline` and `setFailing` switches.                        |
| `src/app.ts`                     | The layer, the atom client, the store, the families, and the queue-status atom.       |
| `src/App.vue`                    | The query atom and the sync banner.                                                   |
| `src/components/SpeciesCard.vue` | The fragment atom and the mutation atom, with the optimistic write.                   |
| `src/main.ts`                    | The browser entry.                                                                    |

```bash
# from packages/effect: serve the example against its fixture endpoint
pnpm exec vite --config example/vite.config.ts example
# and the tests that drive it end to end
pnpm exec vitest run --root ../.. --project effect test/example
```

Swapping the fixture for a real endpoint is one line:
`createApp({ transport: createFetchTransport({ url: '/graphql' }) })`.

## What is not covered yet

- **SSR and hydration**: `createFlammeAtoms` is a browser-side runtime. `Atom.serializable`,
  `Atom.withServerValue` and `Hydration` are not wired to `client.serialize()`/`hydrate()` yet, so an
  atom-rendered page has no server-rendered value. The Effect side does have the server path:
  `makeRuntime`, and `hydrate` on the layer's config.
- **Pagination**: `loadNextPage`/`loadPreviousPage` live on `@flamme/vue`'s `useQuery`. The atom
  surface has `atoms.refetch(atom)` but no cursor arrows; a paginated page should render
  `useQuery`/`useRouteQuery` and let the atoms render everything else. `client.readConnection` and
  `client.fetchNextPage` are reachable through `atoms.client`.
- **`Schema` decoding**: the generated artifact types are the source of truth, and the `decodeResult`
  and `decodeVariables` helpers this package used to ship are gone: decode at the boundary with
  `Schema.decodeUnknownEffect` and pass the result on.

## What is deliberately not wrapped

Everything else is reachable through the service's `client` (`const flamme = yield* Flamme`) or
`atoms.client`:

- **The cache**: `client.cache`, `readQuery`, `readFragment` and `subscribeFragment`. They are
  synchronous, mutable and framework-free on purpose; an `Effect` or atom wrapper would add ceremony
  without a guarantee. The fragment atom is the one wrapper that earns its place, because masking is
  a type-level contract.
- **Pagination**: `client.fetchNextPage` and `client.fetchPreviousPage`, whose cursor arithmetic and
  page cache live in the runtime.
- **`serialize()` and `hydrate()`**: `hydrate` is a config option of `flammeLayer`
  (`hydrate: snapshot`), and `serialize()` is a `client` call.
- **Route loaders**: `@flamme/router`'s loaders run against the same client, so the cache they write
  is what the atoms read. One request.

## Related pages

- [Core concepts](/concepts) for the client, the cache and the document pipeline this package wraps.
- [Cache](/cache) for the layer stack a mutation writes into.
- [Local-first](/local-first) for the store behind the queue.
- [Errors](/errors) for the runtime error classes behind each tag.
- [Server rendering](/ssr) for the per-request client and `serialize()`/`hydrate()`.
- [Routing and route loaders](/routing) for the loaders that share the atoms' client.
