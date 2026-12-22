---
title: "Effect"
description: "Integrate Flamme with Effect v4 via Context.Service layers, typed Data.TaggedError operations, and reactive @effect/atom-vue atoms."
group: "Guides"
order: 5
slug: "effect"
---

# Effect

`@flamme-graphql/effect` bridges Flamme and Effect v4: provide the client as a `Context.Service` via `Layer`, run queries, mutations, subscriptions, and `@defer` streams with typed `Data.TaggedError` failures and fiber interruption, or consume the exact same normalized cache through `@effect/atom-vue` atoms (`@flamme-graphql/effect/vue`).

## Installation

```bash
pnpm add @flamme-graphql/effect effect@4.0.0-rc.115 @effect/atom-vue@4.0.0-rc.115 vue
```

Pin `effect` to the v4 line (`4.0.0-rc.115`; npm's `latest` tag still points to Effect v3). `@effect/atom-vue` and `vue` are optional peers needed only for `@flamme-graphql/effect/vue`.

## Service and layers

Build a managed layer with `flammeLayer(config)` (auto-disposes when scope closes) or wrap an existing client with `clientLayer(client)`:

```ts
import { Effect } from "effect";
import { Flamme, flammeLayer } from "@flamme-graphql/effect";

const program = Effect.gen(function* () {
  const flamme = yield* Flamme;
  return flamme.client;
});

const layer = flammeLayer({
  url: "https://api.example/graphql",
  headers: () => {
    const token = getAccessToken();
    return token ? { authorization: `Bearer ${token}` } : {};
  },
});
```

| Option                                                                         | Behavior                                                                                 |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `url`, `headers`, `fetch`, `credentials`                                       | Forwarded to `createFetchTransport` (`headers` accepts static or dynamic `FetchHeaders`) |
| `transport`, `subscribe`                                                       | Custom HTTP and subscription transports                                                  |
| `cache`, `keys`, `defaultKeys`, `scalars`, `cachePolicy`, `plugins`, `enabled` | Forwarded to `createClient`                                                              |
| `hydrate`                                                                      | `SerializedCache` loaded before first read                                               |
| `local`                                                                        | `FlammeQueue` instance or `(client) => FlammeQueue`                                      |

## Queries and mutations

```ts
import { Effect } from "effect";
import { flammeLayer, mutate, query } from "@flamme-graphql/effect";
import SpeciesList from "./documents/SpeciesList.gql";
import ToggleFavorite from "./documents/ToggleFavorite.gql";

const listProgram = Effect.gen(function* () {
  const result = yield* query(SpeciesList);
  return result.data;
});

const toggleProgram = Effect.gen(function* () {
  const outcome = yield* mutate(ToggleFavorite, {
    variables: { id: 1 },
    optimistic: {
      toggleFavorite: { __typename: "Species", id: 1, favorite: true },
    },
  });
  return outcome.status === "queued" ? "queued" : outcome.data?.toggleFavorite.favorite;
});

await Effect.runPromise(listProgram.pipe(Effect.provide(flammeLayer({ url: "/graphql" }))));
```

`query()` returns Flamme's `QueryResult` (accepts `{ variables, policy }`; `prefetch()` warms the cache). `mutate()` resolves to `{ status: 'confirmed', data }` or `{ status: 'queued', id }` (parked writes fail with `FlammeParkedError`).

```proof
id: effect-program-runs-a-query
claim: Running a query as an Effect program returns the same data as a direct client read.
check: effect-program-runs-a-query
expected: Providing the app's client layer yields the same page title as reading directly, with 1 transport request.
```

## Subscriptions, `@defer` streams, and pagination

`subscribe(artifact, options?)` streams masked subscription payloads (closing the transport on stream end or interruption; errors emit `FlammeSubscriptionError`). `incremental(artifact, options?)` streams `@defer` / `@stream` patches. Pagination uses `flamme.client.readConnection` and `flamme.client.fetchNextPage`.

```ts
import { Effect, Stream } from "effect";
import { subscribe } from "@flamme-graphql/effect";
import SpeciesToggled from "./documents/SpeciesToggled.gql";

const program = subscribe(SpeciesToggled).pipe(
  Stream.take(3),
  Stream.runForEach((data) => Effect.sync(() => console.log(data.favouriteChanged))),
);
```

## External cache patches (`patchRecord` and `patchStream`)

When live updates arrive from a non-GraphQL WebSocket or SSE feed, use `patchRecord` for single or batched partial record updates and `patchStream` to consume an Effect `Stream` of `RecordPatch` items directly into the normalized cache. Active queries, fragments, and Vue atoms re-render only when fields they select change, with zero network refetches.

```ts
import { Effect, Stream } from "effect";
import { patchRecord, patchStream } from "@flamme-graphql/effect";

const singleUpdate = patchRecord({
  typename: "Stock",
  id: "AAPL",
  fields: { price: 195.25 },
});

const liveTicker = patchStream(
  tickerStream.pipe(
    Stream.map((tick) => ({
      typename: "Stock",
      id: tick.symbol,
      fields: { price: tick.price, change: tick.delta },
    })),
  ),
  { create: false },
);
```

`patchStream` batches each stream chunk into one cache write, preserves the source stream's error and requirement channels (`Effect<void, E | FlammeError, R | Flamme>`), and releases the stream's scope when the fiber is interrupted. On `client.cache.clearData()`, `patchStream` stops consuming and drops stale chunks by default (`stopOnClearData: true`) so a previous account's stream cannot write into the cleared cache; pass `{ stopOnClearData: false }` for public feeds that stay open across sessions. `ClientDisposedError` maps to `FlammeDisposedError`, and invalid record keys map to `FlammeRuntimeFailure` (`FLM4001`).

## Interruption, timeouts, and retries

Every query, subscription, and incremental stream forwards fiber interruption to `AbortSignal`, so `Effect.timeoutOption` and `Effect.retry(Schedule.exponential(...))` work out of the box. Queued local-first mutations are not cancelled when a caller fiber interrupts once durably persisted.

## Tagged errors

Match failures cleanly with `Effect.catchTag` or `AsyncResult.matchWithError`:

| Error tag                 | Cause                                          |
| ------------------------- | ---------------------------------------------- |
| `FlammeTransportError`    | `NetworkError` (`FLM3001`)                     |
| `FlammeHttpError`         | `HttpError` (`FLM3002`, with `status`, `body`) |
| `FlammeGraphQLHttpError`  | `GraphQLHttpError` (`FLM3003`)                 |
| `FlammeGraphQLError`      | GraphQL error list without data (`errors`)     |
| `FlammeCacheMissError`    | `CacheOnly` miss                               |
| `FlammeDisposedError`     | `ClientDisposedError` (`FLM4006`)              |
| `FlammeSubscriptionError` | `SubscriptionTransportError` (`FLM3004`)       |
| `FlammeParkedError`       | Queued mutation parked by server (`id`)        |
| `FlammeFragmentError`     | Fragment spread missing on reference           |
| `FlammeRuntimeFailure`    | Other runtime error (`code`, `hint`)           |
| `FlammeUnknownError`      | Untyped thrown value (`cause`)                 |

## Server rendering (`ManagedRuntime`)

Create one `ManagedRuntime` per SSR request with `makeRuntime(config)` and dispose it in `finally`:

```ts
import { Effect } from "effect";
import { makeRuntime, query } from "@flamme-graphql/effect";
import SpeciesList from "./documents/SpeciesList.gql";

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

Create one atom client per Vue app with `createFlammeAtoms`, install `flammeAtomsPlugin(atoms)`, and pass `atoms.client` to `createFlammeRouter`:

```ts:src/main.ts
import { flammeLayer } from '@flamme-graphql/effect';
import { createFlammeAtoms, flammeAtomsPlugin } from '@flamme-graphql/effect/vue';
import { createFlammeRouter } from '@flamme-graphql/router/auto';

const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }));
const { router, dataLoader } = await createFlammeRouter({ client: atoms.client });

app.use(flammeAtomsPlugin(atoms));
```

| Method                                        | Returns                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| `atoms.query(artifact, variables?, options?)` | `Atom<AsyncResult<Data, FlammeError>>`                                  |
| `atoms.fragment(artifact, key)`               | `Atom<AsyncResult<FragmentData, FlammeError>>`                          |
| `atoms.mutate(artifact)`                      | `AtomResultFn<{ variables, optimistic? }, MutationResult, FlammeError>` |
| `atoms.subscribe(artifact, variables?)`       | `Atom<AsyncResult<Data, FlammeError \| NoSuchElementError>>`            |
| `atoms.meta(atom)`                            | `Atom<FlammeAtomMeta>` (`partial`, `stale`, `source`, `errors`, etc.)   |
| `atoms.refetch(atom)`                         | Triggers `NetworkOnly` refresh while keeping current data visible       |

```vue:src/components/SpeciesList.vue
<script setup vapor lang="ts">
import { AsyncResult, useAtomValue } from '@effect/atom-vue';
import { useFlammeAtoms } from '@flamme-graphql/effect/vue';
import * as Option from 'effect/Option';
import { computed } from 'vue';
import SpeciesList from '../documents/SpeciesList.gql';

const atoms = useFlammeAtoms();
const list = useAtomValue(() => atoms.query(SpeciesList));
const rows = computed(() => Option.getOrNull(AsyncResult.value(list.value))?.species ?? []);
</script>
```

```vue:src/components/FavoriteButton.vue
<script setup vapor lang="ts">
import { AsyncResult, useAtom } from '@effect/atom-vue';
import { useFlammeAtoms } from '@flamme-graphql/effect/vue';
import ToggleFavorite from '../documents/ToggleFavorite.gql';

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

Pair with `@flamme-graphql/local` by building `client` via `buildClient`, connecting `createLocalFirst`, awaiting `local.restore()`, and passing `clientLayer(client, { local })` into `createFlammeAtoms`.

::: note Current SSR limitation for atoms
`createFlammeAtoms` currently targets browser rendering (Effect atom hydration is not yet wired to `client.serialize()`). Run SSR queries with `makeRuntime`.
:::
