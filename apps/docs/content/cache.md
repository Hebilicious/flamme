---
title: "Cache"
group: "Core concepts"
order: 4
slug: "cache"
---

# Cache

The cache owns the data. A component that reads a species keeps no copy of the response: the
response is written into a normalized store as records, and every component that read a field of a
record subscribes to that field. A mutation writes the same records, so the mounted readers of those
fields update with no request, and a list and a detail view of one record cannot disagree.

This page is the store's contract: how a record is keyed, which layer answers a read, what a read
result says about the fields it could not fill, how a policy chooses between the cache and the
network, and what a write invalidates.

## Records and key fields

A composite value is a record with a stable id, or an embedded value stored inline in its parent. A
record id is a string in one of three shapes:

| Shape | Example | What it identifies |
| --- | --- | --- |
| `_ROOT_` | `_ROOT_` | The root fields of a query. |
| `Type:keyValue` | `Species:1`, `SpeciesMove:1__tackle` | One record, keyed by its key field values joined with `__`. |
| `Type:parentId:fieldKey` | `Move:Species:1:moves(first: 20)` | An embedded type that a `@paginate` or `@list` field forces into a record. |

Key fields are resolved once, by the compiler, in this order:

1. `@key(fields: ["id"])` on the type in the schema.
2. `types: { Species: { keys: ["id"] } }` in `flamme.config.ts`.
3. `defaultKeys` from the config, which defaults to `['id']`.

The schema directive is the shortest way to say it:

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

`@key` takes a list or a whitespace- or comma-separated string. The compiler injects the resolved key
fields into every selection, so a document never repeats a key by hand, and the table it emits is what
the client is built with:

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core'

export default defineConfig({
  types: {
    // A documentation page has no `id`: key it by slug instead.
    DocPage: { keys: ['slug'] },
    Heading: { keys: ['id'] },
  },
  defaultKeys: ['id'],
})
```

```ts:src/client.ts
import { createFlamme } from '@flamme/vue'
import { cacheKeys, defaultKeys } from '$flamme/runtime'

export const flamme = createFlamme({ fetch, keys: cacheKeys, defaultKeys })
```

A type with more than one `@key`, or a `@key` naming a non-scalar field, is `FLM1015`. An alias that
renames a key field of its parent type is `FLM1021`, because the cache reads the key field's value and
would read the alias instead. `@key` on a document or a definition is reserved and is `FLM1008`. A
keyed type whose selection provides no key field is `FLM1005`.

### Field keys and links

Inside a record, scalar and embedded values sit under an evaluated field key, and composite links sit
under the same key in a separate table. A field key is the field name plus its arguments rendered as
GraphQL literals with the argument names sorted: `species(id: 1)`, `moves(first: 20)`. A `$var` in a
key template is substituted on the read and on the write, so one variable selects one storage slot on
both sides.

A link holds a `RecordId`, a `RecordId[]` or `null`. That is why `Species:1` is one record for every
document that selects it: both documents hold a link to the same record, so a write through either one
updates both.

### Embedded values

A composite with no key field available is embedded. It is written inline into its parent record's
field rather than as a link, and it gets no `$fragments` marker, because it has no record id to be a
reference's parent. `@paginate` and `@list` are the two cases that force a record for an otherwise
embedded type, with the synthetic id above; a connection node id falls back to the connection record
when the node itself is embedded.

## List membership

`@list(name: "FavoriteSpecies")` registers a named ordered list. Membership is an ordered id array
stored as a link array under the synthetic record `` `List:<name>` ``, so a list lives in the same
store as the records it points at.

```gql:src/pages/favorites/+page.gql
query Favorites {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

A mutation changes the membership by spreading the pseudo-fragment the compiler generates for the
list action:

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

`@list(name: X)` generates `X_insert`, `X_remove` and `X_toggle`. A spread named `X_<action>` for a
list that is not registered is `FLM1016`, two lists with one name on different element types is
`FLM1012`, and `@list` on a field that is neither a list nor a connection is `FLM1007`.

The first write of a list field seeds membership from the payload. After that only explicit
operations change it, through the `ListHandle` of `cache.list(name)`:

| Method | What the reader sees |
| --- | --- |
| `insert(recordId, position, options?)` | The record joins the list at the front or the back; an id already present moves instead of repeating. |
| `upsert(recordId, position, options?)` | The record joins the list or moves to the given position. |
| `remove(recordId, options?)` | The record leaves the list and stays in the cache. |
| `toggle(recordId, options?)` | The record joins when absent and leaves when present. |
| `delete(recordId, options?)` | The record leaves the list and is deleted from the cache. |
| `modify(recordId, fields, options?)` | The named fields of the record change. |
| `ids()` | The current membership, in order. |

Every mutating call writes a copy of the membership array into a layer (`options.layer` or the top
layer), so an optimistic list change rolls back with its layer. `cache.list(name)` throws
`UnknownListError` (`FLM4003`) for an unregistered name.

## The layer stack

A read answers from the topmost layer that has the field. The stack has three kinds of layer:

| Layer | What it holds | What the reader sees |
| --- | --- | --- |
| Base, layer 0 | Every confirmed write. It is never removed. | The data a page paints from, and the half a snapshot carries. |
| Optimistic | The payload of a mutation with `optimistic`, until the server answers. | The new value immediately, with `source: 'optimistic'`; a success merges the layer down, a failure rolls it back and the old value returns. |
| Local | The writes `@flamme/local` queued and the server has not confirmed, re-derived on `restore()`. | An offline write reads like any other write: readable at once, durable, still there after a reload. |

- `cache.createLayer(true)` pushes an optimistic layer.
- A layer that deleted a record stops the walk, so the deleted record reads as absent while the layer
  is up.
- `cache.clearLayer(layer, { resolve: true })` merges the layer into the one below and removes it.
- `cache.clearLayer(layer, { resolve: false })` drops the layer. Every field it wrote is marked stale,
  so the reader sees the pre-write value and a `stale: true` read.
- A write through a detached layer lands in the base layer, so a late response is not lost.
- The layers live on `cache.storage.layers`; `Cache` itself has no `layers` member.

## `serialize()` and `hydrate()`

A snapshot is the storage format plus metadata:

| Field | What it holds |
| --- | --- |
| `v` | The format version, `1`. |
| `compiler` | The compiler that produced the artifacts the snapshot was written against. |
| `records`, `links` | The base layer's field and link tables. |
| `lists` | Each registered list, its element type, whether it is a connection, and its ordered ids. |
| `pages` | The cached cursor windows of a `@paginate` document. |
| `fetchedAt` | The latest base-layer write time. |

| Call | What it does |
| --- | --- |
| `client.serialize()` | Writes the base layer to a snapshot. Optimistic layers, and pages that live only in one, are excluded, so a snapshot never contains an unconfirmed write. |
| `client.hydrate(snapshot)` | Validates the whole payload before writing anything, then loads records and links, seeds each list at the base layer, rebuilds the page table and sets the snapshot time. |
| `client.flushNow()` | Delivers the coalesced notifications now instead of on the next microtask. |

`hydrate` rejects a snapshot whose `v` is not `1`, whose `compiler` has a different major, whose
tables have the wrong shape, or whose `fetchedAt` is not a finite number. It throws
`SnapshotVersionMismatchError` (`FLM4005`) and leaves the cache untouched.

There is no `snapshot`, `restore` or `deserialize` method on the client: `serialize()` and `hydrate()`
are the pair. `restore()` belongs to `@flamme/local`'s store, which persists this snapshot next to the
queue of local writes. See [Local-first](/local-first).

```proof
id: warm-cache-paints
claim: A warm cache paints a page with zero requests.
check: warm-cache-paints
expected: The second client answers with the same title as the first and its transport recorded 0 requests.
```

A client built from another client's `serialize()` output answers its first read from the cache, which
is what makes a warmed page paint before the network is consulted.

## What a write invalidates

A subscription indexes the `(record, field)` pairs it reads, so a write notifies the readers of the
fields it touched and nobody else. Notifications are coalesced into one microtask flush; a flush that
re-reads an unchanged value keeps the previous object's identity, so a component that renders the same
data does not re-render. Listener exceptions are collected and reported after the whole flush, so one
bad listener never stops the others.

```proof
id: cache-write-updates-fragment
claim: A cache write updates a mounted fragment with no request, and a second read costs nothing.
check: fragment-sees-cache-write
expected: The mounted child reports the new name after the cache write, and the transport recorded 0 requests.
```

A write that lands on `Species:1.name` reaches the fragment that read that field, with no request in
between, and the next read of the same document is answered from the cache.

| Call | What it invalidates |
| --- | --- |
| `cache.refresh(recordId \| recordIds)` | The named records become stale, and every key that reads them is re-read. |
| `cache.markRecordStale(recordId)` | One record becomes stale. |
| `cache.markTypeStale(type)` | Every known record of the type becomes stale. |
| `cache.delete(recordId, { layer? })` | The record is deleted, and the keys that read it are re-read. |
| `QueryLifecycle.invalidate()` | `_ROOT_` becomes stale and the document is re-read with its previous data. There is no `Cache.invalidate`. |

Staleness is invalidation-driven: `staleTime` defaults to `'infinite'`, and a numeric `staleTime`
makes a field stale once the clock is past its last write by that many milliseconds. Rolling a layer
back drops that layer's write times, so the lower layer's time is visible again.

A subscription receives a `CacheMessage`, either `{ kind: 'update'; data }` or
`{ kind: 'refetch'; session? }`. The registry emits `update`; the query plugin consumes `refetch` by
re-sending with `NetworkOnly`, though nothing emits that branch today.

## What a read returns

Every read and every request produces one frozen result. The four flags a template branches on are
independent: the store never collapses them into a single loading state.

| Flag | What the reader sees |
| --- | --- |
| `data` | The payload to render, or `null` when the store holds nothing for the selection. Errors do not clear it. |
| `fetching` | `true` while a request for these variables is in flight, so a spinner can sit over the data already on screen. |
| `partial` | `true` when a selected field is not in the cache. The field is absent from `data`, so a template that reads it needs a guard. |
| `stale` | The value is on screen but known to be out of date, because it was invalidated or an optimistic layer was rolled back. |

Three more fields of the result answer what the flags do not:

- `source` is where the current data came from: `'cache'`, `'network'`, `'partial'` or `'optimistic'`,
  and `null` before any read or for an empty fragment result.
- `errors` is the response's GraphQL errors or `null`. A transport failure appears there as a
  `FlammeRuntimeError`. It is a value, not a thrown exception, though `throwOnError` turns a data-less
  error into a rejection for `send`.
- `hasNext` is `true` while the transport still has `@defer`/`@stream` patches to deliver, and
  `deferred` carries the per-label state of every incremental target: `'pending'` until its patch is
  merged, then `'ready'`. Both are `false` and empty for a document without incremental directives,
  including one a server answered in full.

`partial` is computed as `reportPartial(read.partial, artifact.partial ?? config.partial)`, so
`@cache(partial: true)` declares a missing field acceptable for that document. A result whose
observable fields are all `Object.is` equal to the previous result is returned as the previous object,
so an identical read does not notify the component that holds it.

```proof
id: partial-read-reports-partial
claim: A read whose selected fields are not all cached reports `partial` instead of pretending to be complete.
check: partial-read-reports-partial
expected: The same document read twice, with the second read's field missing from the cache, reports `partial: true` and the missing field is absent.
```

The check reads the same document twice, with the second read's field missing from the cache, so a
result that leaves a field out has to say so rather than look complete.

## Cache policies

`CachePolicy` is `'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'`. The effective
policy is `explicit ?? artifact.policy ?? client.config.cachePolicy`, and the client default is
`'CacheOrNetwork'`.

| Policy | What the reader sees |
| --- | --- |
| `CacheOrNetwork` | The cached value when there is one, complete and fresh. A request otherwise: nothing cached, no data, or a partial or stale read. |
| `NetworkOnly` | The request always runs, and its response is written with the selection. The page is as fresh as the last answer. |
| `CacheAndNetwork` | The cached value paints immediately, then the request refreshes the same records in the background. A page request ignores this policy. |
| `CacheOnly` | The cache answers, or the read reports `partial: true`, `source: 'cache'`, `errors: [CACHE_MISS]` and `fetching: false`. No request is ever sent, and a miss never rejects. |

`CACHE_MISS` is the frozen object `{ message: 'CacheMiss' }`, tested by identity with `isCacheMiss`.
It is the one entry in `errors` that is not a failure.

Set the policy per document with `@cache(policy: ...)` and the default with `defaultCachePolicy` in
the config. `@cache` on a fragment is `FLM1008`; on a mutation or a subscription it is `FLM1011`, a
warning, and has no effect.
