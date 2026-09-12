# The cache

## The problem: who owns the data after it arrives

A `fetch` in a component gives that component a copy of the response. The copy is not shared with
anyone: a second component that needs the same species fetches it again, a mutation writes to the
server and the copies elsewhere in the tree keep their old values, and a list and a detail view of
the same record can disagree until the page reloads.

Flamme's answer is that no component owns data. The cache does. Every response is written into a
normalized store as records keyed by type and key field, every read is a projection over that store,
and every component that read something subscribes to exactly the fields it read. A mutation writes
into the same store, so the components that read those fields update without being told.

The data flow is short enough to hold in your head:

::: diagram The runtime data flow
  SpeciesPanel.vue          useQuery(Info, vars)         DocumentStore            Cache
  ----------------          --------------------         -------------            -----
  setup()  ------------->   read through the store  --->  subscribe(key,      -->  read(selection,
                            and register a cache         selection, vars)         parent, vars)
                            subscription                       |                     |
                                                               |                     |
                                                               |  <---- notify ------+  a write marked
                                                               |        (coalesced     these fields dirty
                                                               |         per microtask)
                                                               v
                                                        re-read with the last
                                                        snapshot as `previous`
                                                               |
                              shallowRef update  <-------------+
                                     |
  Sprite.vue  <----------------------+   `data.species` is a masked reference, so the
  useFragment(key, doc)                   child re-reads through its own subscription
                                     |
                                     v
                              no request: the write already landed in the cache

  A request is only ever issued by a *miss*: the client checks the cache for the
  document's selection first (policy permitting) and sends when nothing answers.
:::

Four properties of that picture do the real work:

- **Writes are field-precise.** A subscription indexes the `(record, field)` pairs it reads at
  registration, so a write notifies only the readers of the fields it touched.
- **Notifications are coalesced.** One microtask flush per burst of writes; a read that comes back
  identical keeps its identity and does not re-render.
- **Records are shared.** `Species:1` is one record no matter how many documents select it, which is
  why a mutation's payload can update a list that a different document owns.
- **The cache is not reactive.** It is plain TypeScript. The Vue layer publishes frozen snapshots
  through `shallowRef`, so nothing deep-proxies the store.

The rest of this page is that machine in detail: how records are keyed, what a read returns, how
policies decide between cache and network, how optimistic layers work, and what serialization puts
on the wire.

## The store

`@flamme/runtime` ships a normalized cache. The `Cache` facade owns an `InMemoryStorage`, a
`ListManager`, a `CacheSubscriptions` registry, a `StaleManager` and a `GarbageCollector`. `Client`
creates one cache per client (one per app, or one per request on the server) unless you pass your own.

The cache is plain TypeScript. It is never wrapped in `reactive` or `ref`; the Vue layer reads it and
publishes frozen snapshots through `shallowRef`.

## Normalization

Every composite value is either a record with a stable id or an embedded value stored inline.

### Record ids

A record id is a string. Two forms exist:

- `_ROOT_` for root fields.
- `Type:keyValue` where the key field values are joined with `__`, for example `Species:1` or
  `SpeciesMove:1__tackle`.
- `Type:parentId:fieldKey` for an embedded type under a paginated or listed field.

`computeID(config, type, data)` produces the key portion: it reads `keyFieldsForType(config, type)`,
requires every field to be present and non-null, and joins the values with `__`. `computeKey(field, args)`
produces the field key inside a record: the field name, plus arguments rendered as GraphQL literals with
argument names sorted, for example `species(id: 1)`.

`evaluateKey(keyRaw, variables)` substitutes `$var` occurrences in a `keyRaw` while tracking quoted
string state. A missing variable becomes `null`. Both reads and writes evaluate the same key template, so
a request variable selects the same storage slot on both sides.

### Which fields are key fields

The compiler resolves key fields once, in this precedence:

1. A schema `@key(fields: [...])` directive on the type.
2. `types: { <Type>: { keys: [...] } }` in `flamme.config.ts`.
3. `defaultKeys` from the config, which defaults to `['id']`.

The result is emitted into `.flamme/runtime/index.ts` as `cacheKeys`. Pass it to the client:

```ts
import { createClient, createFetchTransport } from '@flamme/runtime';
import { cacheKeys, defaultKeys } from '$flamme/runtime';

createClient({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});
```

At runtime `keyFieldsForType(config, type)` is `config.keys?.[type]` when defined, otherwise
`config.defaultKeys ?? ['id']`. The runtime never reads a schema `@key`; the compiler has already merged
it.

`@key` accepts a list argument or a whitespace- or comma-separated string. On a document or definition
it is a reserved directive and is rejected with `FLM1008`. A type with more than one `@key`, or a `@key`
naming a non-scalar field, is `FLM1015`.

An alias that renames a key field of its parent type is `FLM1021`, because the cache computes ids from
the key field's value and would read the alias instead.

### Embedded types

A composite is embedded when no key field is available for it:

- `recordIdFor` returns `null` when `keyFieldsForType` yields no fields at all, or when some key fields
  are missing and no explicit `config.keys[type]` entry makes them a contract.
- An embedded value is written inline into its parent record's field rather than as a link.
- An embedded value never gets a ` $fragments` marker, since it has no record id to be the reference's
  `parent`.
- Embedded types are exempt from `FLM1005`, the compile error for a keyed type whose selection provides no
  key field.

Two cases force a record even for an otherwise embedded type: a field with `@paginate` and a field with
`@list`. Those get the synthetic id `Type:parentId:fieldKey`. Connection node ids fall back to the
connection record when the node itself is embedded.

When a keyed record is nested under a composite that a write inlined, `writeDocument` performs one extra
pass (`writeNestedRecords`) to give it a record. The module calls this a temporary measure that becomes a
no-op once the cache recurses into embedded composites itself.

### Field keys and links

Within a record, scalar and embedded values live in the `fields` table under an evaluated field key.
Composite links live in the `links` table under the same key, holding `RecordId`, `RecordId[]` or `null`.
`computeKey` is the single place that renders a key, so a reader and a writer agree without a schema.

## `QueryResult`

Every read and every request produces a frozen `QueryResult`:

```ts
import type { DataSource, GraphQLResponseError, Variables } from '@flamme/runtime';

interface QueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly fetching: boolean;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly source: DataSource | null;
  readonly variables: Variables | null;
  readonly extensions: Readonly<Record<string, unknown>> | null;
}
```

`DataSource` is `'cache' | 'network' | 'partial' | 'optimistic'`.

| Flag | Meaning | What it is not |
| --- | --- | --- |
| `data` | The payload, or `null` when nothing is stored. | Not a signal that a request finished, and not cleared by `errors`. |
| `errors` | GraphQL errors from the response, or `null`. May contain a `FlammeRuntimeError` subclass when a transport failed. | Not an exception. The `throwOnError` plugin turns a data-less error into a rejection for `send`, but the errors are on the result either way. |
| `fetching` | A request is in flight for these variables. | Not `!data`. Data can be present and fetching at once. |
| `partial` | Some selected fields are absent from the cache. | Not an error. Computed with `reportPartial(read.partial, artifact.partial ?? config.partial)`, so `@cache(partial: true)` declares missing fields acceptable. |
| `stale` | The data is present but known to be out of date, because it was invalidated or an optimistic layer was rolled back. | Not `fetching`. |
| `source` | Where the current data came from. | `null` before any read or for an empty fragment result. |
| `variables` | The variables this result belongs to. | `null` when the store has none. |
| `extensions` | Response `extensions`, committed only by the cache plugin's network path. | `null` before a response. |

The four flags are independent and the store never collapses them. `mergeResult` compares only these
eight keys with `Object.is` and returns the previous object when nothing observable changed, so a
subscription that produces an identical read does not notify.

## Cache policies

`CachePolicy` is `'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'`. The effective
policy is `explicit ?? artifact.policy ?? client.config.cachePolicy`; the client default is
`'CacheOrNetwork'`.

| Policy | Runtime behavior |
| --- | --- |
| `CacheOrNetwork` | Runs the cache read. Fetches when there was no read, no data, or the read was partial or stale. |
| `NetworkOnly` | Skips the read entirely and fetches. The write after the response still uses the selection. |
| `CacheAndNetwork` | For a non-page request, seeds the store from the cache and returns that result immediately, then runs the request in the background into the same store. |
| `CacheOnly` | Never fetches. A read that cannot answer commits `partial: true`, `source: 'cache'`, `errors: [CACHE_MISS]` and `fetching: false`. A cache miss is an expected state and never rejects. |

`CACHE_MISS` is a frozen plain object `{ message: 'CacheMiss' }`, tested by identity with `isCacheMiss`.
It is the one entry in `errors` that is not a real failure.

The policy can be set per document with `@cache(policy: ...)`, and defaults with `defaultCachePolicy` in
the config. `@cache` on a fragment is `FLM1008`; on a mutation or subscription it is `FLM1015` as a
warning and has no effect.

## Layers and optimistic updates

A layer is a writable overlay over the base storage:

```ts
import type { ListOperation, RecordId } from '@flamme/runtime';

interface CacheLayer {
  readonly id: number;
  readonly optimistic: boolean;
  readonly fields: Map<string, Map<string, unknown>>;
  readonly links: Map<string, Map<string, string | string[] | null>>;
  readonly deleted: Set<RecordId>;
  readonly operations: readonly ListOperation[];
}
```

- Layer 0 is the base and is never removed. `cache.createLayer(true)` pushes an optimistic layer.
- Reads walk the stack top-down and return the first layer that answers. A layer that deleted a record
  stops the walk.
- `cache.clearLayer(layer, { resolve: true })` merges the layer into the one below and removes it.
- `cache.clearLayer(layer, { resolve: false })` drops the layer, which is a rollback. Every field it wrote
  is marked stale, and the affected records are marked dirty.
- A write through a detached layer lands in the base layer, so a late response is not lost.
- The layers live on `cache.storage.layers`. `Cache` itself has no `layers` member.

A mutation with `optimistic` uses exactly this machinery. The mutation plugin creates an optimistic
layer, writes the payload and its list operations into it, commits `source: 'optimistic'`, then either
resolves the layer on success (`source: 'network'`) or rolls it back and commits `stale: true` with the
pre-request data on failure. `useMutation` exposes this through `MutateOptions.optimistic`:

```ts
import { useMutation } from '@flamme/vue';
import { ToggleFavorite } from '$flamme';

const { mutate } = useMutation(ToggleFavorite);

await mutate({
  variables: { id: 1 },
  optimistic: { toggleFavorite: { species: { id: 1, favorite: true } } },
});
```

## Subscriptions and invalidation

`cache.subscribe(spec)` registers interest in one fragment key. `SubscriptionSpec` is:

```ts
import type {
  CacheMessage,
  FragmentKey,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '@flamme/runtime';

interface SubscriptionSpec {
  readonly key: FragmentKey;
  readonly rootType: string;
  readonly selection: SubscriptionSelection;
  readonly parentID: RecordId;
  readonly variables: () => Variables;
  readonly onMessage: (message: CacheMessage) => void;
}
```

`FragmentKey` is `` `${recordId}::${artifact.hash}` `` or `` `List:<name>::<hash>` ``.

- A subscription walks its selection once at registration and indexes the `(record, field)` pairs it
  reads, so invalidation is field precise.
- A write marks the keys whose fields changed. Notifications are coalesced into one microtask flush.
- A flush re-reads each entry with its last snapshot as `previous`, so an unchanged read keeps identity
  and does not notify. `Cache.epoch` is the flush counter and is monotonic.
- Listener exceptions are collected and reported after the whole flush; a flush never throws.

Invalidation surface:

| Call | Effect |
| --- | --- |
| `cache.refresh(recordId \| recordIds)` | Marks the records stale and dirties every key that reads them. |
| `cache.markRecordStale(recordId)` | Marks one record stale. |
| `cache.markTypeStale(type)` | Marks every known record of a type stale and dirties them. |
| `cache.delete(recordId, { layer? })` | Deletes a record and dirties the keys that read it. |
| `QueryLifecycle.invalidate()` | Marks `_ROOT_` stale and re-reads the document with the previous data. This is the seam the store and `useQuery` use; there is no `Cache.invalidate`. |

`CacheMessage` is `{ kind: 'update'; data } | { kind: 'refetch'; session? }`. The registry only ever
emits `update`; the `'refetch'` branch is consumed by the query plugin, which re-sends with
`NetworkOnly`, but nothing in this branch emits it.

## Structural sharing

A read can be given the previous snapshot:

```ts
import type { Cache, RecordId, SubscriptionSelection, Variables } from '@flamme/runtime';

declare const cache: Cache;
declare const selection: SubscriptionSelection;
declare const parent: RecordId;
declare const variables: Variables;
declare const previous: unknown;

cache.read({ selection, parent, variables, previous });
```

The reader returns the previous container when the key sets match and every value is `Object.is` equal,
and otherwise returns a frozen copy. Arrays keep their identity when the length and every element are
equal. The ` $fragments` marker keeps its identity when the names, parents and shallow variables match.

The subscription registry owns one last-snapshot slot per fragment key and passes it as `previous` on
every flush. That is what makes an unchanged read identity-stable, which in turn makes
`shallowRef`-based Vue rendering cheap.

## Lists

`@list(name: "FavoriteSpecies")` registers a named ordered list. Membership is an ordered id array stored
as a link array under the synthetic record `` `List:<name>` `` with the single field `ids`.

```graphql:Favorites.gql
query Favorites {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

A mutation updates the list by spreading a generated pseudo-fragment in its payload:

```graphql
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

`@list(name: X)` generates `X_insert`, `X_remove` and `X_toggle`. A spread named `X_<action>` whose
list is not registered is `FLM1016`. Two lists with one name on different element types is `FLM1012`.
`@list` is valid only on list and connection fields (`FLM1007`), and a `@list` field with arguments
records those arguments as filters.

The list field's first write seeds membership from the payload; after that only explicit operations change
it. `ListHandle` is the imperative surface:

| Method | Effect |
| --- | --- |
| `insert(recordId, position, options?)` | Inserts at the front or the back; an already-present id moves. |
| `upsert(recordId, position, options?)` | Inserts or moves. |
| `remove(recordId, options?)` | Removes membership. |
| `toggle(recordId, options?)` | Inserts when absent, removes when present. |
| `delete(recordId, options?)` | Removes membership and deletes the record. |
| `modify(recordId, fields, options?)` | Writes fields into the record. |
| `ids()` | The current membership. |

Every mutating call resolves a layer (`options.layer ?? storage.topLayer()`) and writes a copy of the
membership array, so an optimistic list change rolls back with its layer. `cache.list(name)` throws
`UnknownListError` (`FLM4003`) for an unregistered name.

## Pagination and pages

`@paginate(mode: SinglePage)` on a connection field generates the artifact's `refetch` spec and the page
machinery. There is at most one paginated field per document (`FLM1009`), and `@paginate` inside a
fragment is rejected (`FLM1008`).

Two modes:

- `SinglePage` keeps one cached page per cursor window. Moving forward or backward adopts a cached page
  without a request when one exists. The field key includes the cursor arguments, with missing ones
  appended as `null`.
- `Infinite` keeps one stable field key and merges each response into the existing connection,
  appending forward pages and prepending backward pages. Page requests always use `NetworkOnly`.

The `useQuery` handle exposes pagination:

| Member | Meaning |
| --- | --- |
| `pageInfo` | `pageInfo` at `artifact.refetch.path`, or `null` when the artifact has no `refetch`. |
| `hasNextPage` / `hasPreviousPage` | `pageInfo.hasNextPage` / `hasPreviousPage`, `false` without pagination. |
| `loadingNextPage` / `loadingPreviousPage` | A page request is in flight. |
| `loadNextPage()` / `loadPreviousPage()` | Fetches and merges one page through `client.fetchNextPage`/`fetchPreviousPage`. |

A page request runs on a second document store with `cacheParams: { disableSubscriptions: true,
applyUpdates }`, so fetching a page does not flip the main store's `fetching`. Calling a page method on an
artifact with no `refetch` spec warns once (`FLM4004`) and returns without a request.

Imperative helpers, deliberately not reactive, are `client.readConnection(artifact, variables)` and
`cursorHandlers(artifact, client)`. The latter returns `{ loadNextPage, loadPreviousPage, nextCursor,
previousCursor }`, where the cursors are non-null only when the corresponding page exists.

A page key is `<document name>.<field path joined by '.'>|<root key raw>`. Serialization skips any page
whose ids or edge ids are not in the base layer.

## Garbage collection and staleness

- `GarbageCollector` evicts least-recently-touched records above `maxRecords`, which defaults to 10,000
  and is configurable as `gc: { maxRecords }`. Pinned records are never evicted: `_ROOT_`, every record a
  subscription reads, every `List:<name>` and its members, and every page and edge id.
- `StaleManager` tracks per-field write times and explicit stale marks. `staleTime` defaults to
  `'infinite'`, so staleness is invalidation-driven rather than time-driven; a numeric `staleTime` makes a
  field stale when the clock is past its write time by more than that many milliseconds.
- Rolling back a layer drops that layer's write times so the lower layer's time is visible again.

## `serialize` and `hydrate`

The wire format is the storage format plus metadata:

```ts
import type { PageKey, RecordId, SerializedPage } from '@flamme/runtime';

interface SerializedCache {
  readonly v: 1;
  readonly compiler: string;
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>;
  readonly links: Readonly<
    Record<RecordId, Readonly<Record<string, string | readonly string[] | null>>>
  >;
  readonly lists: Readonly<
    Record<string, { readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[] }>
  >;
  readonly pages: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt: number;
}
```

| Call | Behavior |
| --- | --- |
| `client.serialize()` | Serializes the base layer only. Optimistic layers and pages that live only in an optimistic layer are excluded. `fetchedAt` is the latest base-layer write time. |
| `client.hydrate(snapshot)` | Validates the whole payload before writing anything, then loads records and links, registers and seeds each list at the base layer, rebuilds the page table and sets the snapshot time. |
| `client.flushNow()` | Delivers coalesced notifications now instead of on the next microtask. |

`hydrate` rejects a snapshot whose `v` is not `1`, whose `compiler` has a different major, whose tables
have the wrong shape, or whose `fetchedAt` is not a finite number. It throws `SnapshotVersionMismatchError`
(`FLM4005`) and leaves the cache untouched.

There is no `snapshot`, `restore` or `deserialize` method.

## Related pages

- [ssr.md](ssr.md) for the per-request client and a worked serialize/hydrate example.
- [fragments.md](fragments.md) for masking and the ` $fragments` marker.
- [directives.md](directives.md) for `@paginate`, `@list` and `@cache`.
- [errors.md](errors.md) for the runtime error classes.
