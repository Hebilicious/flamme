---
title: "Effect"
description: "Integrate Flamme with Effect v4 via Context.Service layers, typed Data.TaggedError operations, and reactive @effect/atom-vue atoms."
group: "Guides"
order: 5
slug: "effect"
---

# Effect

`@flamme-graphql/effect` integrates Flamme with Effect v4 in both directions:

- **Effect programs:** Provide the Flamme client as a `Context.Service` via a `Layer`, run queries, mutations, subscriptions, and `@defer` streams as `Effect`s and `Stream`s with typed `Data.TaggedError` failures and automatic request cancellation on fiber interruption.
- **Vue atoms (`@flamme-graphql/effect/vue`):** Consume the exact same client and normalized cache through `@effect/atom-vue` atoms and `AsyncResult`, with full fragment masking intact.

## Installation

```bash
pnpm add @flamme-graphql/effect effect@4.0.0-rc.115 @effect/atom-vue@4.0.0-rc.115 vue
```

Pin `effect` to the Effect v4 line (`4.0.0-rc.115`; npm's `latest` tag still points to Effect v3, which has a different API). `@effect/atom-vue` and `vue` are optional peers required only if you import `@flamme-graphql/effect/vue`.

::: warning Pre-release packages
Packages in this repository are currently workspace-local (`0.0.0`). See [Getting started](/getting-started) for `link:` / `file:` installation instructions.
:::

## Service and layers

`Flamme` is an Effect `Context.Service` holding the runtime `client`, optional local-first `queue`, and bound operations (`query`, `mutate`, `prefetch`, `subscribe`, `incremental`).

Build a managed layer with `flammeLayer(config)` (which disposes the client automatically when the layer scope closes), or wrap an existing client with `clientLayer(client)` (pass `{ dispose: true }` if the layer should own disposal):

```ts
import { Effect } from "effect";
import { Flamme, flammeLayer } from "@flamme-graphql/effect";

const program = Effect.gen(function* () {
  const flamme = yield* Flamme;
  return flamme.client;
});

const layer = flammeLayer({
  url: "https://api.example/graphql",
  headers: { authorization },
});
```

| Option                                                                         | Behavior                                                       |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `url`, `headers`, `fetch`, `credentials`                                       | Passed to `createFetchTransport` to build the HTTP transport.  |
| `transport`                                                                    | Custom `TransportFn` (skips the default HTTP transport).       |
| `subscribe`                                                                    | Subscription transport function.                               |
| `cache`, `keys`, `defaultKeys`, `scalars`, `cachePolicy`, `plugins`, `enabled` | Forwarded directly to `createClient`.                          |
| `hydrate`                                                                      | `SerializedCache` snapshot loaded before the first read.       |
| `local`                                                                        | A `FlammeQueue` instance or `(client) => FlammeQueue` factory. |

## Queries

Use `query()` for typed `Effect` queries and `prefetch()` when you only want to warm the cache:

```ts
import { Effect } from "effect";
import { flammeLayer, query } from "@flamme-graphql/effect";
import { SpeciesList } from "./graphql/SpeciesList.js";

const program = Effect.gen(function* () {
  const result = yield* query(SpeciesList);
  return result.data;
});

await Effect.runPromise(program.pipe(Effect.provide(flammeLayer({ url: "/graphql" }))));
```

`query(artifact, options?)` returns Flamme's standard `QueryResult` (`data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, `extensions`, `hasNext`, `deferred`). Pass `{ variables, policy }` to provide variables or override the artifact's cache policy.

```proof
id: effect-program-runs-a-query
claim: Running a query as an Effect program returns the same data as a direct client read.
check: effect-program-runs-a-query
expected: Providing the app's client layer yields the same page title as reading directly, with 1 transport request.
```

When provided with `clientLayer(atoms.client)`, Effect programs share the exact normalized cache your Vue components read: anything already fetched by a route loader hits the cache with zero requests.

## Mutations

`mutate()` requires `variables` and optionally accepts an `optimistic` payload:

```ts
import { Effect } from "effect";
import { mutate } from "@flamme-graphql/effect";
import { ToggleFavorite } from "./graphql/ToggleFavorite.js";

const toggle = Effect.gen(function* () {
  const outcome = yield* mutate(ToggleFavorite, {
    variables: { id: 1 },
    optimistic: {
      toggleFavorite: { __typename: "Species", id: 1, favorite: true },
    },
  });

  if (outcome.status === "queued") {
    return "saved on this device";
  }
  return outcome.data?.toggleFavorite.favorite ? "favorite" : "not favorite";
});
```

`mutate()` resolves with a discriminated outcome union:

| `outcome.status` | Meaning                                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| `'confirmed'`    | Server responded; `outcome.data` is in the cache.                              |
| `'queued'`       | Local-first queue saved the write durably (`outcome.id` identifies the entry). |

A queued offline write succeeds because the write is durably captured. If the server rejects a queued mutation, the effect fails with `FlammeParkedError` carrying the entry's `id` so you can offer retry or discard.

## Subscriptions and `@defer` streams

- `subscribe(artifact, options?)` returns a `Stream` emitting each masked subscription payload read through the cache. Ending or interrupting the stream (for example via `Stream.take`) closes the underlying transport cleanly; transport failures produce `FlammeSubscriptionError`.
- `incremental(artifact, options?)` returns a `Stream` emitting each patch of a `@defer` or `@stream` document.

```ts
import { Effect, Stream } from "effect";
import { subscribe } from "@flamme-graphql/effect";
import { SpeciesToggled } from "./graphql/SpeciesToggled.js";

const program = subscribe(SpeciesToggled).pipe(
  Stream.take(3),
  Stream.runForEach((data) => Effect.sync(() => console.log(data.favouriteChanged))),
);
```

## Pagination

Cursor arithmetic and page caching stay on `flamme.client`, accessed directly through the `Flamme` service:

```ts
const flamme = yield * Flamme;
const page = flamme.client.readConnection(SpeciesList, { first: 1 });
yield *
  Effect.tryPromise(() =>
    flamme.client.fetchNextPage(SpeciesList, {
      first: 1,
      after: page.pageInfo.endCursor,
    }),
  );
```

## Interruption, timeouts, and retries

Every query, subscription, and incremental request forwards Effect's interruption signal to the transport's `AbortSignal`, so standard Effect combinators work out of the box:

```ts
import { Effect, Schedule } from "effect";
import { query } from "@flamme-graphql/effect";

const withTimeout = query(SpeciesList).pipe(Effect.timeoutOption("2 seconds"));

const withBackoff = query(SpeciesList).pipe(
  Effect.retry(Schedule.jittered(Schedule.exponential("50 millis"))),
);

const bounded = query(SpeciesList).pipe(Effect.retry(Schedule.recurs(3)));
```

Queued local-first mutations are intentionally not cancelled when the calling fiber is interrupted: once durably written to the queue, interrupting only stops the caller from waiting while the queue still delivers the write later.

## Tagged errors

All failures map to `Data.TaggedError` classes via `toFlammeError`, so you can match them with `Effect.catchTag` / `Effect.catchTags` or `AsyncResult.matchWithError`:

```ts
const recovered = query(SpeciesList).pipe(
  Effect.catchTag("FlammeHttpError", (e) => Effect.succeed(e.status)),
);
```

| Error tag                 | Cause                                                                   |
| ------------------------- | ----------------------------------------------------------------------- |
| `FlammeTransportError`    | `NetworkError` (`FLM3001`): transport rejected                          |
| `FlammeHttpError`         | `HttpError` (`FLM3002`): non-2xx HTTP status (carries `status`, `body`) |
| `FlammeGraphQLHttpError`  | `GraphQLHttpError` (`FLM3003`): 2xx response with invalid GraphQL JSON  |
| `FlammeGraphQLError`      | GraphQL error list with no data (carries `errors`)                      |
| `FlammeCacheMissError`    | `CacheOnly` read missed the cache                                       |
| `FlammeDisposedError`     | `ClientDisposedError` (`FLM4006`)                                       |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (`FLM3004`)                                |
| `FlammeParkedError`       | Local-first queue parked a mutation (carries `id`)                      |
| `FlammeFragmentError`     | Fragment read on an object missing that fragment spread                 |
| `FlammeRuntimeFailure`    | Other runtime errors (carries `code`, `hint`)                           |
| `FlammeUnknownError`      | Untyped thrown value (carries `cause`)                                  |

## Server rendering (`ManagedRuntime`)

Create one `ManagedRuntime` per SSR request with `makeRuntime(config)` (or `makeClientRuntime(client)` if you already built a client) and dispose it in `finally`:

```ts
import { Effect } from "effect";
import { makeRuntime, query } from "@flamme-graphql/effect";
import { SpeciesList } from "./graphql/SpeciesList.js";

const runtime = makeRuntime({
  url: "https://api.example/graphql",
  headers: { authorization },
});

try {
  return await runtime.runPromise(
    Effect.gen(function* () {
      const result = yield* query(SpeciesList);
      return render(result.data);
    }),
  );
} finally {
  await runtime.dispose();
}
```

## Vue atoms (`@flamme-graphql/effect/vue`)

Build one atom client per Vue app with `createFlammeAtoms` and install it via `flammeAtomsPlugin(atoms)`. Inside components, call `useFlammeAtoms()` to access the injected atom client, or import your shared `atoms` instance directly.

```ts:src/main.ts
import { flammeLayer } from '@flamme-graphql/effect';
import { createFlammeAtoms, flammeAtomsPlugin } from '@flamme-graphql/effect/vue';
import { createFlammeRouter } from '@flamme-graphql/router/auto';

const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }));
const { router, dataLoader } = await createFlammeRouter({ client: atoms.client });

app.use(flammeAtomsPlugin(atoms));
```

`createFlammeAtoms` builds the layer eagerly so `atoms.client` is immediately ready to pass to `createFlammeRouter`. Unmounting the Vue app disposes the registry, layer scope, client, and local-first queue automatically.

| Method                                        | Return type / behavior                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `atoms.query(artifact, variables?, options?)` | `Atom<AsyncResult<Data, FlammeError>>` (supports `{ policy, enabled }`)                             |
| `atoms.fragment(artifact, key)`               | `Atom<AsyncResult<FragmentData, FlammeError>>`                                                      |
| `atoms.mutate(artifact)`                      | `AtomResultFn<{ variables, optimistic? }, MutationResult, FlammeError>`                             |
| `atoms.subscribe(artifact, variables?)`       | `Atom<AsyncResult<Data, FlammeError \| NoSuchElementError>>`                                        |
| `atoms.meta(atom)`                            | `Atom<FlammeAtomMeta>` (`partial`, `stale`, `source`, `errors`, `hasNext`, `deferred`, `variables`) |
| `atoms.refetch(atom)`                         | Re-runs the query atom with `NetworkOnly` while keeping current data visible                        |

Atoms are deduplicated by `(artifact, variables)`, so multiple components reading the same query share one atom and one network request.

::: tip Keep atom identity stable
`useAtomValue(() => ...)` re-evaluates its getter on render, so return the same atom reference each time. Calling `atoms.query(...)` or `atoms.mutate(...)` inline is safe because Flamme caches those atom instances internally; hand-derived atoms should be created at module scope, inside `setup()`, or via `Atom.family`.
:::

### Reading queries, fragments, and mutations

```vue:src/components/SpeciesList.vue
<script setup lang="ts">
import { AsyncResult, useAtomValue } from '@effect/atom-vue';
import { useFlammeAtoms } from '@flamme-graphql/effect/vue';
import * as Option from 'effect/Option';
import { computed } from 'vue';
import { SpeciesList } from '$flamme';

const atoms = useFlammeAtoms();
const list = useAtomValue(() => atoms.query(SpeciesList));
const rows = computed(() => Option.getOrNull(AsyncResult.value(list.value))?.species ?? []);
</script>
```

`AsyncResult` expresses loading and stale-while-revalidate states cleanly (`Initial(true)`, `Success(data, { waiting: true })`, `Success(data)`, `Failure(cause, { previousSuccess })`), while staying subscribed to the normalized cache so any write updates every affected atom.

Use `Atom.family` and `Atom.mapResult` for masked fragment atoms:

```ts
const keyOf = Atom.family((id: number) =>
  Atom.mapResult(list, (data) => data.species.find((row) => row.id === id) ?? null),
);
const cardOf = Atom.family((id: number) => atoms.fragment(SpeciesCard, keyOf(id)));
```

Run mutations with `useAtom` in promise mode:

```vue:src/components/FavoriteButton.vue
<script setup lang="ts">
import { AsyncResult, useAtom } from '@effect/atom-vue';
import { useFlammeAtoms } from '@flamme-graphql/effect/vue';
import { ToggleFavorite } from '$flamme';

const props = defineProps<{ readonly id: number }>();
const atoms = useFlammeAtoms();
const [outcome, toggle] = useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' });

function onToggle(): void {
  void toggle({
    variables: { id: props.id },
    optimistic: {
      toggleFavorite: { __typename: 'Species', id: props.id, favorite: true },
    },
  });
}
</script>

<template>
  <button :disabled="AsyncResult.isWaiting(outcome)" @click="onToggle">Favorite</button>
</template>
```

When using file-based routes (`+page.gql`), bind `createFlammeRouter({ client: atoms.client })` so route loaders populate the same cache that `atoms.query(...)` reads from.

## Pairing with `@flamme-graphql/local`

`LocalFirst` implements `FlammeQueue` directly. Connect it to a client built via `buildClient` and pass it into `clientLayer`:

```ts
import { buildClient, clientLayer } from "@flamme-graphql/effect";
import { createFlammeAtoms } from "@flamme-graphql/effect/vue";
import { createLocalFirst, memoryAdapter } from "@flamme-graphql/local";

const client = buildClient({ url: "/graphql" });
const local = createLocalFirst({
  client,
  adapter: memoryAdapter(),
  online: () => navigator.onLine,
});
await local.restore();

const atoms = createFlammeAtoms(clientLayer(client, { local }));
```

Offline mutations resolve with `{ status: 'queued' }`, update all query and fragment atoms optimistically right away, and settle to server values when the queue drains. See [Local-first](/local-first).

## Standard Vue vs Effect atoms

Your compiled GraphQL documents and artifacts are identical; only the wiring changes:

| Standard `@flamme-graphql/vue`                  | `@flamme-graphql/effect` + `/vue`                                           |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| `createFlamme({ fetch, keys, defaultKeys })`    | `createFlammeAtoms(flammeLayer({ url, local }))`                            |
| `useQuery(doc)` -> `{ data, fetching, errors }` | `useAtomValue(() => atoms.query(doc))` -> `AsyncResult`                     |
| `useMutation(doc)` -> payload promise           | `useAtom(() => atoms.mutate(doc))` -> `{ status: 'confirmed' \| 'queued' }` |
| `try` / `catch`                                 | `Effect.catchTag` / `AsyncResult.matchWithError`                            |
| Per-request `createFlamme()` on server          | Per-request `makeRuntime(config)` disposed in `finally`                     |

Low-level cache operations (`client.cache`, `readQuery`, `readFragment`, `serialize()`, `hydrate()`) and route loaders stay accessible through `flamme.client` and `atoms.client`.

::: note Current SSR limitation for atoms
`createFlammeAtoms` currently targets browser rendering: `Atom.serializable`, `Atom.withServerValue`, and Effect atom hydration are not yet wired to `client.serialize()` / `hydrate()`. For SSR with Effect, run queries on the server with `makeRuntime`.
:::
