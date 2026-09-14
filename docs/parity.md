---
title: "Comparison"
---

# Comparison

A capability matrix for Flamme against the clients and code generators a Vue team is likely to weigh
it against: **Relay** (React), **Houdini** (Svelte and React), **urql** (with
`@urql/exchange-graphcache`), **graphql-codegen**'s client preset and **gql.tada**. One row per
capability, one column per tool, one marker per cell; the note under each table carries the
substance, the page links and the named limits.

`Yes` means implemented and shipped in the tool or its own packages. `Partial` means implemented
with a named limit, or provided by an optional companion package, and the note names the limit. `No`
means not provided. `Unverified` means the evidence gathered for this page does not settle the
claim, and the note says what would settle it. On the bundle-size row only, `Yes` means a
reproducible figure is stated below, `Partial` means only a build-tooling figure exists, and
`Unverified` means no figure could be established.

## Compile and types

| Capability | Flamme | Relay | Houdini | urql | Codegen preset | gql.tada |
| --- | --- | --- | --- | --- | --- | --- |
| Compiler and codegen model | [Yes](#compile-and-codegen-model) | [Yes](#compile-and-codegen-model) | [Yes](#compile-and-codegen-model) | [No](#compile-and-codegen-model) | [Yes](#compile-and-codegen-model) | [Partial](#compile-and-codegen-model) |
| Fragment masking | [Yes](#fragment-masking) | [Yes](#fragment-masking) | [Yes](#fragment-masking) | [Partial](#fragment-masking) | [Partial](#fragment-masking) | [Partial](#fragment-masking) |
| Fragment colocation | [Yes](#fragment-colocation) | [Yes](#fragment-colocation) | [Yes](#fragment-colocation) | [Yes](#fragment-colocation) | [Yes](#fragment-colocation) | [Yes](#fragment-colocation) |
| Unused or unreachable fragment diagnostics | [Yes](#unused-or-unreachable-fragment-diagnostics) | [Partial](#unused-or-unreachable-fragment-diagnostics) | [No](#unused-or-unreachable-fragment-diagnostics) | [Partial](#unused-or-unreachable-fragment-diagnostics) | [Partial](#unused-or-unreachable-fragment-diagnostics) | [Partial](#unused-or-unreachable-fragment-diagnostics) |
| Type inference source | [Yes](#type-inference-source) | [Yes](#type-inference-source) | [Yes](#type-inference-source) | [Yes](#type-inference-source) | [Yes](#type-inference-source) | [Yes](#type-inference-source) |

### Compile and codegen model

**Flamme** compiles ahead of time: `@flamme/core` writes one artifact module per document under
`.flamme/artifacts/`, driven by the Vite plugin or by `flamme generate`. An artifact carries the
printed document, the selection tree the cache reads and a hash; `graphql()` throws when a template
was not compiled away, so the browser never parses a document. See
[Getting started](/getting-started) and [Concepts](/concepts).

**Relay** ships the same shape as a Rust compiler distributed as prebuilt per-platform binaries in
`relay-compiler` 21.0.1. It reads `relay.config.json` (or a `relay` key in `package.json`), runs
`--watch` or `--validate`, and writes one generated module per document into `__generated__/` next
to the source (or into `artifactDirectory`), holding the reader and normalization AST, the printed
operation in `params.text`, a `SignedSource` hash and the generated types. `babel-plugin-relay`
replaces each `graphql` tagged template with a require of that module; without the transform the tag
throws at runtime.

**Houdini** is build time only: a Node orchestrator drives Go plugins and writes
`.houdini/artifacts/<Name>.ts`, framework stores, typed `graphql()` overloads, the schema and
enum files, and a `queries.json` manifest. `graphql()` throws when the preprocessor is missing.

**urql** has no compiler and no urql-authored codegen. `gql` and `createRequest` parse at runtime
with `@0no-co/graphql.web` and memoize parsed documents in a module-level map; the official codegen
path is the client preset, which is a separate package.

The **codegen client preset** writes a generated directory: `graphql.ts`, `gql.ts`,
`fragment-masking.ts`, `index.ts` and optionally `persisted-documents.json`. Generated
`graphql(source)` is an exact-string lookup in that map, so nothing is parsed at runtime.

**gql.tada** writes no per-document files: the TypeScript plugin or the CLI writes one
`graphql-env.d.ts` schema typings file, and the checker derives each document's types from it;
`gql-tada turbo` pre-evaluates a shared per-document type cache. The runtime still parses:
`graphql()` calls `parse()` and returns a `DocumentNode`, with no cache.

### Fragment masking

**Flamme** enforces masking at runtime. A masked read writes a ` $fragments` entry holding a
`{ parent, variables }` reference instead of the spread's fields, the generated `$key` type carries a
required brand, and `.flamme/props.ts` emits `is<Name>Key(value)` and `<Name>Prop` so a component
rejects a lookalike object rather than rendering empty. Masking is on by default
(`defaultFragmentMasking: 'enable'`) and a spread opts out with `@mask_disable`. See
[Fragments](/fragments) and [Limitations](/limitations) for the unmarked-value edge.

**Relay** enforces it at runtime and in types: a spread reads into
`{__id, __fragments, __fragmentOwner}`, `useFragment` reads the child's own reader AST from the
store, and the docs state that the value passed to the child does not contain the data the child
declared. The generated fragment reference is opaque (`X$key`), the parent field carries
`FragmentRefs<...>`, and the opt-outs are `@relay(mask: false)` and `@inline` with `readInlineData`.

**Houdini** enforces it at runtime in the cache read through the `visible` flag (a masked field is
skipped), on by default and overridable per spread with `@mask_disable` / `@mask_enable`. Its
fragment reference type is the fragment name plus a ` $fragments` shape.

**urql** has no fragment concept and no `useFragment`; `maskTypename` was removed in
`@urql/core` 5. Masking exists only if the project adds the client preset, whose `useFragment` is a
types-only cast.

The **codegen client preset** masks at the type level only. `FragmentType<T>` carries an **optional**
` $fragmentRefs` brand, so `{}` also satisfies it, the generated `useFragment` is a cast, and runtime
data is never stripped.

**gql.tada** masks at the type level only. The reference is a symbol-keyed brand and both
`readFragment` and `maskFragments` are identity functions; `@_unmask` or `disableMasking: true`
removes the brand.

### Fragment colocation

Every tool here colocates: **Flamme** declares a fragment inline in the component that reads it with
`graphql()`, while a query is a route contract and a query written in a component is `FLM1027`
(see [Fragments](/fragments)); **Relay** documents the fragment-in-the-component pattern with types
imported from the generated module; **Houdini** allows the fragment beside the component, inline in
a `graphql()` template in `.svelte` or `.tsx`, or in a `.gql` file; **urql** colocated fragments use
`gql` or the generated `graphql()`; the **client preset** and **gql.tada** both document the same
pattern.

### Unused or unreachable fragment diagnostics

**Flamme** ships three compile-time checks and one query surface: `FLM1002` for a fragment no
operation can reach, `FLM1001` for a spread of a fragment that does not exist, `FLM1023` for a
spread on an embedded type that has no key fields, and `flamme refs <Fragment>` for the reverse
spread lookup. See [Errors](/errors) and [Agents and CI](/agents-and-ci).

**Relay** is Partial: `eslint-plugin-relay` 2.1.0 ships `relay/unused-fields` and
`relay/must-colocate-fragment-spreads`, but the compiler has no diagnostic for a fragment that is
defined and never spread; compiling a module whose only fragment had no spread produced artifacts
with no diagnostic, and the compiler's own diagnostic set names `UndefinedFragment` (a spread of a
missing fragment), not an unspread definition.

**Houdini** is No: its validation rule list has no fragment-reachability check, and the only unused
diagnostic is `Variable '$x' is defined but never used`.

**urql** is Partial: urql ships no diagnostic, and unused-fragment and unused-field warnings come
from the external `@0no-co/graphqlsp` plugin.

The **codegen client preset** is Partial: the preset ships no diagnostics, and coverage comes from
`@0no-co/graphqlsp` or `@graphql-eslint/eslint-plugin` (`no-unused-fragments`, `no-unused-fields`).
The CLI does validate documents at build time and fails hard.

**gql.tada** is Partial: GraphQLSP reports unused co-located fragments (code 52003) and unused fields
(52005), but the codes are undocumented on the docs site and the co-located check only works for call
expressions.

### Type inference source

**Flamme** generates per-document artifacts: `$data`, `$key`, `$result`, `$input` and `$unmasked`,
plus the `props.ts` descriptors. **Relay** generates per-document types: `X$data`, `X$variables`,
the opaque `X$key` and `FragmentRefs<...>`, with an opt-in document type registry. **Houdini**
generates `<Name>$result`, `$input`, `$data` and `$optimistic` plus per-document `graphql()`
overloads. **urql** makes `TypedDocumentNode` first class in `DocumentInput` and takes explicit
generics on its hooks. The **client preset** generates `graphql.ts` types plus a `gql.ts`
string-to-document overload map; an unregenerated document degrades to `unknown` rather than to a
precise error. **gql.tada** derives types in the checker from `graphql-env.d.ts`, with no generated
files per document, and warns that checking slows as documents accumulate.

None of the three compiler-first tools uses `TypedDocumentNode`. See
[reuse or reimplementation](#graphql-codegen-and-gql-tada-reuse-or-reimplementation) below.

## Runtime and data

| Capability | Flamme | Relay | Houdini | urql | Codegen preset | gql.tada |
| --- | --- | --- | --- | --- | --- | --- |
| Normalized cache | [Yes](#normalized-cache) | [Yes](#normalized-cache) | [Yes](#normalized-cache) | [Partial](#normalized-cache) | [No](#normalized-cache) | [No](#normalized-cache) |
| Key configuration | [Yes](#key-configuration) | [Yes](#key-configuration) | [Yes](#key-configuration) | [Yes](#key-configuration) | [No](#key-configuration) | [No](#key-configuration) |
| Lists and connections | [Yes](#lists-and-connections) | [Yes](#lists-and-connections) | [Yes](#lists-and-connections) | [Partial](#lists-and-connections) | [No](#lists-and-connections) | [No](#lists-and-connections) |
| Query-level cursor pagination | [Yes](#query-level-cursor-pagination) | [No](#query-level-cursor-pagination) | [Yes](#query-level-cursor-pagination) | [Partial](#query-level-cursor-pagination) | [No](#query-level-cursor-pagination) | [No](#query-level-cursor-pagination) |
| Fragment-level cursor pagination | [No](#fragment-level-cursor-pagination) | [Partial](#fragment-level-cursor-pagination) | [Partial](#fragment-level-cursor-pagination) | [No](#fragment-level-cursor-pagination) | [No](#fragment-level-cursor-pagination) | [No](#fragment-level-cursor-pagination) |
| Offset pagination | [No](#offset-pagination) | [No](#offset-pagination) | [Yes](#offset-pagination) | [Partial](#offset-pagination) | [No](#offset-pagination) | [No](#offset-pagination) |
| Optimistic updates and rollback | [Yes](#optimistic-updates-and-rollback) | [Partial](#optimistic-updates-and-rollback) | [Partial](#optimistic-updates-and-rollback) | [Yes](#optimistic-updates-and-rollback) | [No](#optimistic-updates-and-rollback) | [No](#optimistic-updates-and-rollback) |
| Optimistic temporary ids | [Yes](#optimistic-temporary-ids) | [Partial](#optimistic-temporary-ids) | [Yes](#optimistic-temporary-ids) | [Unverified](#optimistic-temporary-ids) | [No](#optimistic-temporary-ids) | [No](#optimistic-temporary-ids) |
| Subscriptions | [Yes](#subscriptions) | [Partial](#subscriptions) | [Partial](#subscriptions) | [Partial](#subscriptions) | [No](#subscriptions) | [No](#subscriptions) |
| `@defer` / `@stream` | [Yes](#deferred-and-streamed-payloads) | [Partial](#deferred-and-streamed-payloads) | [No](#deferred-and-streamed-payloads) | [Partial](#deferred-and-streamed-payloads) | [Partial](#deferred-and-streamed-payloads) | [Partial](#deferred-and-streamed-payloads) |
| Persisted queries | [Partial](#persisted-queries) | [Partial](#persisted-queries) | [Partial](#persisted-queries) | [Partial](#persisted-queries) | [Partial](#persisted-queries) | [Partial](#persisted-queries) |

### Normalized cache

**Flamme** stores records under `Type:key` ids with layered storage (optimistic layers hold
overrides), a refcounted, microtask-coalesced read subscription registry behind `Cache.subscribe`,
and one in-memory backend. See [Cache](/cache) and [Limitations](/limitations) for the single
backend.

**Relay** builds the store into `relay-runtime`: `Store`, `RecordSource`, refcounted roots, GC and
optimistic layers, with no separate cache package. Record ids come from `defaultGetDataID`, which
returns `id` (with a `Viewer` special case) and nothing else; there is no `_id` fallback.

**Houdini** builds the cache into the `houdini` package runtime, with `defaultKeys` of `['id']`,
per-type keys and a built-in `Node` entry. There is no `_id` fallback.

**urql** is Partial: core's `cacheExchange` is a document cache, and normalization needs the
separate `@urql/exchange-graphcache` package.

The **client preset** and **gql.tada** are No: neither ships a cache or a client, and caching is the
chosen client's job.

### Key configuration

**Flamme** resolves key fields in this order: schema `@key`, then `types: { <Type>: { keys } }`,
then `defaultKeys`, then `['id']`, and emits the result as `cacheKeys`. A configured key set is a
contract: a payload that cannot satisfy it raises `MissingRecordError` in development.

**Relay** resolves ids through `defaultGetDataID` (the `id` field), overridable per environment with
`getDataID`, and constrained at compile time by `schemaConfig.nodeInterfaceIdField` (default `id`)
and `nonNodeIdFields`. There is no `_id` fallback.

**Houdini** uses `types[<Type>].keys`, falling back to `defaultKeys` and then `['id']`, with an
optional per-type `resolve`.

**urql** is the one that also accepts `_id`: graphcache resolves through a `keys` config, else `id`,
else `_id`, and exposes `cache.keyOfEntity`. The **client preset** and **gql.tada** are No: key
configuration belongs to the cache, which neither ships.

### Lists and connections

**Flamme** ships `@list(name:)`, the generated list pseudo-fragments `_insert`, `_remove` and
`_toggle`, the `@append` / `@prepend` positions, `@listTarget(name:)`, and the
`defaultListPosition` / `defaultListTarget` config fallbacks. See [Directives](/directives).

**Relay** ships `@connection(key:, filters:)` and `@stream_connection(key:, initial_count:)`, the
imperative `ConnectionHandler` API (`getConnection`, `insertEdgeAfter`, `insertEdgeBefore`,
`createEdge`, `buildConnectionEdge`), and the declarative `@appendNode`, `@prependNode`,
`@appendEdge`, `@prependEdge`, `@deleteEdge` and `@deleteRecord` directives.

**Houdini** ships `@list(connection:, name:)`, which generates list fragments for mutation
responses, plus `@prepend` / `@append`, `@parentID`, `@listID`, `@includeListID`, `@allLists`,
`@when`, `@when_not` and `@dedupe`.

**urql** is Partial: none of Relay's list directives exist, and graphcache's own local directives are
`@_optional` and `@_required` plus user-registered ones. Lists are normalized and edges are
deduped, but dedupe needs keys, and edits are imperative API calls (`cache.updateQuery`,
`cache.link`, `cache.invalidate`, `cache.writeFragment`).

The **client preset** and **gql.tada** are No: neither has a connection helper. The preset's only
`connection` token strips Apollo's `@connection` when printing persisted documents, and GraphQLSP
merely whitelists Relay's directive names so validation ignores them.

### Query-level cursor pagination

**Flamme** is Yes. `@paginate` on a query field binds the four cursor arguments (`first`, `after`,
`last`, `before`) to variables, so each page is a real request; `mode: SinglePage` keys every page by
its own cursor arguments (an already-seen page is a cache hit) and `Infinite` merges every page into
one `::paginated` record. `loadNextPage` and `loadPreviousPage` drive it. See
[Directives](/directives) and [Router](/router).

**Relay** is No. Its pagination works with fragments only, and the docs say so explicitly: to page a
query-level connection you refactor the field out into a fragment on `Query`.

**Houdini** is Yes: `@paginate(name:, mode:)` on a query field, with the strategy detected from the
field's arguments (`first` / `after` versus `limit` / `offset`), `defaultPaginateMode`, and cursor
handlers.

**urql** is Partial. `relayPagination()` and `simplePagination()` do ship, in the
`@urql/exchange-graphcache/extras` subpath, as field- or type-level cache resolvers or as
`@_relayPagination` / `@_simplePagination` document directives, and neither needs `@connection`. The
named limits are documented: they are "not meant to implement infinite pagination for any app",
deleting old pages from the cache selectively may be difficult, and a paginated type must
consistently return nodes or edges. There is no component-owned pagination API; the documented
pattern renders one `useQuery` per page and reads the merged list.

The **client preset** and **gql.tada** are No: no pagination helper exists at either level.

### Fragment-level cursor pagination

**Flamme** is No, and the boundary is deliberate: `@paginate` inside a fragment definition is a
compile error, `FLM1008`, and the message names the companion document it would generate,
`<FragmentName>_Pagination_Query`. The name is reserved so that enabling the feature later changes
no generated path or type name. Query-level pagination is the supported path. See
[Limitations](/limitations).

**Relay** is Partial. Fragment-level cursor pagination is the only level it supports:
`usePaginationFragment(fragment, ref)` returns `data`, `loadNext`, `loadPrevious`, `hasNext`,
`hasPrevious`, `isLoadingNext`, `isLoadingPrevious` and `refetch`. The named limits: the field needs
`@connection`, the fragment needs `@refetchable(queryName:)` to autogenerate the pagination query,
and that only applies to fragments on `Viewer`, `Query` or a type implementing `Node`.

**Houdini** is Partial, in both bindings: Svelte uses `paginatedFragment` with `data`, `loading`,
`pageInfo`, `partial`, `loadNextPage` and `loadPreviousPage`, React uses `useFragmentHandle`
returning `{ data, loadNext, loadPrevious, pageInfo }`, and a companion
`<FragmentName>_Pagination_Query` document is generated. The named limits: the fragment must be on a
type Houdini can re-resolve (`Node` or a configured `resolve`), `@refetchable` and `@paginate` on one
fragment is a compile error, and a paginated field cannot sit inside a `@list` field.

**urql** is No: no fragment or component-owned pagination exists; a component owns its page only by
rendering another `useQuery`.

The **client preset** and **gql.tada** are No.

### Offset pagination

**Flamme** is No. The compiler plans the four cursor arguments (`first`, `after`, `last`, `before`)
and the page cache keys connections by cursor arguments; `limit` and `offset` appear nowhere in the
pagination path.

**Relay** is No. There is no offset helper: an offset list is a plain field merged by an updater.

**Houdini** is Yes: `refetch.method` is `'cursor'` or `'offset'`, detected from the field's
arguments, with handlers for both.

**urql** is Partial: `simplePagination()` handles offset and limit, under the same field-level
resolver limits named on the query-level row.

The **client preset** and **gql.tada** are No.

### Optimistic updates and rollback

**Flamme** is Yes. `useMutation({ optimistic })` applies an optimistic layer before the request and
rolls it back on error or abort, and `@optimisticKey` writes a record, its list membership and every
link to it under a generated id. See [Cache](/cache) and [Directives](/directives).

**Relay** is Partial: `optimisticResponse` and `optimisticUpdater` write an optimistic layer that is
rolled back when the mutation succeeds or errors. The named limit: optimistic responses cannot be
returned at all for operations using `@defer`, `@stream` or `@stream_connection`.

**Houdini** is Partial: `mutate(variables, { optimisticResponse })` writes a layer that is replaced
by the real response or reverted on failure. The named limit: the generated optimistic type excludes
fields that come from spread fragments, so those fields must be repeated in the mutation selection.

**urql** is Yes: graphcache's `optimistic` config writes a layer that is reverted once the API result
arrives.

The **client preset** and **gql.tada** are No: neither ships a mutation layer.

### Optimistic temporary ids

**Flamme** is Yes. `@optimisticKey` marks the field that will hold a created record's server id; the
compiler flags it and the runtime stamps `@@optimistic:<n>` into an unresolved optimistic payload,
writes the record, its list membership and its links under that id, and on confirmation remaps the
record and every reference to the server id, with the confirmed values winning. `isOptimisticId` and
`OPTIMISTIC_ID_PREFIX` are exported so an app can render a pending row.

**Relay** is Partial: an optimistic record can be created under a client id
(`store.create(id, 'Comment')`, with ids like `client:new_comment:<random>`), but no automatic
temp-id-to-server-id remap is documented or present. The optimistic layer is discarded and the server
payload is written, so a different id from the server creates a different record.

**Houdini** is Yes: `@optimisticKey` on an id field generates a temporary id, inserts the record
immediately, replaces it with the real id when the mutation resolves, and blocks other mutations that
reference the generated key until it does.

**urql** is Unverified: no temp-id-to-server-id remap is documented in graphcache 9.0.1 and none was
found in its source; the documented pattern has the client supply the id to the server and link the
returned record in an `updates` updater. What would settle it: a doc or a source path that transfers
an optimistic key to a server key.

The **client preset** and **gql.tada** are No.

### Subscriptions

**Flamme** is Yes: subscription artifacts, `useSubscription`, `client.subscribe`, a subscription kind
plugin, and a `graphql-transport-ws` WebSocket transport (`createWebSocketTransport`) with
reconnection and full jitter, resubscription of every open subscription under its original id,
operations queued while the socket is down, and a typed error taxonomy (FLM3001, FLM3004). No new
dependency. See [Errors](/errors).

**Relay** is Partial: `useSubscription` and `requestSubscription` ship, but no WebSocket transport
does. `Network.create(fetchFn, subscribeFn?)` takes the subscribe function from you, and the docs
leave "whatever transport (HTTP, WebSockets, etc)" to the network layer.

**Houdini** is Partial: a Svelte subscription document with `updates.listen` and a React
`useSubscription` ship, but you pass a factory returning a `SubscriptionHandler` to the subscription
plugin, and the docs show user-installed `graphql-ws` or `subscriptions-transport-ws`.
`graphql-ws` is not a dependency of `houdini`, `houdini-svelte` or `houdini-react`.

**urql** is Partial: `subscriptionExchange` is built into core and `useSubscription` ships in `urql`
and `@urql/vue`, but the exchange makes no assumption about the transport and needs your
`forwardSubscription`; the docs recommend third-party `graphql-ws` or
`subscriptions-transport-ws`, or `fetchSubscriptions: true`.

The **client preset** and **gql.tada** are No: both emit typed subscription operations and leave the
transport to the client.

### Deferred and streamed payloads

The row is `@defer` / `@stream`.

**Flamme** is Yes: the client half is complete. Both directives compile and stay in the printed
document, because the server must see them; the transport asks for incremental delivery
(`accept: multipart/mixed; deferSpec=20220824, application/json`) and parses both that format and the
2024 `pending` / `incremental` / `completed` shape; every patch merges into the normalized cache;
`useQuery` and `useRouteQuery` expose `hasNext` and `deferred`, `useFragment` exposes `partial`, and
`<Deferred>` plus `useDeferred` render a fallback until a label is ready, with `is<Label>Ready` /
`has<Label>` predicates and `Incremental<T>` types. A route loader resolves at its own first
payload, a store created after that payload starts the boundary `pending`, and every store on the
in-flight request follows the leader's per-patch commits. The one remaining limit is server side:
the HTML does not stream patches, so a server render waits for the last one. That limit is on the
[SSR](#ssr-and-hydration) row. See [Directives](/directives) and [SSR](/ssr).

**Relay** is Partial: the compiler emits internal labels and two operation texts only when the schema
declares both directives, and the runtime has the incremental state and a per-patch input type, so
parsing `multipart/mixed` is the network layer's job. `deferDeduplicatedFields` exists because Relay
"does not yet attempt to support the latest `@defer` spec proposal", optimistic responses are
rejected for these operations, boundary components are React Suspense, and no server-side HTML
streaming ships.

**Houdini** is No: neither directive is registered, the runtime has no incremental or patch-merging
path, and loading states use `@loading` with a pending sentinel instead. Its only HTML streaming is
React-only at `@loading` query boundaries, which is a different capability.

**urql** is Partial: core sends `Accept: multipart/mixed`, parses the boundaries, merges
`incremental[].data` and `incremental[].items` through `mergeResultPatch` and sets `hasNext`;
graphcache marks deferred fragments, treats them as optional on read, propagates `hasNext` and
reserves a layer, and has no `@stream`-specific code because core merges stream items before it sees
them. No server-side HTML streaming ships; `ssrExchange` only serializes `hasNext`.

The **codegen client preset** is Partial: `@defer` emits `__meta__: { hash, deferredFields }` and
types the reference as `Incremental<T>`, and the generated output includes a runtime predicate,
`isFragmentReady`, which reads that metadata. What is missing is payload assembly and incremental
delivery, so the client must enable defer itself. `@stream` reaches the emitted AST with no metadata
and no typing.

**gql.tada** is Partial: `@defer` is type-level only, where deferred selections become `T | {}`; the
package has no incremental identifier, no multipart merge and no HTML streaming. `@stream` has no
handling in the package, and whether GraphQLSP reports it as an unknown directive is Unverified, to
be settled by running the plugin on a document that uses it.

### Persisted queries

All six tools are Partial for the same reason: the client half ships and the server half is the
application's.

**Flamme** writes `.flamme/persisted.json` with `flamme generate --persisted`, fails CI with
`FLM1025` from `flamme check --persisted` when the committed manifest is missing or stale, and sends
Apollo's APQ shape (`createClient({ persistedQueries: true })`) with one retry with the full document
on `PersistedQueryNotFound`. The named limits: nothing here registers ids with a server, and the Vue
plugin does not forward `persistedQueries`, so a Vue app passes a client it built. See
[Persisted queries](/persisted-queries).

**Relay** hashes at build time: `persistConfig` is either a local map
(`{ file, algorithm: "MD5" | "SHA1" | "SHA256" }`) or a remote endpoint, the compiler replaces
`params.text` with the hash, and APQ is described as something you implement if you do not ship the
map.

**Houdini** writes `queries.json` as a map of SHA-256 hash to query text; APQ is not built in (the
docs show a user-written retry plugin), and the server half does not ship.

**urql** sends APQ from `@urql/exchange-persisted`: a runtime SHA-256 by default, a `generateHash`
helper for build-time hashes, and handling for `PersistedQueryNotFound` and
`PersistedQueryNotSupported`. There is no build-time manifest and no server half.

The **codegen client preset** writes `persisted-documents.json` keyed `sha256:<hex>` and embeds the
hash as `__meta__.hash`; `mode: 'replaceDocumentWithHash'` drops the document body. The server must
resolve the hash.

**gql.tada** ships `graphql.persisted(id, doc?)`, a CLI `generate persisted` manifest, and GraphQLSP
hash diagnostics 520100-520103, including an outdated-hash code action. The server half is absent.

## SSR, integration and ecosystem

| Capability | Flamme | Relay | Houdini | urql | Codegen preset | gql.tada |
| --- | --- | --- | --- | --- | --- | --- |
| SSR and hydration | [Partial](#ssr-and-hydration) | [Partial](#ssr-and-hydration) | [Partial](#ssr-and-hydration) | [Partial](#ssr-and-hydration) | [No](#ssr-and-hydration) | [No](#ssr-and-hydration) |
| Router integration | [Yes](#router-integration) | [No](#router-integration) | [Partial](#router-integration) | [No](#router-integration) | [No](#router-integration) | [No](#router-integration) |
| Framework support | [Yes](#framework-support) | [Yes](#framework-support) | [Yes](#framework-support) | [Yes](#framework-support) | [Partial](#framework-support) | [Partial](#framework-support) |
| Editor tooling | [Partial](#editor-tooling) | [Yes](#editor-tooling) | [Yes](#editor-tooling) | [Partial](#editor-tooling) | [Partial](#editor-tooling) | [Partial](#editor-tooling) |
| Client bundle size | [Yes](#client-bundle-size) | [Yes](#client-bundle-size) | [Unverified](#client-bundle-size) | [Yes](#client-bundle-size) | [Partial](#client-bundle-size) | [Yes](#client-bundle-size) |

### SSR and hydration

**Flamme** is Partial. One client per request, route loaders run during the server navigation,
`serialize()` and `hydrate()` carry the cache, and `useAwaitedQuery` awaits a document no loader
covers so `renderToString` renders data and the client hydrates with no second request. The named
limit is the deferred case: no HTML patch streaming, so a server render waits for the whole response
and the client defers instead. See [SSR](/ssr) and [Limitations](/limitations).

**Relay** is Partial: `loadQuery` and `usePreloadedQuery` work outside React render, `fetchQuery`,
`QueryResponseCache` and store serialization ship, and there is an experimental RSC entry
(`react-relay/rsc_EXPERIMENTAL`). There is no SSR guide and no built-in server renderer in v21, and
hydration is store-based with no documented protocol: an official hydration model is **Unverified**,
to be settled by a documented SSR or hydration guide, or by a shipped server helper that is not
marked experimental.

**Houdini** is Partial, and the two bindings differ: React's `cache.serialize()` emits a snapshot
that the client hydrates from, while the Svelte binding emits `load_<QueryName>` helpers and carries
no cache snapshot at all (`initialValue` is an internal store option).

**urql** is Partial: `ssrExchange` captures on the server (`extractData()`) and replays once on the
client (`restoreData()` / `initialState`), on a non-streaming `renderToString` path. No streaming
renderer ships.

The **client preset** and **gql.tada** are No: neither ships a runtime, so there is nothing to render
or hydrate.

### Router integration

**Flamme** is Yes: `src/pages/**` is the route table, a page's `+page.gql` or `+page.ts` becomes a
generated loader attached to the route, generated records lazy-import their page and layout
components so each route is its own chunk, and a `(name)` route group declares a nested, pathless
record with its own document and loader, read with `usePageQuery()` in the group's component. The
explicit API (`createRouteLoaders`, `queryLoader`, `useRouteQuery`, `prefetch`) covers routes the
convention does not. See [Routing](/routing) and [Router](/router).

**Relay** is No: router agnostic, with no router package and no adapters. `loadQuery` is documented
for route navigation and the query reference is described as provided by the router.

**Houdini** is Partial: React ships a filesystem router (`src/routes`, `+page.tsx`, `Link`,
`useRoute`, `useNavigation`) plus deployment adapters, while the Svelte binding uses SvelteKit's
router through the Vite plugin and preprocessor.

**urql** is No: router agnostic, with no adapter; the router-adjacent official packages are framework
integrations (`@urql/next`, `@urql/solid-start`).

The **client preset** and **gql.tada** are No: neither integrates with a router.

### Framework support

**Flamme** is Yes for Vue, which is the only framework it targets. **Relay** is Yes for React and
React Native, with experimental React Server Components support. **Houdini** is Yes for Svelte and
React from one monorepo, released together. **urql** is Yes across React, Preact, Vue, Svelte and
Solid, over a framework-agnostic core.

The **client preset** is Partial: the preset itself is framework agnostic, and the Vue and React
wrappers are separate generator plugins; there is no first-party Svelte wrapper. **gql.tada** is
Partial: `.ts` and `.tsx` are first class through the TypeScript plugin, while `.vue` and `.svelte`
are supported only by the CLI `check` command, through separate support packages and with no editor
hints.

### Editor tooling

**Flamme** is Partial: no language server ships, deliberately. `vue-tsc` and `vize check` are the
type authorities, and a `.gql` import is declared in `ambient.d.ts`. See
[Limitations](/limitations) for the reasoning and the [agents](/agents-and-ci) surface that replaces
editor-only feedback.

**Relay** is Yes: a language server has been built into the compiler since v14 (diagnostics,
autocomplete, hover, go-to-definition, quick fixes) and the official VS Code extension is
`meta.relay`; lint rules come from `eslint-plugin-relay`.

**Houdini** is Yes: `houdini-lsp` is a stdio language server, plus a VS Code extension published on
the Marketplace and Open VSX. It is not type-checker only: editor diagnostics run the compiler
pipeline.

**urql** is Partial: no first-party language server or VS Code extension, and its only editor
statement is that TSDoc is kept in the published packages. Diagnostics come from external
`@0no-co/graphqlsp` or a GraphQL VS Code extension.

The **client preset** is Partial: generated types are consumed by the editor but no plugin ships
with the preset, and without GraphQLSP an edited document loses precision until regeneration.

**gql.tada** is Partial: GraphQLSP ships with hover, diagnostics, autocomplete, quick fixes,
find-references and rename for fragments and an extract-to-fragment refactor, but it does not run in
`.vue` or `.svelte` files. The version bundled in the gql.tada repository is private, and whether its
item is on the Marketplace is Unverified.

### Client bundle size

Method: every "measured" figure below bundles an entry with esbuild
`--bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"'`, the
framework packages named in the row external, then `gzip -9`. The full method is in
[Sources and method](#sources-and-method). Figures are bytes and were taken on 2026-09-14.

**Flamme** is Yes, measured from this repository. An entry re-exporting `@flamme/runtime`,
`@flamme/vue`, `@flamme/router` and `@flamme/router/auto`, with `vue` and `vue-router` external, is
**40,467 B gzip** (131,103 B minified). The parts, each entry adding the next package to the one
before it: runtime alone 29,137 B, plus `@flamme/vue` 37,100 B, plus `@flamme/router` 38,657 B. The
compiler is Node-side and ships nothing to the browser. An earlier edition of this page stated
32,466 B gzip for the same entry; that figure is not reproducible against the current packages and
is superseded.

**Relay** is Yes. Published bundlephobia figures for 21.0.1: `react-relay` **70,453 B gzip** and
`relay-runtime` **50,419 B gzip**. Measured here: an entry re-exporting `graphql`, `useFragment`,
`usePaginationFragment`, `useRefetchableFragment`, `useMutation`, `useSubscription` and
`RelayEnvironmentProvider` from `react-relay`, with `react` external, is **79,710 B gzip**
(284,227 B minified); a `relay-runtime` entry (`Store`, `RecordSource`, `Network`,
`ConnectionHandler`, `createOperationDescriptor`, `fetchQuery`, `requestSubscription`) is
**56,206 B gzip** (200,891 B minified). Both include `relay-runtime` and its three dependencies.

**Houdini** is Unverified: the docs publish no gzip figure, npm publishes no such metric, and the
package's main entry is build-time code, so a bundlephobia figure would measure the wrong thing.
What would settle it: bundle an entry importing only the client runtime plus the framework store
runtime with esbuild, `svelte` or `react` external, then `gzip -9`, and state which entries were
included.

**urql** is Yes, measured. An entry with `createClient`, `cacheExchange` and `fetchExchange` from
`@urql/core` plus `useQuery`, `useSubscription` and `useMutation` from `@urql/vue`, with `vue`
external, is **10,851 B gzip** (30,962 B minified); the same entry with graphcache's `cacheExchange`
plus `relayPagination` and `simplePagination` from the extras subpath is **20,311 B gzip**
(59,362 B minified). Published bundlephobia figures for the individual packages are 10,313 B for
`@urql/core`, 1,753 B for `@urql/vue` and 9,690 B for `@urql/exchange-graphcache`; the docs' own
claim is "10 kB base, 11 kB with bindings". An earlier edition of this page stated 10,683 B and
17,986 B; both are below every measurement of the same packages and are superseded by the figures
above.

The **client preset** is Partial. The only verified published figure is the build-time CLI:
`@graphql-codegen/cli` 7.4.1 is **501,156 B gzip** (1,853,572 B minified) including its 35
dependencies. That tool never ships to an application. A generated `src/gql/index.ts` for a
six-operation project measured 1,021 B gzip, but that is project-specific and Unverified as a general
figure, so the row cannot show a runtime number.

**gql.tada** is Yes, measured: an entry re-exporting `{ graphql, readFragment }` from 1.11.3 is
**2,761 B gzip** (7,736 B minified) and includes `@0no-co/graphql.web`; `graphql` alone is 2,746 B
and `export *` is 2,816 B. An independent check reported 2,765 B for the same entry. There is no
official figure, and the 2,639 B gzip this page used to state is not reproducible without the exact
entry, bundler and compression that produced it.

## Gaps worth closing, ranked

Ordered by what the work buys per unit of work. Each cost is an estimate for one person who knows
this codebase, tests included.

1. **Fragment-level pagination.** `@paginate` inside a fragment is rejected with `FLM1008`, and its
   companion document name (`<FragmentName>_Pagination_Query`) is already reserved. This is the
   single biggest gap for list-heavy UIs, because a paginated list inside a component cannot own its
   own page.
   *Cost: a generated companion query, a per-slot subscription and a page store composable, one to
   two weeks.*
2. **Server-side streaming of deferred patches.** The residual item on the `@defer` row: the
   deferral is visible behind a loader, but the HTML still waits for the whole response, so a server
   render cannot paint the pending state first. It needs a server renderer protocol no framework
   ships.
   *Cost: weeks, and it depends on Vue's streaming SSR internals.*
3. **Editor tooling for `graphql()` in `.vue`.** No language server ships, and the position in
   [Limitations](/limitations) is that `vue-tsc` and `vize check` are the authorities because an
   editor-only mechanism is invisible to CI. Revisit only on funded demand.
   *Cost: a Volar plugin plus a virtual-file story, weeks.*
4. **A second cache backend and a devtools panel.** The storage interface is internal and the data
   a panel needs already exists in the subscription registry, so both are additive.
   *Cost: a storage module each, about two days for the backend and four for the panel.*

## graphql-codegen and gql.tada: reuse or reimplementation

Flamme implements fragment masking and type safety itself. It does not depend on
`@graphql-codegen/client-preset` or on `gql.tada`, and neither is in any package's dependencies.
What Flamme ships:

- a compiler that extracts, validates and prints each document, and emits **one artifact module per
  document** into `.flamme/artifacts/`;
- generated `$data`, `$key`, `$result`, `$input` and `$unmasked` types per document, from the schema
  and the flattened selection;
- runtime masking in the cache read, where a masked spread writes a ` $fragments` entry instead of
  the spread's fields;
- `.flamme/props.ts`, the generated runtime prop descriptor and validator for each `$key`, so a
  component can reject a lookalike object rather than render empty.

**Adopted.** From the client preset's model, which follows Houdini's: per-document artifacts carrying
a name, kind, hash, raw document, root type and selection, with the TypeScript types built at compile
time rather than in the checker. From gql.tada: the **required** brand. The preset's
` $fragmentRefs` is optional, so `{}` satisfies it and nothing stops a caller from handing raw query
data to a component as if it were a fragment reference; a required key makes "this prop must come
from a spread of this fragment" a compile error. Also from gql.tada: one generated schema typing
file with declaration merging, and the colocated-fragment diagnostic, which is `FLM1002` here. From
the preset's `@defer` support: the readiness shape, `__meta__.deferredFields` and
`isFragmentReady`, which Flamme emits as `is<Label>Ready` / `has<Label>` and types as `Incremental<T>`.

**Rejected.** Type-level document parsing as the primary mechanism, which is gql.tada's
`parseDocument`: a compiler is already paid for, re-deriving every document's type in the checker
duplicates that work, makes editor latency proportional to document count, and cannot produce a
runtime selection tree, which is what runtime masking and cache writes need. Identity masking as a
type-only convention, which both projects use: identity `useFragment` would leave Flamme strictly
worse than the alternatives while also carrying a compiler. A definition-level `@_unmask` in favour
of the spread-level `@mask_disable`, because the spread is where the decision is visible at the use
site and a definition-level switch would silently unmask every use of it.

**Is Flamme feature-complete against them?** For what they provide, yes on the type-safety surface
and further on the masking surface: the same generated `$data` and fragment-reference types, plus a
runtime mask and a runtime validator that neither ships. The deliberate loss is zero-codegen type
inference. gql.tada derives types with no build step; Flamme requires one, and in exchange the
browser never parses a document and the cache has a real selection tree to read.

## Sources and method

**Flamme cells.** Every Flamme marker was read from this repository on 2026-09-14, not from an
earlier edition of this page. The compiler and codegen claims are in
`packages/core/src/{generate,emit,schema,validate,ir}.ts`, the runtime claims in
`packages/runtime/src/**` (`cache/`, `network/`, `incremental.ts`, `optimistic.ts`, `serialize.ts`)
and the Vue and router claims in `packages/vue/src/**` and `packages/router/src/**`; the tests that
exercise them are in the matching `packages/*/test/` directories. [Limitations](/limitations) is the
authority for every Flamme `Partial` cell and is where each limit is itemised with what it would
take.

**Other tools.** The facts about Relay, Houdini, urql, the client preset and gql.tada come from their
published documentation and package sources at these versions, all checked 2026-09-14:
`relay-compiler` / `relay-runtime` / `react-relay` / `babel-plugin-relay` 21.0.1 (`eslint-plugin-relay`
2.1.0); `houdini` 2.0.11, `houdini-svelte` 3.0.6, `houdini-react` 2.3.1, `houdini-lsp` 2.0.5;
`urql` 5.0.4, `@urql/core` 6.0.3, `@urql/vue` 2.1.1, `@urql/exchange-graphcache` 9.0.1,
`@urql/exchange-persisted` 5.0.1; `@graphql-codegen/client-preset` 6.2.0 and `@graphql-codegen/cli`
7.4.1; `gql.tada` 1.11.3 and `@0no-co/graphqlsp` 1.17.5.

**Bundle figures.** Each measured figure names its entry in [Client bundle size](#client-bundle-size).
To reproduce one: write an entry module that re-exports the named symbols, mark the framework
packages external, and run `esbuild --bundle --minify --format=esm` with the entry as the first
argument, plus `--target=es2022`, the production define and the externals:

`esbuild <entry> --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"' --external:vue --external:vue-router`

Then pipe the output through `gzip -9` and read the byte count. The Flamme figures were produced
from the package sources; the same entry built from the prebuilt `dist` output differs by under 10 B.
The published bundlephobia figures are that service's webpack bundle of the named package plus its
dependencies, minified and gzipped, so shared dependencies are counted once per package and the
numbers are not additive. Where the two methods disagree, the row keeps the measured figure and says
what the published one was.
