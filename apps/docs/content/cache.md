---
title: "Cache"
group: "Core concepts"
order: 4
slug: "cache"
---

# Cache

Every query, fragment, mutation, and subscription in Flamme reads from and writes to one **normalized cache**. Instead of storing isolated response trees per component, Flamme breaks responses into keyed records and subscribes each component to the exact fields it read. When a mutation updates a record, every list, card, and detail page showing that record updates automatically with zero refetches.

::: diagram How a cache write reaches both readers
runtime-flow
:::

## One-shot requests

Use `createClient` from `@flamme-graphql/runtime/core` for a short-lived client that sends independent queries and mutations. It reads the same generated fragments and applies the same cache keys and scalar codecs as the full client. A mutation with an `optimistic` payload shows it immediately. The server response supplies the confirmed fields. If the request fails, the speculative values disappear.

```ts
import { createSSRClient } from "@flamme-graphql/runtime/core";

const client = createSSRClient({ fetch: transport, keys: cacheKeys, defaultKeys }, snapshotText);
const { data, errors } = await client.query(Info, { variables: { id } });
const reference = data?.species?.[" $fragments"].SpriteInfo;
const sprite = client.readFragment(SpriteInfo, reference);
```

Omit `snapshotText` on the server. Pass the result of `client.serializeJSON()` or `JSON.stringify(client.serialize())` to the browser. Both encodings contain only confirmed records. A client created with `createClient` from this entry omits the snapshot helpers.

Call `subscribeFragment(artifact, reference, listener)` to receive cache changes until you call the returned unsubscribe function. The client keeps records for its lifetime. Choose the full runtime for eviction, live stores, request deduplication, plugins, GraphQL subscriptions, named lists, paginated connections, loading frames, generated optimistic keys or incremental delivery.

## Records and key fields

Every GraphQL object in the cache is either a **keyed record** (stored once and referenced by ID) or an **embedded value** (stored inline inside its parent record).

Record IDs follow three formats:

| Format                   | Example                              | Identifies                                                                       |
| ------------------------ | ------------------------------------ | -------------------------------------------------------------------------------- |
| `_ROOT_`                 | `_ROOT_`                             | Root `Query` fields.                                                             |
| `Type:keyValue`          | `Species:1`, `SpeciesMove:1__tackle` | A keyed entity (composite keys join with `__`).                                  |
| `Type:parentId:fieldKey` | `Move:Species:1:moves(first: 20)`    | An unkeyed connection or element forced into a record by `@paginate` or `@list`. |

The compiler determines each type's key fields in priority order:

1. `@key(fields: ["id"])` on the type in your GraphQL schema (accepts a list or whitespace/comma-separated string).
2. `types: { Species: { keys: ['id'] } }` in `flamme.config.ts`.
3. `defaultKeys` in `flamme.config.ts` (defaults to `['id']`).

The compiler automatically injects resolved key fields into every selection so you never have to select `id` manually just for caching, and writes the key table into `$flamme/runtime`:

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

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  types: {
    DocPage: { keys: ['slug'] },
    Heading: { keys: ['id'] },
  },
  defaultKeys: ['id'],
});
```

```ts:src/client.ts
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';

export const flamme = createFlamme({ fetch, keys: cacheKeys, defaultKeys });
```

Key-field mistakes are caught at build time: multiple `@key` directives or non-scalar key fields fail with `FLM1015`, aliasing a key field fails with `FLM1021`, `@key` on a document/operation fails with `FLM1008`, and missing key fields on a keyed selection fail with `FLM1005`.

### Field keys and links

Inside each record, fields are stored under a canonical **field key**: the field name plus its sorted, evaluated GraphQL arguments (for example, `species(id: 1)` or `moves(first: 20)`). Scalar and embedded values live in the field table, while references to other keyed records live in the link table as a `RecordId`, `RecordId[]`, or `null`.

Because both a list query and a detail query store a link to `Species:1`, writing a new `name` through either one immediately updates both.

### Embedded values

Objects without key fields are stored inline inside their parent field and do not produce ` $fragments` markers (there is no record ID to reference). Keyed objects nested _inside_ an embedded value still normalize normally: an unkeyed `Edge` stores `node: "Move:1"` as a link, so spreading a fragment on `node` works as expected.

When two queries write different fields into the same embedded value, Flamme merges them instead of clobbering sibling fields:

- Embedded objects merge field by field when overlapping scalars agree.
- Embedded arrays merge element by element when items share a unique key-like scalar (`id`, `slug`, `key`, `uuid`, `uid`, `code`, `name`), or by index only when lengths match and every element shares agreeing, unique overlapping scalars across the entire array. Disjoint partial selections, duplicate shared scalars, or reordered arrays never merge by index, preventing fields from being mis-associated across items.
- In development, Flamme warns when an unkeyed merge occurs so you can add `keys` if needed. If an update still leaves a subscribed `CacheOrNetwork` or `CacheAndNetwork` query partial, Flamme refetches automatically instead of rendering incomplete data.

## List membership

Mark a list or connection field with `@list(name: "FavoriteSpecies")` (or `@paginate(name: "...")`) to let mutations insert, toggle, or remove items declaratively without refetching the list:

```gql:src/pages/favorites/+page.gql
query Favorites {
  favorites(status: "active") @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

Then spread one of the four compiler-generated list fragments in a mutation payload:

```gql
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

| Generated spread | Effect on list membership                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `...X_insert`    | Adds the record at the position chosen by `@append`, `@prepend`, or `defaultListPosition` (moves an existing member to that position). |
| `...X_upsert`    | Adds the record if absent; leaves existing members in place.                                                                           |
| `...X_toggle`    | Adds the record if absent; removes it if present.                                                                                      |
| `...X_remove`    | Removes the record from the list while keeping the record in the cache.                                                                |

Spreading an unregistered list name fails with `FLM1016`, reusing one list name across incompatible element types fails with `FLM1012`, and placing `@list` on a non-list field fails with `FLM1062`.

You can also manipulate lists imperatively via `cache.list(name)` (throws `UnknownListError` / `FLM4003` for unknown names):

| Method                                 | Effect                                                       |
| -------------------------------------- | ------------------------------------------------------------ |
| `insert(recordId, position, options?)` | Adds or moves the record to `'first'` or `'last'`.           |
| `upsert(recordId, position, options?)` | Adds the record only if it is not already in the list.       |
| `remove(recordId, options?)`           | Removes the record from the list (keeps the cache record).   |
| `toggle(recordId, options?)`           | Inserts if absent; removes if present.                       |
| `delete(recordId, options?)`           | Removes from the list and deletes the record from the cache. |
| `modify(recordId, fields, options?)`   | Updates named fields on the record.                          |
| `ids()`                                | Returns the ordered array of member `RecordId`s.             |

All mutating list calls write into the active layer (or `options.layer`), so optimistic list changes roll back automatically if a mutation fails.

### Targeting specific list instances

A named connection can appear in more than one place in the cache. Control which instances a mutation updates with targeting directives:

| Directive on spread        | Target behavior                                                                                                                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| None (default)             | Updates the most recently written instance (`target: 'single'`).                                                                                                                                                                                                                                                           |
| `@allLists`                | Updates every cached instance with that name (`target: 'all'`).                                                                                                                                                                                                                                                            |
| `@listID(value: $id)`      | Updates the exact instance identified by `<parentRecordId>::<listName>` (obtained by marking the list field with `@includeListID`, which adds `__id` to the read result). An unparseable, unknown, or stale `@listID` skips the operation safely with a `FLM4003` dev warning and never mutates an unrelated default list. |
| `@listTarget(name: "...")` | Redirects the operation to a different list name (cannot combine with `@allLists`, `FLM1042`).                                                                                                                                                                                                                             |

### Filtering list operations (`@when` / `@when_not`)

When a `@list` field takes arguments (like `favorites(status: "active")`), Flamme stores those resolved arguments alongside the list. Adding `@when` or `@when_not` to a list spread compares values by deep equality against the stored list arguments so the mutation only touches matching lists (the mutation's returned record still writes to the cache either way). See [Directives](/directives#when-and-when-not).

## Pagination

Paginated fields store their pages directly in the cache according to the `@paginate` mode:

| Mode                 | Cache storage                                        | Repeat visit cost                                            |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| `SinglePage`         | Separate record per cursor argument set              | Zero requests for already-visited pages.                     |
| `Infinite` (default) | Single `::paginated` slot with `updates: ['append']` | Pages accumulate in one list (`NetworkOnly` per page fetch). |

`useQuery` and `usePaginatedFragment` drive pagination automatically:

- **Cursor connections:** `loadNextPage()` reads `endCursor` from `pageInfo` and sends `{ first, after, last: null, before: null }`; `loadPreviousPage()` sends `{ last, before, first: null, after: null }`. `Client.connection(artifact)` exposes the full connection snapshot (`ids`, `edges`, `pageInfo`, and completeness).
- **Offset lists:** Pages append directly onto the field's array (`countPage` returns the current loaded length). `loadNextPage()` sends `{ offset, limit }` based on the current count; there is no `pageInfo` or `loadPreviousPage()`.

### Synthesized edges on insert

When a mutation inserts into a cached connection before a refetch, Flamme synthesizes the edge shape (`{ __typename: 'SpeciesEdge', node: ... }`) without a `cursor`. The read path recognizes a missing cursor on a synthesized edge as complete rather than partial, displays the item immediately, and replaces it cleanly on the next server fetch.

### Page boundaries for paginated inserts

Inserting into a paginated list or connection respects unloaded page boundaries so new items do not appear in the middle of a partially loaded window:

- **Appending while `hasNextPage` is `true`** (or after a full offset page) holds the record in a layer-scoped pending tail.
- **Prepending while `hasPreviousPage` is `true`** (or when an offset window starts past `0`) holds the record in a layer-scoped pending head in newer-first order.
- As subsequent pages load, any held ID returned by the server is deduplicated. Once the boundary closes (`hasNextPage: false`, `hasPreviousPage: false`, or a short offset page), remaining held inserts flush into the visible list in order.
- Rolling back an optimistic layer automatically drops any inserts held in that layer.
- For live feeds or chat streams that should always show new items immediately, opt in with `insert: 'visible'` on the list spec, list operation, or `ListHandle` (`cache.list(name).insert(id, 'last', { insert: 'visible' })`).

## Optimistic and local layers

Cache reads walk a stack of layers from top to bottom, returning the first layer that defines a field:

| Layer              | Purpose                                                                                       | Lifecycle                                   |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **Base (layer 0)** | Confirmed server data. Never removed; the only layer persisted by `serialize()`.              | Permanent.                                  |
| **Optimistic**     | Immediate UI updates from `useMutation({ optimistic })`. Reads report `source: 'optimistic'`. | Merged down on success; dropped on failure. |
| **Local**          | Unconfirmed offline mutations managed by `@flamme-graphql/local`. Re-derived on `restore()`.  | Merged down as queued mutations confirm.    |

Low-level layer controls on `cache` (layers are stored in `cache.storage.layers`):

- `cache.createLayer(true)` pushes a new optimistic layer.
- Deleting a record in an upper layer hides lower layers until cleared.
- `cache.clearLayer(layer, { resolve: true })` merges the layer downward and removes it.
- `cache.clearLayer(layer, { resolve: false })` drops the layer and marks touched fields `stale: true` so readers revert cleanly.
- Writes targeting a detached layer fall back to the base layer so late responses are never dropped.

## Serialization and hydration (`serialize()` / `hydrate()`)

Use `client.serialize()` and `client.hydrate(snapshot)` to transfer confirmed cache state from SSR to the browser or persist it locally:

- **`client.serialize()`** captures only the base layer (format version `v: 2`, `compiler`, `records`, `links`, `lists`, `pages`, `fetchedAt`). Optimistic layers are never included.
- **`client.hydrate(snapshot)`** validates the version (`v === 2`), compiler major version, table shapes, and finite `fetchedAt` before writing anything. Invalid snapshots throw `SnapshotVersionMismatchError` (`FLM4005`) without modifying the cache.
- **`client.flushNow()`** delivers queued microtask notifications synchronously when needed.

For SSR HTML payloads, use `client.cache.serializeJSON()` and `client.cache.hydrateJSON(text)` (which deduplicates repeated scalar field names across records). When embedding JSON inside a `<script>` tag, escape `<` as `\u003c`.

::: note Where `restore()` lives
The core client only exposes `serialize()` and `hydrate()`. `restore()` belongs to `@flamme-graphql/local`, which persists the serialized snapshot alongside the offline mutation queue ([Local-first](/local-first)).
:::

```proof
id: warm-cache-paints
claim: Hydrating a client from a serialized cache renders with zero network requests.
check: warm-cache-paints
expected: The hydrated client returns the same page title as the first client while recording 0 transport requests.
```

## Subscriptions and invalidation

Each cache subscription tracks the exact `(record, field)` pairs it read. Writes coalesce notifications into one microtask flush and use structural sharing so unchanged subtrees keep their exact object identity (preventing wasted Vue re-renders). Listener exceptions are collected and reported after the flush finishes so one failing subscriber never blocks others.

```proof
id: cache-write-updates-fragment
claim: A cache write updates a mounted fragment immediately with zero requests.
check: fragment-sees-cache-write
expected: The mounted child displays the updated name after the cache write and the transport records 0 requests.
```

Imperative cache invalidation helpers:

| Method                                 | Effect                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `cache.refresh(recordId \| recordIds)` | Marks the named records stale and re-reads subscribed keys.                     |
| `cache.markRecordStale(recordId)`      | Marks one record stale.                                                         |
| `cache.markTypeStale(type)`            | Marks every cached record of that GraphQL type stale.                           |
| `cache.delete(recordId, { layer? })`   | Deletes the record and re-reads affected subscribers.                           |
| `QueryLifecycle.invalidate()`          | Marks `_ROOT_` stale and re-reads the query (there is no `cache.invalidate()`). |

By default, staleness is invalidation-driven (`staleTime: 'infinite'`). Setting a numeric `staleTime` (in milliseconds) on `createClient`, `createFlamme`, or `new Cache` marks fields stale once their last write ages past that threshold.

## Garbage collection and memory bounds

Long-running SPAs bound in-memory cache growth with `GarbageCollector` (`cache.gc`), which runs automatically on every `cache.write()` whenever the stored record count exceeds `gc.maxRecords` (default `10_000`).

### Eviction policy and pins

Eviction is deterministic least-recently-touched (LRT): every write increments a monotonic touch counter on each written record, and ties break by record ID rather than wall-clock timestamps. Records protected by any pin survive collection even when the cache is over budget:

- **`_ROOT_`**: the root `Query` record is always pinned.
- **Active subscriptions**: every record read by a currently mounted `useQuery`, `useFragment`, or `client.observe()` subscriber is pinned while mounted and becomes evictable once unmounted.
- **Lists and pages**: every registered `List:<name>` record, its current member IDs, and records referenced by retained pagination page snapshots are pinned.
- **Explicit pins**: call `cache.gc.pin(recordId)` and `cache.gc.unpin(recordId)` to protect or release critical records manually.

When a record is evicted, Flamme removes it from every layer, drops its staleness and list-parent bookkeeping, and marks any key that previously read it dirty. A subsequent read of an evicted record reports `partial: true` and refetches cleanly under `CacheOrNetwork` or `CacheAndNetwork`.

### Configuring GC

Pass `gc` and `staleTime` directly to `createFlamme`, `createClient`, or `new Cache`:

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

// Trigger an on-demand collection pass (for example after route teardown):
const evicted = flamme.client.cache.gc.collect();
```

Set `gc: { maxRecords: Infinity }` to disable automatic eviction. `GarbageCollector` is also exported from `@flamme-graphql/runtime` (`GarbageCollector`, `GarbageCollectorOptions`, `CacheGcConfig`) for custom integrations.

## Result flags (`data`, `fetching`, `partial`, `stale`)

Every read exposes four independent reactive flags instead of collapsing them into a single status enum:

| Field      | Meaning                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `data`     | The current frozen snapshot, or `null` when nothing is cached. Errors do not wipe existing `data`.                         |
| `fetching` | `true` while a network request for the current variables is in flight.                                                     |
| `partial`  | `true` when at least one selected field is absent from the cache (unless `@cache(partial: true)` opts into partial reads). |
| `stale`    | `true` when cached data was invalidated, expired past `staleTime`, or reverted after an optimistic rollback.               |

Three companion fields provide extra context:

- `source`: `'cache' | 'network' | 'partial' | 'optimistic' | null`
- `errors`: GraphQL response errors or `null` (transport errors appear here as `FlammeRuntimeError` values; `throwOnError` turns data-less errors into rejected promises on `send`)
- `hasNext` and `deferred`: `true` and per-label `'pending' | 'ready'` status while `@defer`/`@stream` patches are streaming

```proof
id: partial-read-reports-partial
claim: Reading a document whose fields are only partially cached sets `partial: true`.
check: partial-read-reports-partial
expected: Reading a wider selection after caching only part of it returns `partial: true` with the uncached field absent.
```

## Cache policies

Control how a query balances cache reads against network requests with `CachePolicy`:

| Policy                           | Behavior                                                                                                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CacheOrNetwork` (query default) | Returns cached data if complete and fresh; otherwise fetches from the network.                                                                                                                        |
| `NetworkOnly` (mutation default) | Always sends a network request and writes the response into the cache.                                                                                                                                |
| `CacheAndNetwork`                | Returns cached data immediately, then refreshes in the background (ignored for pagination page fetches).                                                                                              |
| `CacheOnly`                      | Reads from cache only and never hits the network. On a miss, returns `partial: true`, `source: 'cache'`, `fetching: false`, and `errors: [CACHE_MISS]` (tested with `isCacheMiss`) without rejecting. |

Policy precedence is: per-call send option -> document `@cache(policy: ...)` directive -> `defaultCachePolicy` in `flamme.config.ts` -> built-in default (`CacheOrNetwork` for queries, `NetworkOnly` for mutations). Placing `@cache` on a fragment fails with `FLM1008`; on a mutation or subscription it warns with `FLM1071` and has no effect.

::: tip One-shot vs live client calls
`client.query()` returns a one-shot snapshot without keeping a live subscription; use `client.observe()` (or `useQuery` in Vue) for reactive updates. Plain network-only `client.mutate()` calls resolve with the masked result as soon as the confirmed layer merges, while still running configured plugins and lifecycles.
:::

## Polling and focus / reconnect refresh

Keep live views fresh with visibility-aware polling and automatic window focus or network reconnect refreshes:

- **`pollInterval`** on `useQuery(Artifact, variables, { pollInterval })` schedules `NetworkOnly` refreshes after each request settles, pauses automatically while `document.visibilityState === 'hidden'`, resumes when the tab becomes visible, and clears timers and listeners on unmount (or when `enabled` turns `false`).
- **`refetchOnFocus`** and **`refetchOnReconnect`** can be enabled globally on `createFlamme` / `createClient` (default `false`) or overridden per query in `useQuery` / `client.observe()`. All browser event listeners detach automatically on component unmount and `client.dispose()`.

```ts:src/client.ts
import { createFlamme } from '@flamme-graphql/vue';

export const flamme = createFlamme({
  fetch,
  refetchOnFocus: true,
  refetchOnReconnect: true,
});
```

```ts:src/components/LiveFeed.vue
const feed = useQuery(FeedQuery, () => ({ room: room.value }), {
  pollInterval: 10_000,
  refetchOnFocus: true,
});
```

## HTTP transport options (GET, APQ, and multipart uploads)

`createFetchTransport` supports CDN-cacheable HTTP GET queries and GraphQL multipart file uploads out of the box:

- **HTTP GET for queries (`preferGetForQueries`):**
  - `preferGetForQueries: true` sends `query` operations (including APQ hash-only reads) via HTTP GET with `query`, `operationName`, `variables`, and `extensions` query parameters.
  - `preferGetForQueries: 'apq'` uses HTTP GET only for APQ hash-only `query` reads and keeps full-document queries and `PersistedQueryNotFound` retries on HTTP POST.
  - Mutations and requests containing file uploads always use HTTP POST.
- **Multipart file uploads (`graphql-multipart-request-spec`):**
  - Whenever `variables` contains `File` or `Blob` values (at any nesting depth, including arrays or shared references), `createFetchTransport` automatically switches to `multipart/form-data` with `operations`, `map`, and numbered file parts, omitting any JSON `content-type` header so `fetch` generates the multipart boundary.

```ts:src/client.ts
import { createFetchTransport } from '@flamme-graphql/runtime';

const fetch = createFetchTransport({
  url: '/graphql',
  preferGetForQueries: 'apq',
});
```
