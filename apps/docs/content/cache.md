---
title: "Cache"
group: "Core concepts"
order: 4
slug: "cache"
---

# Cache

The cache owns the data. A component that reads a species keeps no copy of the response: it is
written into a normalized store as records, and every component that read a field of a record
subscribes to that field. A mutation writes the same records, so the mounted readers of those
fields update with no request, and a list and a detail view of one record cannot disagree.

## Records and key fields

A composite value is a record with a stable id, or an embedded value stored inline in its parent. A
record id is a string in one of three shapes:

| Shape                    | Example                              | What it identifies                                                         |
| ------------------------ | ------------------------------------ | -------------------------------------------------------------------------- |
| `_ROOT_`                 | `_ROOT_`                             | The root fields of a query.                                                |
| `Type:keyValue`          | `Species:1`, `SpeciesMove:1__tackle` | One record, keyed by its key field values joined with `__`.                |
| `Type:parentId:fieldKey` | `Move:Species:1:moves(first: 20)`    | An embedded type that a `@paginate` or `@list` field forces into a record. |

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
import { defineConfig } from '@flamme-graphql/core'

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
import { createFlamme } from '@flamme-graphql/vue'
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
field instead of as a link, and it gets no `$fragments` marker, since no record id exists to be a
reference's parent. `@paginate` and `@list` are the two cases that force a record for an otherwise
embedded type, with the synthetic id above; a connection node id falls back to the connection record
when the node itself is embedded.

Inlining stops at the value: a **keyed** composite reached _through_ an embedded value is still a
record. Its id is stored in the embedded value in place of the object (`node: "Move:1"`), so a
`node { ...SpeciesPreview }` spread under an embedded edge gets the same `$fragments` reference it
gets anywhere else, and the child reads the record the id names.

When two documents write different selections into the same embedded field, the cache preserves
fields the narrower selection did not ask for: single embedded objects merge field by field, and
embedded arrays merge element by element when elements match on a unique key-like scalar (`id`,
`slug`, `key`, `uuid`, `uid`, `code`, `name`) or by position when lengths match. In development, the
runtime logs a warning pointing to the missing `keys` configuration. If an update still leaves a
subscribed `CacheOrNetwork` or `CacheAndNetwork` query partial (for example, a new unkeyed element
whose wider fields were never fetched), the query refetches instead of delivering incomplete data.

## List membership

`@list(name: "FavoriteSpecies")` registers a named ordered list. Membership is an ordered id array
stored as a link array under the synthetic record `` `List:<name>` ``, so a list lives in the same
store as the records it points at. `@paginate(name:)` enrols a connection in the same system, which is
how a mutation can target a paginated connection.

```gql:src/pages/favorites/+page.gql
query Favorites {
  favorites(status: "active") @list(name: "FavoriteSpecies") {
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

`@list(name: X)` and `@paginate(name: X)` generate four spreads: `X_insert`, `X_remove`, `X_toggle`
and `X_upsert`. A spread named `X_<action>` for a list that is not registered is `FLM1016`, two lists
with one name on different element types is `FLM1012`, and `@list` on a field that is neither a list nor
a connection is `FLM1007`.

The four operations differ in one place each:

| Operation     | What the reader sees                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `...X_insert` | The record joins the list, at the position `@append`, `@prepend` or `defaultListPosition` asks for. An id already present moves to that position. |
| `...X_upsert` | A record that is already a member keeps its place and nothing moves; a record that is not joins.                                                  |
| `...X_toggle` | A member leaves, a non-member joins at the end.                                                                                                   |
| `...X_remove` | The record leaves the list and stays in the cache.                                                                                                |

The first write of a list field seeds membership from the payload. After that only explicit operations
change it, through the `ListHandle` of `cache.list(name)`:

| Method                                 | What the reader sees                                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `insert(recordId, position, options?)` | The record joins the list at the front or the back; an id already present moves instead of repeating. |
| `upsert(recordId, position, options?)` | The record joins the list, unless it is already a member, in which case nothing changes.              |
| `remove(recordId, options?)`           | The record leaves the list and stays in the cache.                                                    |
| `toggle(recordId, options?)`           | The record joins when absent and leaves when present.                                                 |
| `delete(recordId, options?)`           | The record leaves the list and is deleted from the cache.                                             |
| `modify(recordId, fields, options?)`   | The named fields of the record change.                                                                |
| `ids()`                                | The current membership, in order.                                                                     |

Every mutating call writes a copy of the membership array into a layer (`options.layer` or the top
layer), so an optimistic list change rolls back with its layer. `cache.list(name)` throws
`UnknownListError` (`FLM4003`) for an unregistered name.

### Which instance an operation reaches

A list name has one membership array, but a **connection** of that name can live in more than one place:
every `(record, field)` pair a document wrote it under is a site the cache remembers, most recent first.
Three directives decide the target, and the operation carries the answer:

| Written on the spread | What the operation records | What it reaches                                                     |
| --------------------- | -------------------------- | ------------------------------------------------------------------- |
| nothing               | `target: 'single'`         | the most recently written site, or the list itself for a plain list |
| `@allLists`           | `target: 'all'`            | every remembered site of the name                                   |
| `@listID(value: $id)` | the resolved opaque id     | the site that id encodes                                            |

An opaque list id is `<parentRecordId>::<listName>`, and a field marked `@includeListID` puts it on the
value its read returns, as `__id`. A component passes that string back as a mutation variable. An id the
cache does not hold falls back to the site the list name resolves to and warns in development, because
dropping the operation would be worse than applying it to the wrong instance of the right list.

`@listTarget(name: "…")` is the fourth way: it retargets the operation to a different **list**, and its
target is `'single'`. It cannot sit beside `@allLists` (`FLM1042`).

### The filters an operation applies under

When a list field has arguments, the write that seeds it stores them, resolved, with the membership:
`favorites(status: "active")` stores `{ status: 'active' }`. A list-operation spread's `@when` and
`@when_not` are compared against those stored values by deep equality, so a mutation applies its
operation only to the list whose own arguments match. A skipped operation writes no membership and no
edge, but the payload the mutation returned is still written. The compiler side
of this is in [Directives](/directives#when-and-when-not).

## Pagination

A paginated field keeps its pages in the cache, not in a component. Where they land depends on the mode
the compiler recorded:

| Mode         | Where a page goes                                     | What a second visit costs                      |
| ------------ | ----------------------------------------------------- | ---------------------------------------------- |
| `SinglePage` | a record keyed by the page's own cursor arguments     | nothing: the page is adopted from the cache    |
| `Infinite`   | one `::paginated` record, pages appended or prepended | one request per page, and the pages accumulate |

The field key ends in `::paginated` and keeps the arguments the document wrote, so every page of one
document merges into the same slot: `friends(first: 2)::paginated`. In `Infinite` mode the compiler also
writes `updates: ['append']` on the connection's `edges`, or on the field itself for an offset list,
which is what makes the second page merge instead of replacing the first; `SinglePage` writes no merge
direction, because it replaces its window. A page request for an `Infinite` document is `NetworkOnly`; a
`SinglePage` document follows its own policy.

`useQuery` and `usePaginatedFragment` own the arithmetic: `loadNextPage()` reads the cursor out of the
connection's `pageInfo` and sends `first`/`after` (or `last`/`before` going back), with `last: null` and
`before: null` in the forward direction so the page variables are always all four. An **offset** list
has no cursors: its pages are appended to the field's own array, `loadNextPage()` sends `{ offset, limit }`
with the offset taken from how many entries are already loaded, and there is no `pageInfo` and no
backward page.

An offset field is its own array, so `countPage` is its length; a connection's pages live in the
`::paginated` record, and `Client.connection(artifact)` returns the snapshot a handle reads: the ids, the
edges with their cursors, the `pageInfo` and whether the read was complete.

### The edge an insert synthesizes

A connection membership change has to reach the `edges` array before any refetch, so the cache writes the
edge the server would have sent:

```ts
{ __typename: 'SpeciesEdge', node: { /* the record the payload wrote */ } }
```

There is **no cursor** on that edge: the server has not issued one. The read path knows the
shape: a missing `cursor` at the edge position is the synthesized-edge marker rather than partial data,
so the edge is readable, `edges` reflects the insert immediately, and the next real page request replaces
it with the server's own edge. A remove drops the edge that points at the node, and a plain list has no
edges to synthesize at all.

### Page boundaries for paginated inserts

On a paginated list or connection (`@paginate`), an insert checks whether the target edge still has
unloaded pages:

- **Append while `hasNextPage` is `true`** (or after a full offset page) holds the inserted record in
  a layer-scoped pending tail instead of appending it into the middle of the loaded window.
- **Prepend while `hasPreviousPage` is `true`** (or while an offset window starts past `0`) holds the
  inserted record in a layer-scoped pending head, keeping multiple prepends in newer-first order.
- As later pages arrive, any held id the server returns is deduplicated out of the pending edge. Once
  the edge reaches its end (`hasNextPage: false` or `hasPreviousPage: false`, or a short offset page),
  remaining held inserts flush into the visible list and synthesize their edges in order.
- Because held edges live in the cache's layer stack, rolling back an optimistic layer drops any
  inserts held in that layer automatically.
- Streams that must display new items immediately regardless of page boundaries (chat, activity feeds)
  can opt in with `insert: 'visible'` on the list spec, list operation, or `ListHandle` call
  (`cache.list(name).insert(id, 'last', { insert: 'visible' })`).

## The layer stack

A read answers from the topmost layer that has the field. The stack has three kinds of layer:

| Layer         | What it holds                                                                                          | What the reader sees                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Base, layer 0 | Every confirmed write. It is never removed.                                                            | The data a page paints from, and the half a snapshot carries.                                                                               |
| Optimistic    | The payload of a mutation with `optimistic`, until the server answers.                                 | The new value immediately, with `source: 'optimistic'`; a success merges the layer down, a failure rolls it back and the old value returns. |
| Local         | The writes `@flamme-graphql/local` queued and the server has not confirmed, re-derived on `restore()`. | An offline write reads like any other write: readable at once, durable, still there after a reload.                                         |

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

| Field              | What it holds                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v`                | The format version, `2`. A version-1 snapshot spelled an enum literal in a field key unquoted (`name(format: Slug)`), so it is refused rather than read with every such key missing. |
| `compiler`         | The compiler that produced the artifacts the snapshot was written against.                                                                                                           |
| `records`, `links` | The base layer's field and link tables.                                                                                                                                              |
| `lists`            | Each registered list, its element type, whether it is a connection, and its ordered ids.                                                                                             |
| `pages`            | The cached cursor windows of a `@paginate` document.                                                                                                                                 |
| `fetchedAt`        | The latest base-layer write time.                                                                                                                                                    |

| Call                       | What it does                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client.serialize()`       | Writes the base layer to a snapshot. Optimistic layers, and pages that live only in one, are excluded, so a snapshot never contains an unconfirmed write.                 |
| `client.hydrate(snapshot)` | Validates the whole payload before writing anything, then loads records and links, seeds each list at the base layer, rebuilds the page table and sets the snapshot time. |
| `client.flushNow()`        | Delivers the coalesced notifications now instead of on the next microtask.                                                                                                |

`hydrate` rejects a snapshot whose `v` is not `2`, whose `compiler` has a different major, whose
tables have the wrong shape, or whose `fetchedAt` is not a finite number. It throws
`SnapshotVersionMismatchError` (`FLM4005`) and leaves the cache untouched.

For server rendering, `client.cache.serializeJSON()` shares field names across records
with the same scalar fields. For other shapes it emits ordinary snapshot JSON.
Pass the string to `client.cache.hydrateJSON(text)` on the browser. When embedding
the string in a script element, escape each `<` as the six characters `\u003c`
so a field value cannot close the element.

There is no `snapshot`, `restore` or `deserialize` method on the client: `serialize()` and `hydrate()`
are the pair. `restore()` belongs to `@flamme-graphql/local`'s store, which persists this snapshot next to the
queue of local writes. See [Local-first](/local-first).

```proof
id: warm-cache-paints
claim: A warm cache paints a page with zero requests.
check: warm-cache-paints
expected: The second client answers with the same title as the first and its transport recorded 0 requests.
```

A client built from another client's `serialize()` output answers its first read from the cache, so a
warmed page paints before the network is consulted.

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

A write that lands on `Species:1.name` reaches the fragment that read that field with no request in
between, and the next read of the same document is answered from the cache.

| Call                                   | What it invalidates                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `cache.refresh(recordId \| recordIds)` | The named records become stale, and every key that reads them is re-read.                                  |
| `cache.markRecordStale(recordId)`      | One record becomes stale.                                                                                  |
| `cache.markTypeStale(type)`            | Every known record of the type becomes stale.                                                              |
| `cache.delete(recordId, { layer? })`   | The record is deleted, and the keys that read it are re-read.                                              |
| `QueryLifecycle.invalidate()`          | `_ROOT_` becomes stale and the document is re-read with its previous data. There is no `Cache.invalidate`. |

Staleness is invalidation-driven: `staleTime` defaults to `'infinite'`, and a numeric `staleTime`
makes a field stale once the clock is past its last write by that many milliseconds. Rolling a layer
back drops that layer's write times, so the lower layer's time is visible again.

A subscription receives a `CacheMessage`, either `{ kind: 'update'; data }` or
`{ kind: 'refetch'; session? }`. The registry emits `update`; the query plugin consumes `refetch` by
re-sending with `NetworkOnly`, though nothing emits that branch today.

## What a read returns

Every read and every request produces one frozen result. The four flags a template branches on are
independent: the store never collapses them into a single loading state.

| Flag       | What the reader sees                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `data`     | The payload to render, or `null` when the store holds nothing for the selection. Errors do not clear it.                      |
| `fetching` | `true` while a request for these variables is in flight, so a spinner can sit over the data already on screen.                |
| `partial`  | `true` when a selected field is not in the cache. The field is absent from `data`, so a template that reads it needs a guard. |
| `stale`    | The value is on screen but known to be out of date, because it was invalidated or an optimistic layer was rolled back.        |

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

## Cache policies

`CachePolicy` is `'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'`. The effective
policy is the first of the send policy, artifact policy and explicit client policy. When all three are absent, mutations use `NetworkOnly` so repeating an edit sends a new request after the previous one settles. Queries default to `CacheOrNetwork`.

A plain one-shot `client.query` reads a snapshot without subscribing to future changes. Use `client.observe` for live updates. A plain network-only `client.mutate` can return the masked result as soon as the confirmed layer merges. Custom plugins and lifecycles still run.

| Policy            | What the reader sees                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CacheOrNetwork`  | The cached value when there is one, complete and fresh. A request otherwise: nothing cached, no data, or a partial or stale read.                                           |
| `NetworkOnly`     | The request always runs, and its response is written with the selection. The page is as fresh as the last answer.                                                           |
| `CacheAndNetwork` | The cached value paints immediately, then the request refreshes the same records in the background. A page request ignores this policy.                                     |
| `CacheOnly`       | The cache answers, or the read reports `partial: true`, `source: 'cache'`, `errors: [CACHE_MISS]` and `fetching: false`. No request is ever sent, and a miss never rejects. |

`CACHE_MISS` is the frozen object `{ message: 'CacheMiss' }`, tested by identity with `isCacheMiss`.
It is the one entry in `errors` that is not a failure.

Set the policy per document with `@cache(policy: ...)` and the default with `defaultCachePolicy` in
the config. `@cache` on a fragment is `FLM1008`; on a mutation or a subscription it is `FLM1011`, a
warning, and has no effect.
