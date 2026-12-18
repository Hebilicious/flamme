---
title: "Comparison with other clients"
group: "Start here"
order: 4
slug: "parity"
---

# Comparison with other clients

A capability matrix for Flamme against the clients and code generators a Vue team is likely to weigh
it against: **Relay** (React), **Houdini** (Svelte and React), **urql** (with
`@urql/exchange-graphcache`), **graphql-codegen**'s client preset and **gql.tada**. One row per
capability, one column per tool, one marker per cell, and a note under each table for every limit a
marker stands for.

`Yes` means implemented and shipped in the tool or its own packages. `Partial` means implemented with
a named limit, or provided by an optional companion package, and the note names the limit. `No` means
not provided. `Unverified` means the evidence gathered for this page does not settle the claim, and
the note says what would settle it. On the bundle-size row only, `Yes` means a reproducible figure is
stated below, `Partial` means only a build-tooling figure exists, and `Unverified` means no figure
could be established.

For measured route timings, cache updates and coding-agent edits, see the [client benchmark results](/client-benchmarks).

## Compile and types

| Capability                                    | Flamme | Relay   | Houdini | urql    | Codegen preset | gql.tada |
| --------------------------------------------- | ------ | ------- | ------- | ------- | -------------- | -------- |
| Compiler and codegen model                    | Yes    | Yes     | Yes     | No      | Yes            | Partial  |
| Fragment masking                              | Yes    | Yes     | Yes     | Partial | Partial        | Partial  |
| Fragment colocation                           | Yes    | Yes     | Yes     | Yes     | Yes            | Yes      |
| Unused or unreachable fragment diagnostics    | Yes    | Partial | No      | Partial | Partial        | Partial  |
| Type inference source                         | Yes    | Yes     | Yes     | Yes     | Yes            | Yes      |
| Fragment arguments                            | Yes    | Yes     | Yes     | No      | No             | No       |
| One fragment under two bindings on one record | Yes    | Yes     | No      | No      | No             | No       |

**Compiler and codegen model.** Flamme compiles ahead of time: the Rust compiler writes one artifact
module per document under `.flamme/artifacts/`, driven by the Vite plugin or by `flamme generate`. An
artifact carries the printed document, the selection tree the cache reads and a hash; `graphql()`
throws when a template was not compiled away, so the browser never parses a document. See
[Architecture](/architecture) and [Getting started](/getting-started). **Relay** ships the same shape
as a Rust compiler distributed as prebuilt per-platform binaries in `relay-compiler` 21.0.1: it reads
`relay.config.json` (or a `relay` key in `package.json`), runs `--watch` or `--validate`, and writes
one generated module per document into `__generated__/` next to the source (or into
`artifactDirectory`), holding the reader and normalization AST, the printed operation in `params.text`,
a `SignedSource` hash and the generated types; `babel-plugin-relay` replaces each `graphql` tagged
template with a require of that module. **Houdini** is build time only: a Node orchestrator drives Go
plugins and writes `.houdini/artifacts/<Name>.ts`, framework stores, typed `graphql()` overloads, the
schema and enum files, and a `queries.json` manifest. **urql** has no compiler and no urql-authored
codegen: `gql` and `createRequest` parse at runtime with `@0no-co/graphql.web` and memoize parsed
documents in a module-level map, so its cell is No. The **client preset** writes a
generated directory (`graphql.ts`, `gql.ts`, `fragment-masking.ts`, `index.ts`), and generated
`graphql(source)` is an exact-string lookup, so nothing is parsed at runtime. **gql.tada** is Partial:
it writes one `graphql-env.d.ts` schema typings file and the checker derives each document's types
from it, so there are no per-document files, and `graphql()` still calls `parse()` at runtime with no
cache.

**Fragment masking.** Flamme enforces masking at runtime. A masked read writes a ` $fragments` entry
holding a `{ parent, variables }` reference instead of the spread's fields, the generated `$key` type
carries a required brand, and `.flamme/props.ts` emits `is<Name>Key(value)` and `<Name>Prop` with a
real Vue prop `validator`, so a component rejects a lookalike object rather than rendering empty.
Masking is on by default (`defaultFragmentMasking: 'enable'`) and a spread opts out with
`@mask_disable`. See [Fragments](/fragments). **Relay** enforces it at runtime and in types: a spread
reads into `{__id, __fragments, __fragmentOwner}`, `useFragment` reads the child's own reader AST from
the store, and the generated fragment reference is opaque. **Houdini** enforces it at runtime in the
cache read through the `visible` flag, on by default and overridable per spread with `@mask_disable`.
**urql** is Partial: it has no fragment concept and no `useFragment`, so masking exists only if the
project adds the client preset. The **client preset** is Partial: it masks at the type level only, and
its ` $fragmentRefs` brand is optional, so `{}` also satisfies `FragmentType<T>` and runtime data is
never stripped. **gql.tada** is Partial for the same reason: the brand is a symbol-keyed type, and
both `readFragment` and `maskFragments` are identity functions.

**Fragment colocation.** Every tool here colocates. Flamme declares a fragment inline in the component
that reads it with `graphql()`, while a query is a route contract and a query written in a component is
`FLM1027` (see [Fragments](/fragments)). Relay documents the fragment-in-the-component pattern with
types imported from the generated module; Houdini allows the fragment beside the component, inline in a
`graphql()` template, or in a `.gql` file; urql colocated fragments use `gql` or the generated
`graphql()`; the client preset and gql.tada document the same pattern.

**Unused or unreachable fragment diagnostics.** Flamme ships three compile-time checks and one query
surface: `FLM1002` for a fragment no operation can reach, `FLM1001` for a spread of a fragment that
does not exist, `FLM1023` for a spread on an embedded type that has no key fields, and
`flamme refs <Fragment>` for the reverse spread lookup. See [Errors](/errors) and
[For agents and CI](/agents-and-ci). **Relay** is Partial: `eslint-plugin-relay` 2.1.0 ships
`relay/unused-fields` and `relay/must-colocate-fragment-spreads`, but the compiler has no diagnostic
for a fragment that is defined and never spread. **Houdini** is No: its validation rule list has no
fragment-reachability check, and the only unused diagnostic is `Variable '$x' is defined but never
used`. **urql** is Partial: urql ships no diagnostic, and unused-fragment and unused-field warnings
come from the external `@0no-co/graphqlsp` plugin. The **client preset** is Partial: the preset ships
no diagnostics, and coverage comes from GraphQLSP or `@graphql-eslint/eslint-plugin`. **gql.tada** is
Partial: GraphQLSP reports unused co-located fragments (code 52003) and unused fields (52005), but the
codes are undocumented on the docs site and the co-located check only works for call expressions.

**Type inference source.** Flamme generates per-document artifacts: `$data`, `$key`, `$result`,
`$input` and `$unmasked`, plus the `props.ts` descriptors. Relay generates per-document types
(`X$data`, `X$variables`, the opaque `X$key`) with an opt-in document type registry; Houdini generates
`<Name>$result`, `$input`, `$data` and `$optimistic` plus per-document `graphql()` overloads; urql
makes `TypedDocumentNode` first class and takes explicit generics on its hooks. The **client preset**
generates `graphql.ts` types plus a string-to-document overload map, and an unregenerated document
degrades to `unknown` rather than to a precise error. **gql.tada** derives types in the checker from
`graphql-env.d.ts` and warns that checking slows as documents accumulate.

**Fragment arguments.** Flamme uses the syntax of the GraphQL fragment-arguments RFC (graphql-spec
PR #1224, a draft at RFC stage 2; graphql-js 17 parses it behind `experimentalFragmentArguments`): a
fragment declares variables, `fragment F($size: Int! = 50) on User`, and a spread passes arguments,
`...F(size: 100)`. The binding travels with the ` $fragments` reference, so `useFragment` reads with
the arguments the parent bound, and the cache subscription is keyed by them; the wire document
carries a `<Name>_<hash>` clone per binding, so the server needs no support for the RFC. See
[Fragments](/fragments#fragment-arguments). **Relay**
declares them with `@argumentDefinitions` and binds them with `@arguments`; the compiler folds the
spread's arguments into the child's variables (`apply_fragment_arguments.rs`) and the runtime reads
them back with `getFragmentVariables`. **Houdini** uses `@arguments` and `@with`, and its compiler
clones the fragment per argument set as `<Name>_<murmur hash>` with its own artifact
(`fragmentArguments/transform.go`). **urql**, the **client preset** and **gql.tada** have no fragment
parameters: a fragment uses its operation's variables, and gql.tada's parser has no slot for
fragment variable definitions.

**One fragment under two bindings on one record.** Flamme names each extra binding with
`@as(name: "x")`: the alias is its own reference on the parent's data, typed as the fragment's `$key`,
and the clone's argument-dependent fields are aliased on the wire so the two bindings never merge;
two unaliased bindings in one selection are `FLM1056`. **Relay** has `@alias` on a fragment spread,
which namespaces the reference under the alias (`fragment_alias_directive.rs`). **Houdini** has no
spread alias, so one record carries one binding of a fragment. The other three have no fragment
parameters to bind twice.

## Runtime and data

| Capability                       | Flamme  | Relay   | Houdini | urql       | Codegen preset | gql.tada |
| -------------------------------- | ------- | ------- | ------- | ---------- | -------------- | -------- |
| Normalized cache                 | Yes     | Yes     | Yes     | Partial    | No             | No       |
| Key configuration                | Yes     | Yes     | Yes     | Yes        | No             | No       |
| Lists and connections            | Yes     | Yes     | Yes     | Partial    | No             | No       |
| Query-level cursor pagination    | Yes     | No      | Yes     | Partial    | No             | No       |
| Fragment-level cursor pagination | Partial | Partial | Partial | No         | No             | No       |
| Offset pagination                | Yes     | No      | Yes     | Partial    | No             | No       |
| Optimistic updates and rollback  | Yes     | Partial | Partial | Yes        | No             | No       |
| Optimistic temporary ids         | Yes     | Partial | Yes     | Unverified | No             | No       |
| Subscriptions                    | Yes     | Partial | Partial | Partial    | No             | No       |
| `@defer` / `@stream`             | Yes     | Partial | No      | Partial    | Partial        | Partial  |
| Persisted queries                | Partial | Partial | Partial | Partial    | Partial        | Partial  |

**Normalized cache.** Flamme stores records under `Type:key` ids with layered storage (optimistic
layers hold overrides), a refcounted, microtask-coalesced read subscription registry behind
`Cache.subscribe`, and one in-memory backend. See [Cache](/cache) and [Limitations](/limitations) for
the single backend. Relay builds the store into `relay-runtime` (`Store`, `RecordSource`, refcounted
roots, GC and optimistic layers) with no separate cache package. Houdini builds the cache into the
`houdini` package runtime. **urql** is Partial: core's `cacheExchange` is a document cache, and
normalization needs the separate `@urql/exchange-graphcache` package. The **client preset** and
**gql.tada** are No: neither ships a cache or a client.

**Key configuration.** Flamme resolves key fields in this order: schema `@key`, then
`types: { <Type>: { keys } }`, then `defaultKeys`, then `['id']`, and emits the result as `cacheKeys`.
A configured key set is a contract: a payload that cannot satisfy it raises `MissingRecordError` in
development. Relay resolves ids through `defaultGetDataID` (the `id` field), overridable per
environment with `getDataID`; Houdini uses `types[<Type>].keys`, falling back to `defaultKeys` and then
`['id']`. **urql** is the one that also accepts `_id`, through graphcache's `keys` config. The
**client preset** and **gql.tada** are No: key configuration belongs to the cache, which neither
ships.

**Lists and connections.** Flamme is Yes. `@list(name:)` ships the generated list fragments
`<Name>_insert`, `<Name>_remove`, `<Name>_toggle` and `<Name>_upsert`, with `@append` and `@prepend`
choosing a position, `@listTarget(name:)` retargeting an operation to another list, and the
`defaultListPosition` and `defaultListTarget` fallbacks. `@paginate(name:)` enrols a paginated
connection in the same system, so a mutation can insert into it. The scoping directives ship with it:
`@allLists` applies an operation to every cached instance, `@includeListID` stamps an opaque
`<parentRecordId>::<listName>` on the value the read returns, and `@listID(value:)` targets the one
instance that id names. `@when` and `@when_not` on a list-operation spread are key/value filters
compared by deep equality with the arguments the list field was written with, so an operation can be
scoped to the lists whose own arguments match; `@parentID` stays reserved, because `@listTarget` and
`@listID` split what it did in Houdini. One rough edge applies. The generated type does not declare the
`__id` the read stamps, so a component narrows the value first. The retired TypeScript compiler was
behind on this surface (`_upsert`, the scoping directives and the filters were `FLM1008` there); the
compiler implements them, and the retired `@when(argument: "x")` gate is `FLM1039`. **Relay** ships
`@connection(key:, filters:)` and
`@stream_connection(key:, initial_count:)`, the imperative `ConnectionHandler` API, and the
declarative `@appendNode`, `@prependNode`, `@appendEdge`, `@prependEdge`, `@deleteEdge` and
`@deleteRecord` directives. **Houdini** ships the generated list fragments with `_upsert`, `_update`
and `_delete` beside the four Flamme generates, and its directive set adds `@parentID`, `@listID`,
`@includeListID` and `@allLists` to the `@prepend`, `@append`, `@when`, `@when_not` and `@dedupe`
both tools have, with `@when`/`@when_not` as boolean-variable gates rather than as filters. **urql** is
Partial: none of
Relay's list directives exist, graphcache's own local directives are `@_optional` and `@_required`,
and edits are imperative API calls. The **client preset** and **gql.tada** are No: neither has a
connection helper.

**Query-level cursor pagination.** Flamme is Yes. `@paginate` on a query field binds the four cursor
arguments (`first`, `after`, `last`, `before`) to variables, so each page is a real request;
`mode: SinglePage` keys every page by its own cursor arguments, so an already-seen page is a cache
hit, and `Infinite` merges every page into one `::paginated` record. `loadNextPage()` and
`loadPreviousPage()` drive it, with `hasNextPage` and `hasPreviousPage` read from `pageInfo`. The
compiler also refuses the two shapes a cursor page cannot serve: neither `first` nor `last` is
`FLM1034`, and both of them in `Infinite` mode is `FLM1035`. See [Directives](/directives).
**Relay** is No: its pagination works with fragments only, and its docs say to refactor a query-level
connection into a fragment on `Query`. **Houdini** is Yes, with the strategy detected from the field's
arguments. **urql** is Partial: `relayPagination()` ships in the `@urql/exchange-graphcache/extras`
subpath as a field-level resolver or a document directive, with documented limits (it is "not meant to
implement infinite pagination for any app", deleting old pages selectively is difficult, and a
paginated type must consistently return nodes or edges), and there is no component-owned pagination
API. The **client preset** and **gql.tada** are No.

**Fragment-level cursor pagination.** Flamme is Partial. `@paginate` inside a fragment definition
generates the companion document `<FragmentName>_Pagination_Query` and the internal clone
`<FragmentName>_paginated` (which gets no artifact of its own), attaches the companion to the fragment's
generated module as `paginationArtifact`, and marks the fragment's own `refetch` spec `embedded: true`
with the type condition it pages under. `usePaginatedFragment(reference, artifact)` returns the fragment
handle plus `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadNextPage()`, `loadPreviousPage()`,
`loadingNextPage`, `loadingPreviousPage` and `partial`; the page request goes through
`Client.fetchFragmentPage`, which roots it at the owner record so the response lands on the record the
child already reads. Two named limits: the fragment's type condition must be a type the runtime can
re-resolve (a single `id` key field, implementing `Node`, with a `node` field on the query root), so a
fragment on any other type is `FLM1047`; and a paginated field cannot sit inside a `@list` field, which
is `FLM1046`. The compiler plans a fragment's pages through the `<FragmentName>_Pagination_Query`
companion it generates. **Relay** is Partial, and
fragment level is the only level it supports: `usePaginationFragment(fragment, ref)` returns `data`,
`loadNext`, `loadPrevious`, `hasNext`, `hasPrevious`, `isLoadingNext`, `isLoadingPrevious` and
`refetch`, but the field needs `@connection`, the fragment needs `@refetchable(queryName:)`, and that
only applies to fragments on `Viewer`, `Query` or a type implementing `Node`. **Houdini** is Partial
in both bindings, with a generated `<FragmentName>_Pagination_Query` document and named limits: the
fragment must be on a type Houdini can re-resolve, `@refetchable` and `@paginate` on one fragment is a
compile error, and a paginated field cannot sit inside a `@list` field. **urql**, the **client
preset** and **gql.tada** are No.

**Offset pagination.** Flamme is Yes. The compiler plans `limit` and `offset` for a `@paginate` field
whose type is a list rather than a connection, binds them to the page variables the runtime sends,
requires a `limit` argument
(`FLM1036`), and reports a field with neither strategy as `FLM1037`. End to end: the field records
`updates: ['append']`, so every page appends into the list itself, and `loadNextPage()` sends
`{ offset, limit }` with the offset taken from how many entries are already loaded, in both modes. The
compiler plans `limit`/`offset` for a list field; no `pageInfo` is injected, so the handle has no
`hasNextPage` and no `loadPreviousPage`. **Relay** is No: an offset list is a plain field merged by an
updater. **Houdini** is Yes, with `'cursor'` and
`'offset'` handlers. **urql** is Partial: `simplePagination()` handles offset and limit under the same
field-level limits named above. The **client preset** and **gql.tada** are No.

**Optimistic updates and rollback.** Flamme is Yes. `useMutation({ optimistic })` applies an
optimistic layer before the request and rolls it back on error or abort, and `@optimisticKey` writes a
record, its list membership and every link to it under a generated id. See [Cache](/cache) and
[Directives](/directives). **Relay** is Partial: `optimisticResponse` and `optimisticUpdater` write a
layer that is rolled back when the mutation settles, but an optimistic response cannot be returned at
all for an operation using `@defer`, `@stream` or `@stream_connection`. **Houdini** is Partial: the
generated optimistic type excludes fields that come from spread fragments, so those fields must be
repeated in the mutation selection. **urql** is Yes: graphcache's `optimistic` config writes a layer
that is reverted once the API result arrives. The **client preset** and **gql.tada** are No.

**Optimistic temporary ids.** Flamme is Yes. `@optimisticKey` marks the field that will hold a created
record's server id; the compiler flags it and the runtime stamps `@@optimistic:<n>` into an unresolved
optimistic payload, writes the record, its list membership and its links under that id, and on
confirmation remaps the record and every reference to the server id, with the confirmed values
winning. `isOptimisticId` and `OPTIMISTIC_ID_PREFIX` are exported so an app can render a pending row.
**Relay** is Partial: an optimistic record can be created under a client id, but no automatic
temp-id-to-server-id remap is documented or present, so a different id from the server creates a
different record. **Houdini** is Yes: `@optimisticKey` generates a temporary id, inserts the record
immediately, and replaces it with the real id when the mutation resolves. **urql** is Unverified: no
temp-id-to-server-id remap is documented in graphcache 9.0.1 and none was found in its source; what
would settle it is a doc or a source path that transfers an optimistic key to a server key. The
**client preset** and **gql.tada** are No.

**Subscriptions.** Flamme is Yes, with two transports. `createWebSocketTransport` speaks
`graphql-transport-ws` with reconnection and full jitter, resubscription of every open subscription
under its original id, operations queued while the socket is down, and the error taxonomy `FLM3001`
and `FLM3004`. `createSseTransport` speaks graphql-sse over `fetch` and `ReadableStream`, in both
protocol modes: one `POST` per operation with `accept: text/event-stream`, or one long-lived `GET`
stream multiplexed by operation id, with a reservation token, reconnection and queued subscriptions.
No new dependency is required for either. **Relay** is Partial: the hooks ship, but
`Network.create(fetchFn, subscribeFn?)` takes the subscribe function from you. **Houdini** is Partial:
you pass a factory returning a `SubscriptionHandler`, and the docs show a user-installed
`graphql-ws`. **urql** is Partial: `subscriptionExchange` is built into core, but the exchange makes
no assumption about the transport and needs your `forwardSubscription`. The **client preset** and
**gql.tada** are No: both emit typed subscription operations and leave the transport to the client.

```proof
id: subscription-runs-over-graphql-sse
claim: A subscription runs over graphql-sse, and the frames it streams reach the cache.
check: subscription-runs-over-graphql-sse
expected: One POST carries the document and `accept: text/event-stream`; the streamed frame is the handle's data and the record is in the cache; the transport is idle again after the server sent `complete`.
```

**`@defer` / `@stream`.** Flamme is Yes for the client half. Both directives compile and stay in the
printed document, because the server must see them; the transport asks for incremental delivery and
parses both `multipart/mixed` and the 2024 `pending` / `incremental` / `completed` shape; every patch
merges into the normalized cache; the query handle exposes `hasNext` and `deferred`, `useFragment`
exposes `partial`, and `<Deferred>` plus `useDeferred` render a fallback until a label is ready. A
route loader resolves at its own first payload while the request keeps streaming, so the pending state
paints during a navigation. The remaining limit is server side: the HTML does not stream patches, so a
server render waits for the last one. See [Directives](/directives) and [Server rendering](/ssr).
**Relay** is Partial: the compiler emits internal labels and two operation texts when the schema
declares both directives, and the runtime has the incremental state, but parsing `multipart/mixed` is
the network layer's job, optimistic responses are rejected for these operations, and no server-side
HTML streaming ships. **Houdini** is No: neither directive is registered and the runtime has no
patch-merging path. **urql** is Partial: core parses the boundaries and merges both kinds of patch,
and graphcache handles `@defer` (deferred fragments are optional on read and `hasNext` propagates)
but has no `@stream`-specific code, and no server-side HTML streaming ships. The **client preset** is
Partial: `@defer` emits `__meta__: { hash, deferredFields }`, types the reference as `Incremental<T>`
and generates a runtime `isFragmentReady` predicate; payload assembly and incremental delivery are the
client's job, and `@stream` reaches the emitted AST with no metadata and no typing. **gql.tada** is
Partial: `@defer` is type-level only, where deferred selections become `T | {}`, and the package has
no incremental merge and no `@stream` handling.

**Persisted queries.** All six tools are Partial for the same reason: the client half ships and the
server half is the application's. Flamme writes `.flamme/persisted.json` with
`flamme generate --persisted`, fails CI with `FLM1025` from `flamme check --persisted` when the
committed manifest is missing or stale, and sends Apollo's APQ shape with one retry carrying the full
document on `PersistedQueryNotFound`. Its id is `sha256` of the printed document, which is the
artifact's own hash, so the dedupe key, the HMR key and the advertised id are one value. The named
limits: nothing here registers ids with a server, and the Vue plugin forwards a fixed set of client
options that does not include `persistedQueries`, so a Vue app passes a client it built or a
`createClient` factory. See [Persisted queries](/persisted-queries). **Relay** hashes at build time:
`persistConfig` is either a local map or a remote endpoint, and the compiler replaces `params.text`
with the hash. **Houdini** writes `queries.json` as a map of SHA-256 hash to query text, and APQ is
not built in. **urql** sends APQ from `@urql/exchange-persisted`: a runtime SHA-256 by default, a
`generateHash` helper for build-time hashes, and handling for both miss codes, with no build-time
manifest. The **client preset** writes `persisted-documents.json` keyed `sha256:<hex>` and embeds the
hash as `__meta__.hash`. **gql.tada** ships `graphql.persisted(id, doc?)`, a CLI manifest and
GraphQLSP hash diagnostics, with no server half.

## SSR, integration and ecosystem

| Capability            | Flamme  | Relay   | Houdini    | urql    | Codegen preset | gql.tada |
| --------------------- | ------- | ------- | ---------- | ------- | -------------- | -------- |
| SSR and hydration     | Partial | Partial | Partial    | Partial | No             | No       |
| Router integration    | Yes     | No      | Partial    | No      | No             | No       |
| Framework support     | Yes     | Yes     | Yes        | Yes     | Partial        | Partial  |
| Framework integration | Yes     | No      | Yes        | Yes     | No             | No       |
| Editor tooling        | Partial | Yes     | Yes        | Partial | Partial        | Partial  |
| Client bundle size    | Yes     | Yes     | Unverified | Yes     | Partial        | Yes      |

**SSR and hydration.** Flamme is Partial. One client per request, route loaders run during the server
navigation, `serialize()` and `hydrate()` carry the cache, and `useAwaitedQuery` awaits a document no
loader covers so the server renders data and the client hydrates with no second request. The named
limit is the deferred case: no HTML patch streaming, so a server render waits for the whole response
while the client defers. See [Server rendering](/ssr). **Relay** is Partial: `loadQuery`,
`fetchQuery`, `QueryResponseCache` and store serialization ship, and an RSC entry is experimental, but
there is no SSR guide and no documented hydration protocol in v21. **Houdini** is Partial and its two
bindings differ: React's `cache.serialize()` emits a snapshot the client hydrates from, while the
Svelte binding emits `load_<QueryName>` helpers and carries no cache snapshot. **urql** is Partial:
`ssrExchange` captures on the server and replays once on the client, on a non-streaming
`renderToString` path. The **client preset** and **gql.tada** are No: neither ships a runtime.

**Router integration.** Flamme is Yes: `src/pages/**` is the route table, a page's `+page.gql` or
`+page.ts` becomes a generated loader attached to the route, generated records lazy-import their page
and layout components so each route is its own chunk, and a component's data is a fragment the route's
document spreads, read with `useFragment` or `usePageQuery()`. A region that needs its own request
reads a query of its own with `useQuery`. See [Routing and route loaders](/routing). **Relay** is No: router agnostic, with no router package and
no adapters. **Houdini** is Partial: React ships a filesystem router plus deployment adapters, while the
Svelte binding uses SvelteKit's router. **urql** is No. The **client preset** and **gql.tada** are No.

**Framework support.** Flamme is Yes for Vue, which is the only framework it targets. Relay is Yes for
React and React Native, with experimental React Server Components support. Houdini is Yes for Svelte
and React from one monorepo. urql is Yes across React, Preact, Vue, Svelte and Solid, over a
framework-agnostic core. The **client preset** is Partial: the preset is framework agnostic, and the
Vue and React wrappers are separate generator plugins, with no first-party Svelte wrapper. **gql.tada**
is Partial: `.ts` and `.tsx` are first class through the TypeScript plugin, while `.vue` and `.svelte`
are supported only by the CLI `check` command, with no editor hints.

**Framework integration.** A first-party integration with the meta-framework a team server-renders
with. Flamme is Yes: `@flamme-graphql/nuxt` is a Nuxt module that builds the documents, creates one client per
request, carries the cache in Nuxt's payload, and gives each page in `app/pages/` a generated loader
the page component exports for the app's own vue-router `DataLoaderPlugin`. See [Nuxt](/nuxt).
**Relay** is No: there is no first-party Next.js package, and `relay-nextjs` (3.0.1) is maintained
outside the Relay project. **Houdini** is Yes: `houdini-svelte` integrates with SvelteKit's routes and
load functions. **urql** is Yes: `@urql/next` (2.0.1) is a first-party Next.js package; there is no
first-party Nuxt module. The **client preset** and **gql.tada** are No: neither ships a runtime to
integrate.

**Editor tooling.** Flamme is Partial: no language server ships, deliberately. `vue-tsc` is the type
authority, and the agent-facing surfaces (`flamme check --json`, `flamme explain`, `flamme refs`)
answer the same questions in CI. See [For agents and CI](/agents-and-ci). **Relay** is Yes: a language
server has been built into the compiler since v14, and lint rules come from `eslint-plugin-relay`.
**Houdini** is Yes: `houdini-lsp` is a stdio language server plus a VS Code extension, and editor
diagnostics run the compiler pipeline. **urql** is Partial: no first-party language server, and
diagnostics come from external GraphQLSP or a GraphQL VS Code extension. The **client preset** is
Partial: generated types are consumed by the editor, but an edited document loses precision until
regeneration. **gql.tada** is Partial: GraphQLSP ships hover, diagnostics, autocomplete, quick fixes,
find-references and rename for fragments, but it does not run in `.vue` or `.svelte` files.

**Client bundle size.** Method: an entry is bundled with esbuild
`--bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"'`, the
framework packages named in the row external, then `gzip -9`. Flamme is Yes, measured from this
repository on 2026-09-15. An entry re-exporting `@flamme-graphql/runtime`, `@flamme-graphql/vue`, `@flamme-graphql/router` and
`@flamme-graphql/router/auto`, with `vue` and `vue-router` external and the generated `$flamme/*` alias
external, is **45,794 B gzip** (147,531 B minified). The parts, each entry adding the next package to
the one before it: `@flamme-graphql/runtime` alone 32,430 B gzip (107,174 B minified), plus `@flamme-graphql/vue`
40,623 B (132,637 B), plus `@flamme-graphql/router` and `@flamme-graphql/router/auto` 45,794 B (147,531 B). The
compiler is Node-side and ships nothing to the browser. **Relay** is Yes. Published bundlephobia
figures for 21.0.1: `react-relay` 70,453 B gzip and `relay-runtime` 50,419 B gzip. Measured here: an
entry re-exporting `graphql`, `useFragment`, `usePaginationFragment`, `useRefetchableFragment`,
`useMutation`, `useSubscription` and `RelayEnvironmentProvider` from `react-relay`, with `react`
external, is 79,710 B gzip; a `relay-runtime` entry (`Store`, `RecordSource`, `Network`,
`ConnectionHandler`, `createOperationDescriptor`, `fetchQuery`, `requestSubscription`) is 56,206 B
gzip. **Houdini** is Unverified: no gzip figure is published, and the package's main entry is
build-time code, so a bundlephobia figure would measure the wrong thing. What would settle it: bundle
an entry importing only the client runtime plus the framework store runtime with the framework
external, then `gzip -9`, and state which entries were included. **urql** is Yes, measured: an entry
with `createClient`, `cacheExchange` and `fetchExchange` from `@urql/core` plus `useQuery`,
`useSubscription` and `useMutation` from `@urql/vue`, with `vue` external, is 10,851 B gzip; the same
entry with graphcache's `cacheExchange` plus `relayPagination` and `simplePagination` from the extras
subpath is 20,311 B gzip. The **client preset** is Partial: the only verified published figure is the
build-time CLI, `@graphql-codegen/cli` 7.4.1 at 501,156 B gzip including its 35 dependencies, which
never ships to an application; the generated runtime has no published figure. **gql.tada** is Yes,
measured: an entry re-exporting `{ graphql, readFragment }` from 1.11.3 is 2,761 B gzip, and includes
`@0no-co/graphql.web`.

## What is landing

| Item | Today | Landing |
| ---- | ----- | ------- |

## Reuse or reimplementation

Flamme implements fragment masking and type safety itself. It does not depend on
`@graphql-codegen/client-preset` or on `gql.tada`, and neither is in any package's dependencies. What
Flamme ships:

- a compiler that extracts, validates and prints each document, and emits one artifact module per
  document into `.flamme/artifacts/`;
- generated `$data`, `$key`, `$result`, `$input` and `$unmasked` types per document, from the schema
  and the flattened selection;
- runtime masking in the cache read, where a masked spread writes a ` $fragments` entry instead of the
  spread's fields;
- `.flamme/props.ts`, the generated runtime prop descriptor and validator for each `$key`, so a
  component can reject a lookalike object rather than render empty.

**Adopted.** From the client preset's model: per-document artifacts carrying a name, kind, hash, raw
document, root type and selection, with the TypeScript types built at compile time rather than in the
checker. From gql.tada: the required brand. The preset's ` $fragmentRefs` is optional, so `{}`
satisfies it; a required key makes "this prop must come from a spread of this fragment" a compile
error. Also from gql.tada: the colocated-fragment diagnostic, which is `FLM1002` here. From the
preset's `@defer` support: the readiness shape and `isFragmentReady`, which Flamme emits as
`is<Label>Ready` / `has<Label>` and types as `Incremental<T>`.

**Rejected.** Type-level document parsing as the primary mechanism: a compiler is already paid for,
re-deriving every document's type in the checker duplicates that work, makes editor latency
proportional to document count, and cannot produce a runtime selection tree, which is what runtime
masking and cache writes need. Identity masking as a type-only convention: identity `useFragment`
would leave Flamme strictly worse than the alternatives while also carrying a compiler. A
definition-level `@_unmask` is rejected in favour of the spread-level `@mask_disable`, because the
spread is where the decision is visible at the use site.

The deliberate loss is zero-codegen type inference. gql.tada derives types with no build step; Flamme
requires one, and in exchange the browser never parses a document and the cache has a real selection
tree to read.

## Sources and method

**Flamme cells.** Every Flamme marker was read from this repository on 2026-09-15, not from an earlier
edition of this page. The compiler and codegen claims are in the Rust crate and in
`packages/core/src/**`, the runtime claims in `packages/runtime/src/**` (`cache/`, `network/`,
`incremental.ts`, `optimistic.ts`, `serialize.ts`) and the Vue and router claims in
`packages/vue/src/**` and `packages/router/src/**`; the tests that exercise them are in the matching
`packages/*/test/` directories. Every Flamme `Partial` cell names its limit in the note above.

**Other tools.** The facts about Relay, Houdini, urql, the client preset and gql.tada come from their
published documentation and package sources at these versions, all checked 2026-09-14:
`relay-compiler` / `relay-runtime` / `react-relay` / `babel-plugin-relay` 21.0.1 (`eslint-plugin-relay`
2.1.0); `houdini` 2.0.11, `houdini-svelte` 3.0.6, `houdini-react` 2.3.1, `houdini-lsp` 2.0.5;
`urql` 5.0.4, `@urql/core` 6.0.3, `@urql/vue` 2.1.1, `@urql/exchange-graphcache` 9.0.1,
`@urql/exchange-persisted` 5.0.1; `@graphql-codegen/client-preset` 6.2.0 and `@graphql-codegen/cli`
7.4.1; `gql.tada` 1.11.3 and `@0no-co/graphqlsp` 1.17.5.

**Bundle figures.** Each measured figure names its entry. To reproduce one: write an entry module that
re-exports the named symbols, mark the framework packages external, and run esbuild with the entry as
the first argument:

`esbuild <entry> --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"' --external:vue --external:vue-router`

Then pipe the output through `gzip -9` and read the byte count. The Flamme entry marks `$flamme/*`
external as well, because that alias resolves to the app's own generated tree. The published
bundlephobia figures are that service's webpack bundle of the named package plus its dependencies,
minified and gzipped, so shared dependencies are counted once per package and the numbers are not
additive. Where the two methods disagree, the note keeps the measured figure and names the published
one.
