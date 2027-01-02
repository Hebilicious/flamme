---
title: "Cache"
group: "Core concepts"
order: 4
slug: "cache"
---

# Cache

Every query, fragment, mutation, and subscription in Flamme shares one **normalized cache**. Responses split into keyed records, and each component subscribes only to the exact `(record, field)` pairs it read. When a mutation updates a record, every list, card, and detail page showing it updates automatically with zero refetches.

::: diagram How a cache write reaches both readers
runtime-flow
:::

## Minimal SSR and one-shot entry (`@flamme-graphql/runtime/core`)

Use `createClient` or `createSSRClient` from `@flamme-graphql/runtime/core` for a minimal client that runs independent queries, mutations, optimistic writes, and fragment reads with the smallest possible footprint:

```ts
import { createSSRClient } from "@flamme-graphql/runtime/core";
import { cacheKeys, defaultKeys } from "virtual:flamme/runtime";
import Info from "./pages/[id]/+page.gql";
import SpriteInfo from "./components/Sprite/SpriteInfo.gql";

const client = createSSRClient({ fetch: transport, keys: cacheKeys, defaultKeys }, snapshotText);
const { data } = await client.query(Info, { variables: { id } });
const reference = data?.species?.[" $fragments"].SpriteInfo;
const sprite = client.readFragment(SpriteInfo, reference);
```

Omit `snapshotText` on the server and pass `client.serializeJSON()` (or `JSON.stringify(client.serialize())`) to the browser. Call `subscribeFragment(artifact, reference, listener)` for targeted updates. Use the full `@flamme-graphql/runtime` entry when you need garbage collection, live stores, request deduplication, plugins, GraphQL subscriptions, `@list`, `@paginate`, `@loading`, `@optimisticKey`, or `@defer`/`@stream`.

## Compiler-driven modular capabilities

The full `@flamme-graphql/runtime` entry puts optional subsystems behind modular capability hooks: SSR snapshots and streaming (`snapshotCapability`), `@loading` frames (`loadingCapability`), `@defer`/`@stream` (`deferReadCapability`, `clientDeferCapability`), `@required` bubbling (`requiredReadCapability`), `@list`, `@paginate`, `@optimisticKey`, custom scalar codecs, embedded value merging, fragment refetch, subscriptions, and focus/reconnect refresh.

At build time, the compiler inspects every GraphQL document and `flamme.config.ts` and emits two exports in `virtual:flamme/runtime`:

- `runtimeCapabilities`: a boolean manifest of the features detected in the compiled project.
- `capabilities`: a pre-wired `RuntimeCapabilities` object with only the hooks those features need, ready to pass to `createModularClient` or `createModularCache`.

During browser production builds, `@flamme-graphql/vite` reads `runtimeCapabilities` automatically and scans app sources for SSR snapshot, focus/reconnect refresh, query polling, persisted queries, local-first store hooks, and optimistic mutation layers. Rollup and Rolldown then drop unused `Client`, `Cache`, and Vue composable subsystems (including fragment status tracking when the project declares zero fragments, query pagination and refresh controllers, multi-client resolvers, and local-store hooks) with no manual setup and no build-time warnings. Direct `new Client()`, `new Cache()`, and `createFlamme()` calls outside a pruned Vite browser build keep every capability enabled by default. To force a capability on or disable automatic pruning in Vite, pass `flamme({ capabilities: { snapshot: true } })` or `flamme({ capabilities: false })`. Run `flamme inspect --capabilities` (or `--human`) at any time to see which `FLAMME_CAP_*` flags are enabled or pruned and which file, document, directive, or config entry triggered each one.

## Document cache mode (`cacheMode: 'document'`)

For smaller Vue 3 SPAs that only run queries and mutations and do not need cross-query entity normalization, set `cacheMode: 'document'` in `flamme.config.ts` and import `createFlamme`, `useQuery`, and `useMutation` from the generated `$flamme/vue` entry:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  cacheMode: 'document',
});
```

```ts:src/main.ts
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '$flamme/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

export const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});
```

The compiler generates `.flamme/vue.ts` (`$flamme/vue`) statically re-exporting from `@flamme-graphql/vue/document` when `cacheMode: 'document'` is set and from `@flamme-graphql/vue` when `cacheMode: 'normalized'` (the default) is active. Direct imports from `@flamme-graphql/vue` always remain normalized.

- **Zero normalized-cache bytes:** Vite production bundles in document mode ship `@flamme-graphql/vue/document` (under `15 kB gz` combined eager Flamme JS) with zero bytes of the normalized cache, layers, lists, pagination, or fragment subscriptions.
- **One-line mode switch:** Switching from `'document'` to `'normalized'` (or back) is a one-line change to `cacheMode` in `flamme.config.ts` with identical `$flamme/vue` imports and identical `createFlamme`, `useQuery`, and `useMutation` call sites.
- **Compile-time feature guard (`FLM1083`):** When `cacheMode: 'document'` is set, the compiler rejects features that require entity normalization (fragments and fragment spreads, `@paginate`, `@list`, `@required`, `@defer`, `@stream`, `@refetchable`, `@loading`, `@partial`, `@optimisticKey`, and `subscription` operations) with `FLM1083`, naming the offending file and suggesting removing `cacheMode: 'document'`.
- **Intentional post-mutation coherence difference:** Unlike normalized mode (where a mutation returning `{ id, name }` automatically updates every cached query reading that entity with zero refetches), document mode keys whole responses by `(artifact, variables)`. Cached queries are not updated automatically after a mutation; call `query.refetch()` or `flamme.client.invalidate(QueryArtifact)` (or `flamme.client.clearCache()`) to refresh them.

## Records and key fields

Every GraphQL object is either a **keyed record** (stored once by ID) or an **embedded value** (stored inline on its parent).

| Record ID format         | Example                              | Identifies                                                    |
| ------------------------ | ------------------------------------ | ------------------------------------------------------------- |
| `_ROOT_`                 | `_ROOT_`                             | Root `Query` fields                                           |
| `Type:keyValue`          | `Species:1`, `SpeciesMove:1__tackle` | Keyed entity (composite keys join with `__`)                  |
| `Type:parentId:fieldKey` | `Move:Species:1:moves(first: 20)`    | Unkeyed connection or list forced into a record by directives |

The compiler resolves key fields in order from `@key(fields:)` on the type, `types.<Type>.keys` in `flamme.config.ts`, an inherited `@key` on an implemented interface, the single `ID` field declared on Relay's `Node` interface (such as Pothos `idFieldName: 'globalId'`), or `defaultKeys` (`['id']`). It injects key fields into selections automatically and exports `cacheKeys` and `defaultKeys` from `virtual:flamme/runtime`:

```gql:schema.graphql
type Species @key(fields: ["id"]) {
  id: Int!
  name: String!
}

type SpeciesMove @key(fields: ["speciesId", "moveId"]) {
  speciesId: Int!
  moveId: String!
}
```

```ts:src/client.ts
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

export const flamme = createFlamme({ fetch, keys: cacheKeys, defaultKeys });
```

Key-field mistakes are caught at compile time: invalid `@key` declarations (`FLM1015`), unknown fields in `types.<Type>.keys` (`FLM1082`), aliased key fields (`FLM1021`), `@key` on documents (`FLM1008`), or missing keys on keyed selections (`FLM1005`). Singleton types without an ID field can use `keys: ['__typename']`.

Inside each record, fields key by name plus canonical arguments (such as `species(id: 1)`). Scalars and embedded values live in the field table; references to keyed entities live in the link table as `RecordId` links, so updating `Species:1` from a detail page updates every list linking to it.

### Embedded values

Objects without key fields store inline on their parent and cannot hold `$fragments` markers (though keyed entities nested inside an embedded edge, such as `edge.node`, still normalize normally). When two queries write different fields into the same embedded object, Flamme merges them when overlapping scalars agree; embedded arrays merge only when elements share a unique key-like scalar (`id`, `slug`, `key`, `uuid`, `uid`, `code`, `name`) or safe index agreement. In dev, Flamme warns on unkeyed merges so you can add `keys` if the type is an entity, or set `types.<Type>.merge: true` in `flamme.config.ts` and forward `mergeTypes: cacheMerge` to `createClient` / `createFlamme` when the type is an intentional embedded value object whose fields should merge cleanly across overlapping selections without warning.

## List membership

Mark a list or connection field with `@list(name: "FavoriteSpecies")` (or `@paginate(name: "...")`) to let mutations update membership without refetching:

```gql:src/documents/Favorites.gql
query Favorites {
  favorites(status: "active") @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

```gql:src/documents/ToggleFavorite.gql
mutation ToggleFavorite($id: Int!) {
  toggleFavorite(id: $id) {
    species {
      id
      favorite
      ...FavoriteSpecies_toggle
    }
  }
}
```

| Generated spread | Effect                                                                      |
| ---------------- | --------------------------------------------------------------------------- |
| `...X_insert`    | Adds or moves the record to `@prepend`, `@append`, or `defaultListPosition` |
| `...X_upsert`    | Adds the record if absent; leaves existing members in place                 |
| `...X_toggle`    | Inserts if absent; removes if present                                       |
| `...X_remove`    | Removes from the list while keeping the record in cache                     |

Unregistered list names fail with `FLM1016`, type mismatches with `FLM1012`, and non-list fields with `FLM1062`.

Manipulate lists imperatively with `cache.list(name)` (throws `FLM4003` if unknown). All mutations write into the active layer so optimistic list changes roll back cleanly on failure:

| Method                                 | Effect                                          |
| -------------------------------------- | ----------------------------------------------- |
| `insert(recordId, position, options?)` | Adds or moves record to `'first'` or `'last'`   |
| `upsert(recordId, position, options?)` | Adds only if not already present                |
| `remove(recordId, options?)`           | Removes from list; keeps cache record           |
| `toggle(recordId, options?)`           | Inserts if absent; removes if present           |
| `delete(recordId, options?)`           | Removes from list and deletes the cache record  |
| `modify(recordId, fields, options?)`   | Updates named fields on the record              |
| `ids()`                                | Returns the ordered array of member `RecordId`s |

### Targeting specific list instances

| Directive                  | Target behavior                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------- |
| None (default)             | Most recently written instance (`target: 'single'`)                                   |
| `@allLists`                | Every cached instance with that name (`target: 'all'`)                                |
| `@listID(value: $id)`      | Exact `<parentRecordId>::<listName>` from `@includeListID` (warns `FLM4003` if stale) |
| `@listTarget(name: "...")` | Redirects to another list name (cannot pair with `@allLists`, `FLM1042`)              |

Pair list spreads with `@when` or `@when_not` to filter updates against the list field's stored arguments ([Directives](/directives#when-and-when-not)).

## Pagination

| Mode                 | Storage                              | Repeat visit cost                           |
| -------------------- | ------------------------------------ | ------------------------------------------- |
| `SinglePage`         | Separate record per cursor window    | Zero requests for already-visited pages     |
| `Infinite` (default) | Single `::paginated` slot (`append`) | Accumulates pages (`NetworkOnly` per fetch) |

Cursor connections read `pageInfo` for `loadNextPage()` and `loadPreviousPage()`; offset lists append onto the array with `loadNextPage()`. When a mutation inserts into a cached connection, Flamme synthesizes the edge shape (`{ __typename, node }`) so the item displays immediately without marking the read partial.

### Page boundaries for paginated inserts

Appending while `hasNextPage` is `true` (or prepending while `hasPreviousPage` is `true`) holds the new record at the unloaded page boundary in a layer-scoped buffer so it does not appear mid-window. Held IDs deduplicate as subsequent pages load, flush once the boundary closes, and vanish automatically on optimistic rollback. For live feeds or chat streams that should display new items immediately, pass `insert: 'visible'` on the list spec or `cache.list(name).insert(id, 'last', { insert: 'visible' })`.

## Optimistic and local layers

Cache reads walk layers top to bottom and return the first layer defining each field:

| Layer              | Contents                                                | Lifecycle                                 |
| ------------------ | ------------------------------------------------------- | ----------------------------------------- |
| **Base (layer 0)** | Confirmed server data (only layer saved by `serialize`) | Permanent                                 |
| **Optimistic**     | Immediate writes from `useMutation({ optimistic })`     | Merges down on success; drops on failure  |
| **Local**          | Offline writes managed by `@flamme-graphql/local`       | Re-derived on `restore()`; merges on sync |

Low-level helpers: `cache.createLayer(true)` pushes an optimistic layer, and `cache.clearLayer(layer, { resolve })` merges downward (`resolve: true`) or drops and marks touched fields `stale: true` (`resolve: false`).

## Serialization and hydration (`serialize()` / `hydrate()`)

`client.serialize()` captures the base layer (`v: 2`, `compiler`, `records`, `links`, `lists`, `pages`, `fetchedAt`) without optimistic layers. `client.hydrate(snapshot)` validates version, scope, and size limits before writing (`FLM4005`, `FLM4022`, `FLM4023`). For compact SSR HTML payloads, use `client.cache.serializeJSON()` and `client.cache.hydrateJSON(text)`, escaping `<` as `\u003c`.

::: note Where `restore()` lives
The core client exposes `serialize()` and `hydrate()`. `restore()` belongs to `@flamme-graphql/local`, which restores both the persisted cache and the offline mutation queue ([Local-first](/local-first)).
:::

```proof
id: warm-cache-paints
claim: Hydrating a client from a serialized cache renders with zero network requests.
check: warm-cache-paints
expected: The hydrated client returns the same page title as the first client while recording 0 transport requests.
```

## Subscriptions and invalidation

Each subscription tracks the exact `(record, field)` pairs it read. Writes coalesce into one microtask flush with structural sharing so unchanged subtrees preserve object identity (`client.flushNow()` flushes synchronously when needed). See the [live fragment cache-write proof](/fragments#proof-fragment-sees-cache-write).

| Method                                                     | Effect                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `cache.refresh(recordId \| recordIds, { refetch? })`       | Marks records stale and re-reads subscribers; `{ refetch: true }` refetches active subscribed queries |
| `cache.markRecordStale(recordId)`                          | Marks one record stale                                                                                |
| `cache.markTypeStale(type, { refetch? })`                  | Marks every record of that GraphQL type stale; `{ refetch: true }` refetches active queries           |
| `cache.modify(recordId, fields, { layer? })`               | Updates fields on one record directly or via `(current) => next` updaters and notifies subscribers    |
| `cache.evictField(recordId, fieldName, predicate?, opts?)` | Removes matching field keys on one record, marks them stale, and notifies subscribers                 |
| `client.writeFragment(fragment, reference, data)`          | Writes fragment fields to a record via masked `$key`, `FragmentReference`, or `RecordId`              |
| `cache.delete(recordId, { layer? })`                       | Deletes record and notifies readers                                                                   |
| `QueryLifecycle.invalidate()`                              | Marks `_ROOT_` stale and re-reads the query                                                           |

Staleness is invalidation-driven by default (`staleTime: 'infinite'`). Set a numeric `staleTime` (ms) on `createFlamme`, `createClient`, or `new Cache` to expire fields by age.

## Garbage collection and memory bounds

`GarbageCollector` (`cache.gc`) runs automatically on `cache.write()` whenever stored records exceed `gc.maxRecords` (default `10_000`), using deterministic least-recently-touched eviction. `_ROOT_`, records read by mounted subscribers, `@list` / pagination snapshots, and records pinned via `cache.gc.pin(id)` are never evicted. Evicted records read `partial: true` and refetch cleanly on next access.

```ts:src/client.ts
import { createFlamme } from '@flamme-graphql/vue';

export const flamme = createFlamme({
  fetch,
  staleTime: 60_000,
  gc: {
    maxRecords: 2_000,
    onEvict: (recordIds) => {
      console.debug(`Evicted ${recordIds.length} unpinned records`);
    },
  },
});

const evicted = flamme.client.cache.gc.collect();
```

Set `gc: { maxRecords: Infinity }` to disable automatic eviction.

## Result flags (`data`, `fetching`, `partial`, `stale`)

| Field      | Meaning                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `data`     | Frozen complete snapshot (or partial snapshot for `@partial`), or `null` while incomplete/uncached |
| `fetching` | `true` while a network request for the current variables is in flight                              |
| `partial`  | `true` when any selected field is absent (unless the document carries `@partial`)                  |
| `stale`    | `true` after invalidation, `staleTime` expiry, or optimistic rollback                              |

Companion fields: `source` (`'cache' | 'network' | 'partial' | 'optimistic' | null`), `errors` (GraphQL or `FlammeRuntimeError` entries), and `hasNext` / `deferred` for incremental delivery.

```proof
id: partial-read-reports-partial
claim: Reading a document whose fields are only partially cached sets `partial: true`.
check: partial-read-reports-partial
expected: Reading a wider selection after caching only part of it returns `partial: true` with the uncached field absent.
```

## Cache policies

| Policy                           | Behavior                                                            |
| -------------------------------- | ------------------------------------------------------------------- |
| `CacheOrNetwork` (query default) | Returns complete fresh cache hit; otherwise fetches from network    |
| `NetworkOnly` (mutation default) | Always fetches from network and writes response into cache          |
| `CacheAndNetwork`                | Returns cached data immediately and refreshes in the background     |
| `CacheOnly`                      | Cache only; miss returns `partial: true` and `errors: [CACHE_MISS]` |

Precedence for queries: per-call option -> `@cache(policy:)` -> `defaultCachePolicy` / `ClientConfig.cachePolicy` -> `CacheOrNetwork`. Mutations always default to `NetworkOnly` regardless of `ClientConfig.cachePolicy` (only `store.send({ policy })` or a hand-authored `artifact.policy` overrides). Imperative `client.query()` calls await network settlement under `CacheAndNetwork` rather than returning early with the cached value. `@cache` on a fragment fails (`FLM1008`); on mutations/subscriptions it warns (`FLM1071`).

## Polling, focus refresh, and HTTP transport options

Pass `pollInterval` (ms) to `useQuery` for visibility-aware polling that pauses automatically in hidden tabs. Enable `refetchOnFocus` and `refetchOnReconnect` globally on `createFlamme` / `createClient` or per query.

`createFetchTransport` also supports dynamic per-request endpoint resolution (`url: (request) => string`), an `onResponse(response, request)` hook (invoked on every HTTP response including non-2xx and APQ retries before body classification, e.g. for rotating CSRF tokens), CDN-cacheable GET queries (`preferGetForQueries: true | 'apq'`), and automatic `graphql-multipart-request-spec` file uploads whenever `variables` contain `File` or `Blob` instances. Pass per-operation `context` and `headers` in `client.query`, `client.mutate`, `client.subscribe`, or `store.send` to forward metadata to `ClientPlugin` hooks and `TransportRequest` (per-operation `headers` override transport-level `headers` case-insensitively, and automatic store refetches preserve the store's latest `context` and `headers`). In-flight deduplication never shares concurrent requests carrying `context` or different `headers`; normalized cache records remain scoped to one `Client` instance, so use a separate `Client` per tenant/session or call `cache.clearData()` when switching accounts:

```ts:src/client.ts
import { createFetchTransport } from '@flamme-graphql/runtime';

let csrfToken = '';

const fetch = createFetchTransport({
  url: (request) => (request.context?.['tenant'] ? `/graphql/${String(request.context['tenant'])}` : '/graphql'),
  headers: () => (csrfToken ? { 'x-csrf-token': csrfToken } : {}),
  onResponse: (response) => {
    const next = response.headers.get('x-csrf-token');
    if (next) csrfToken = next;
  },
  preferGetForQueries: 'apq',
});
```

## External WebSocket and SSE streams

`ClientConfig.subscribe` accepts any `SubscribeFn`, not only `graphql-transport-ws` or `graphql-sse`. If your backend pushes live updates over a custom WebSocket or SSE endpoint (such as a Cloudflare Durable Object `/ws` stream or `EventSource`), declare a `subscription` document selecting the updated entity fields and any `@list` operations, adapt each incoming frame to `{ data }`, and compose it with `createSubscriptionRouter`:

```graphql:src/documents/MarketStream.gql
subscription MarketStream {
  marketStream {
    updates {
      ticker
      priceCents
    }
    ledger {
      id
      ticker
      priceCents
      ...LiveTape_insert @prepend
    }
  }
}
```

```ts:src/client.ts
import {
  createClient,
  createFetchTransport,
  createSubscriptionRouter,
  createWebSocketTransport,
  type SubscribeFn,
} from '@flamme-graphql/runtime';
import MarketStream from './documents/MarketStream.gql';

const marketFeed: SubscribeFn = (_request, handlers) => {
  const socket = new WebSocket('/ws');
  socket.addEventListener('message', (event) => {
    const tick = JSON.parse(String(event.data));
    handlers.next({ data: { marketStream: tick } });
  });
  socket.addEventListener('error', (event) => handlers.error(event));
  return () => socket.close();
};

const subscribe = createSubscriptionRouter({
  routes: { MarketStream: marketFeed },
  fallback: createWebSocketTransport({ url: 'wss://api.example/graphql' }),
});

const client = createClient({
  fetch: createFetchTransport({ url: '/graphql' }),
  subscribe,
  keys: { TickerView: ['ticker'] },
});

const stopMarketStream = client.subscribe(MarketStream);
// Later on teardown (or client.dispose(), which also closes active subscriptions):
stopMarketStream();
subscribe.dispose();
```

Each emitted `{ data }` runs through `subscriptionPlugin`, merging selected fields into normalized records by key without wiping untouched fields, applying `@list` inserts or deletes, notifying only mounted queries and fragments whose fields changed, restarting automatically on `client.cache.clearData()` with stale-epoch drops, and closing when `client.dispose()` or `subscribe.dispose()` runs. Unmatched operations with no `fallback` report `SubscriptionTransportError` (`FLM3004`).
