---
title: "Comparison with other clients"
group: "Start here"
order: 4
slug: "parity"
---

# Comparison with other clients

This page compares Flamme against the GraphQL clients and code generators Vue teams evaluate most often: **Relay** (React), **Houdini** (Svelte and React), **urql** (with `@urql/exchange-graphcache`), **graphql-codegen**'s client preset, and **gql.tada**.

**How to read the tables:**

- **Yes:** Built in and shipped by the tool's own packages.
- **Partial:** Shipped with a specific limit or requires an optional companion package (explained below each table).
- **No:** Not provided.
- **Unverified:** Available docs and source did not confirm the behavior.
- On the **Client bundle size** row, **Yes** means a reproducible gzip figure is reported below, **Partial** means only build-tool sizes are published, and **Unverified** means no clean runtime figure could be measured.

For live benchmark numbers on route latency, cache updates, and coding-agent edits, see [Client benchmark results](/client-benchmarks).

## Compile and types

| Capability                                    | Flamme | Relay   | Houdini | urql    | Codegen preset | gql.tada |
| --------------------------------------------- | ------ | ------- | ------- | ------- | -------------- | -------- |
| Ahead-of-time compiler & codegen              | Yes    | Yes     | Yes     | No      | Yes            | Partial  |
| Runtime fragment masking                      | Yes    | Yes     | Yes     | Partial | Partial        | Partial  |
| Fragment colocation                           | Yes    | Yes     | Yes     | Yes     | Yes            | Yes      |
| Unused/unreachable fragment diagnostics       | Yes    | Partial | No      | Partial | Partial        | Partial  |
| Type inference                                | Yes    | Yes     | Yes     | Yes     | Yes            | Yes      |
| Runtime custom scalar marshalling             | Yes    | No      | Yes     | No      | No             | No       |
| Fragment arguments                            | Yes    | Yes     | Yes     | No      | No             | No       |
| Same fragment with two bindings on one record | Yes    | Yes     | No      | No      | No             | No       |

### Key differences

- **Ahead-of-time compilation:** Flamme (Rust compiler), Relay (`relay-compiler` in Rust), Houdini (Node + Go), and graphql-codegen's client preset all compile documents ahead of time so the browser never parses GraphQL. In Flamme, calling an uncompiled `graphql()` tag throws at runtime. **urql** parses documents at runtime with `@0no-co/graphql.web` (memoized in a map). **gql.tada** generates a single `graphql-env.d.ts` schema file and infers document types in TypeScript without per-document files, but `graphql()` still parses strings at runtime.
- **Fragment masking:** Flamme, Relay, and Houdini enforce masking at **runtime**, not just in TypeScript. In Flamme, a masked cache read strips child fields and emits a ` $fragments` reference, `$key` carries a required brand, and `.flamme/props.ts` generates real Vue prop validators (`is<Name>Key` and `<Name>Prop`). Masking is on by default (`defaultFragmentMasking: 'enable'`) with per-spread opt-out via `@mask_disable`. **graphql-codegen** and **gql.tada** mask at the type level only (`readFragment`/`maskFragments` are identity functions, and codegen's optional ` $fragmentRefs?` lets `{}` pass type checking). **urql** has no built-in fragment API and relies on the client preset for type-only masking.
- **Fragment colocation:** All six support colocating fragments with components. Flamme requires fragments inline in `<script setup>` via `graphql()`, while rejecting inline queries in `.vue` files (`FLM1027`) so routes stay statically discoverable.
- **Unreachable fragment diagnostics:** Flamme fails the build on unreachable fragments (`FLM1002`) and unknown spreads (`FLM1001`), warns on spreads over unkeyed embedded types (`FLM1023`), and provides `flamme refs <Fragment>` for reverse lookups. **Houdini** has no unreachable-fragment check. **Relay** checks unused fields via `eslint-plugin-relay` rather than the compiler, and **urql**, **codegen**, and **gql.tada** rely on external GraphQLSP or ESLint plugins (GraphQLSP's co-located check only inspects call expressions).
- **Type generation:** Flamme, Relay, and Houdini generate per-document modules so type-check cost stays localized. **gql.tada** parses documents inside the TypeScript type checker, which trades build-step simplicity for slower type checking as document count grows. **urql** consumes `TypedDocumentNode` with explicit hook generics.
- **Runtime custom scalar marshalling:** Flamme and Houdini both support per-scalar `marshal` (outbound variables, including nested inputs and lists) and `unmarshal` (inbound reads, including SSR hydration) hooks in config. In Flamme, the cache stores JSON-safe wire values so `Date` and `bigint` survive serialization and hydration without custom snapshot codecs ([details](/types#custom-scalar-marshalling)). **Relay**, **urql**, **codegen**, and **gql.tada** map custom scalars at the type level only.
- **Fragment arguments:** Flamme implements the GraphQL fragment-arguments RFC syntax (`fragment F($size: Int! = 50) on User` and `...F(size: 100)`), compiles clones (`<Name>_<hash>`) for standard servers, and threads bindings through ` $fragments` references ([details](/fragments#fragment-arguments)). **Relay** uses `@argumentDefinitions` / `@arguments` and **Houdini** uses `@arguments` / `@with`. **urql**, **codegen**, and **gql.tada** have no fragment parameters.
- **Multiple bindings on one record:** Flamme uses `@as(name: "...")` to give each extra binding its own property, cache key, and subscription (two unaliased conflicting bindings fail with `FLM1056`). **Relay** solves this with `@alias`. **Houdini** allows only one binding per fragment on a record.

## Runtime and data

| Capability                       | Flamme  | Relay   | Houdini | urql       | Codegen preset | gql.tada |
| -------------------------------- | ------- | ------- | ------- | ---------- | -------------- | -------- |
| Normalized cache                 | Yes     | Yes     | Yes     | Partial    | No             | No       |
| Cache key configuration          | Yes     | Yes     | Yes     | Yes        | No             | No       |
| Lists and connections            | Yes     | Yes     | Yes     | Partial    | No             | No       |
| Query-level cursor pagination    | Yes     | No      | Yes     | Partial    | No             | No       |
| Fragment-level cursor pagination | Partial | Partial | Partial | No         | No             | No       |
| Offset pagination                | Yes     | No      | Yes     | Partial    | No             | No       |
| Optimistic updates and rollback  | Yes     | Partial | Partial | Yes        | No             | No       |
| Optimistic temporary IDs         | Yes     | Partial | Yes     | Unverified | No             | No       |
| Subscriptions                    | Yes     | Partial | Partial | Partial    | No             | No       |
| `@defer` / `@stream`             | Yes     | Partial | No      | Partial    | Partial        | Partial  |
| Persisted queries                | Partial | Partial | Partial | Partial    | Partial        | Partial  |

### Key differences

- **Normalized cache:** Flamme, Relay, and Houdini ship built-in normalized caches with optimistic layers and refcounted subscriptions. **urql** defaults to a document cache and requires `@urql/exchange-graphcache` for normalization. **codegen** and **gql.tada** do not ship a runtime client or cache.
- **Key configuration:** Flamme resolves keys in order: schema `@key`, `types[Type].keys`, `defaultKeys`, then `['id']`, and raises `MissingRecordError` in development when a payload misses its configured key. **Relay** uses `defaultGetDataID` / `getDataID`; **Houdini** mirrors Flamme's config precedence; **urql** graphcache also checks `_id` by default.
- **Lists and connections:** Flamme supports `@list(name:)` and `@paginate(name:)` with generated `<Name>_insert`, `<Name>_remove`, `<Name>_toggle`, and `<Name>_upsert` spreads, `@append`/`@prepend`, `@listTarget`, `@allLists`, `@includeListID` (with typed `readonly __id: string`), `@listID`, and argument-matching `@when`/`@when_not` filters. **Relay** provides `@connection`, `ConnectionHandler`, and declarative append/prepend/delete directives. **Houdini** adds `_update` and `_delete` spreads plus `@parentID`. **urql** relies on imperative graphcache updaters.
- **Query-level cursor pagination:** Flamme and Houdini support `@paginate` directly on queries (`SinglePage` and `Infinite` modes, `loadNextPage()`, `loadPreviousPage()`, and compile-time checks `FLM1034`/`FLM1035`). **Relay** only paginates fragments. **urql** offers `relayPagination()` in `@urql/exchange-graphcache/extras`, with documented limits around infinite lists and selective page eviction.
- **Fragment-level cursor pagination and refetching:** Flamme (`usePaginatedFragment`, `useRefetchableFragment`), Relay (`usePaginationFragment`, `useRefetchableFragment`), and Houdini all require a way to re-resolve an owner record on the schema. In Flamme, the compiler generates `<FragmentName>_Pagination_Query` and `@refetchable(queryName:)` companions for both Relay `Node` types (`Query.node(id:)`) and non-`Node` types configured via `types.<Type>.resolveQuery`, while paginated fields cannot sit inside `@list` (`FLM1046`). Relay requires `@connection` + `@refetchable` on `Viewer`, `Query`, or `Node`. Houdini imposes similar re-resolution and `@list` limits.
- **Offset pagination:** Flamme and Houdini both support `limit`/`offset` pagination on list fields (`loadNextPage()`, compile checks `FLM1036`/`FLM1037`). **Relay** requires manual updaters; **urql** provides `simplePagination()` with field-level limits.
- **Optimistic updates and temporary IDs:** Flamme (`useMutation({ optimistic })` + `@optimisticKey`) writes mutations to an optimistic layer, rolls back cleanly on error/abort, stamps `@@optimistic:<n>` temporary IDs, and remaps them to server IDs on confirmation. **Relay** cannot combine optimistic responses with `@defer`/`@stream` and does not automatically remap temp IDs to server IDs. **Houdini** supports `@optimisticKey`, though its optimistic types omit fields from spread fragments. **urql** supports optimistic layers, while automatic temp-ID remapping is unverified in graphcache 9.0.1.
- **Subscriptions:** Flamme ships zero-dependency transports for both `graphql-transport-ws` (`createWebSocketTransport`) and `graphql-sse` (`createSseTransport`, supporting both single-POST and multiplexed-GET modes), complete with reconnection, jitter, and queueing. **Relay**, **Houdini**, and **urql** ship subscription hooks/exchanges but expect you to supply the underlying transport library.

```proof
id: subscription-runs-over-graphql-sse
claim: Subscriptions run over graphql-sse and write streamed payloads straight into the cache.
check: subscription-runs-over-graphql-sse
expected: One POST carries the document with `accept: text/event-stream`; streamed frames update both the handle and cache, and the transport returns to idle on `complete`.
```

- **`@defer` and `@stream`:** Flamme supports incremental delivery end to end on the client: the compiler preserves the directives, the fetch transport parses both `multipart/mixed` and the 2024 `pending`/`incremental`/`completed` format, patches merge into the cache, `useQuery`/`useFragment` expose `hasNext`, `deferred`, and `partial`, and `<Deferred>` / `useDeferred` render fallbacks until labels resolve. Route loaders resolve on the initial payload so navigation paints immediately while patches stream in; during SSR, route loaders render `@loading` / `<Deferred>` placeholders on that first payload, while `useAwaitedQuery` and `client.query()` wait for all patches (`hasNext: false`). **Relay** delegates multipart parsing to your network layer; **Houdini** has no support; **urql** handles `@defer` in graphcache without `@stream`-specific handling; **codegen** and **gql.tada** emit metadata/types only.
- **Persisted queries:** Every tool is **Partial** because your server owns registration. Flamme generates `.flamme/persisted.json` with `flamme generate --persisted`, checks freshness in CI via `flamme check --persisted` (`FLM1025`), and supports Apollo APQ retries via `persistedQueries` on `createFlamme` or `createClient` using each artifact's SHA-256 hash. See [Persisted queries](/persisted-queries).

## SSR, integration, and ecosystem

| Capability                 | Flamme  | Relay   | Houdini    | urql    | Codegen preset | gql.tada |
| -------------------------- | ------- | ------- | ---------- | ------- | -------------- | -------- |
| SSR and hydration          | Partial | Partial | Partial    | Partial | No             | No       |
| Router integration         | Yes     | No      | Partial    | No      | No             | No       |
| Framework support          | Yes     | Yes     | Yes        | Yes     | Partial        | Partial  |
| Meta-framework integration | Yes     | No      | Yes        | Yes     | No             | No       |
| Editor tooling             | Yes     | Yes     | Yes        | Partial | Partial        | Partial  |
| Client bundle size         | Yes     | Yes     | Unverified | Yes     | Partial        | Yes      |

### Key differences

- **SSR and hydration:** Flamme creates one client per request, runs route loaders during SSR navigation, transfers cache state with `serialize()` / `hydrate()`, and provides `useAwaitedQuery` for non-route queries. Like Relay, Houdini, and urql, it is **Partial** because SSR does not stream incremental `@defer`/`@stream` HTML patches (route loaders settle on the first payload and `useAwaitedQuery` waits for all patches).
- **Router integration:** Flamme turns `src/pages/` into lazy-loaded routes with generated loaders, composed layout + page queries, and `usePageQuery()`. **Houdini** ships a React filesystem router and uses SvelteKit's router in Svelte. **Relay**, **urql**, **codegen**, and **gql.tada** are router-agnostic.
- **Framework and meta-framework support:** Flamme is built specifically for Vue and ships a first-party Nuxt module (`@flamme-graphql/nuxt`) that wires codegen, per-request clients, payload hydration, and `DataLoaderPlugin` loaders ([Nuxt guide](/nuxt)). **Relay** targets React (no first-party Next.js adapter). **Houdini** integrates with SvelteKit and React. **urql** supports React, Preact, Vue, Svelte, and Solid, with `@urql/next` for Next.js (no first-party Nuxt module). **gql.tada**'s TypeScript plugin covers `.ts`/`.tsx` in editors, while `.vue`/`.svelte` rely on its CLI `check`.
- **Editor tooling:** Flamme ships a dedicated GraphQL Language Server (`flamme lsp` / `flamme-lsp`), backed by the same Rust compiler as `flamme check`, providing schema-aware completion, Flamme directive completion, hover docs, fragment go-to-definition, and real-time `FLM` diagnostics across `.gql`/`.graphql` files and ``graphql(`...`)`` blocks inside `.vue` and `.ts` files ([Editor setup and LSP](/editor-setup)). Alongside it, `vue-tsc` checks all generated TypeScript directly and `flamme check --json`, `flamme explain`, and `flamme refs` power CI and coding agents. **Relay** and **Houdini** also ship dedicated language servers. **urql**, **codegen**, and **gql.tada** rely on GraphQLSP or editor plugins (with GraphQLSP not running inside `.vue` files).

### Measured client bundle sizes

All measured figures below were bundled with `esbuild --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"'` (marking framework packages external) and compressed with `gzip -9`:

| Client / entry                                            | Gzipped                   | Notes                                                                                          |
| --------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------- |
| **Flamme** (`runtime`)                                    | **32.4 KB** (32,430 B)    | 107.2 KB minified; compiler is Node-only and ships 0 B to the browser.                         |
| **Flamme** (`runtime` + `vue`)                            | **40.6 KB** (40,623 B)    | 132.6 KB minified (`vue` external).                                                            |
| **Flamme** (`runtime` + `vue` + `router` + `router/auto`) | **45.8 KB** (45,794 B)    | 147.5 KB minified (`vue`, `vue-router`, and `$flamme/*` external).                             |
| **Relay** (`relay-runtime` / `react-relay`)               | **56.2 KB** / **79.7 KB** | Measured with `react` external (Bundlephobia 21.0.1 reports 50.4 KB / 70.5 KB).                |
| **urql** (core + vue / + graphcache + pagination)         | **10.9 KB** / **20.3 KB** | `vue` external; document cache vs normalized graphcache + pagination extras.                   |
| **gql.tada** (`graphql` + `readFragment`)                 | **2.8 KB** (2,761 B)      | Includes `@0no-co/graphql.web`; no client or cache.                                            |
| **Houdini**                                               | Unverified                | Main package mixes build-time code; no isolated runtime gzip figure published.                 |
| **Codegen client preset**                                 | Build-time only           | `@graphql-codegen/cli` is 501 KB gzip (never shipped to browser); no runtime figure published. |

## Why Flamme does not wrap codegen or gql.tada

Flamme implements its own compiler, type emitter, and runtime masking instead of wrapping `@graphql-codegen/client-preset` or `gql.tada`.

**What Flamme adopts from prior art:**

- Per-document artifacts with prebuilt TypeScript types (like graphql-codegen's preset and Relay) so type checking stays fast as your app grows.
- Required fragment brands and unused-fragment diagnostics (`FLM1002`), inspired by `gql.tada`, so `{}` can never impersonate a fragment prop.
- Incremental readiness helpers (`is<Label>Ready`, `has<Label>`, `Incremental<T>`) for `@defer`.

**What Flamme deliberately rejects:**

- **Type-level GraphQL parsing:** A build-time compiler is already required to emit runtime selection trees for masking and caching. Re-parsing documents inside TypeScript duplicates that work and slows down your editor.
- **Type-only masking:** Identity `useFragment` helpers can be bypassed with casts and provide no per-fragment reactivity.
- **Definition-level `@_unmask`:** Flamme uses spread-level `@mask_disable` so unmasking is visible right where the parent spreads the fragment.

The deliberate trade-off is requiring a build step (`flamme generate` or the Vite plugin) instead of zero-codegen inference like `gql.tada`. In return, the browser never parses GraphQL strings and every fragment gets real runtime masking and fine-grained cache updates.

## Versions and methodology

Flamme measurements reflect the repository packages as of 2026-09-15. External tool capabilities and sizes were checked against published docs and package sources on 2026-09-14:

- **Relay:** `relay-compiler`, `relay-runtime`, `react-relay`, `babel-plugin-relay` 21.0.1 (`eslint-plugin-relay` 2.1.0)
- **Houdini:** `houdini` 2.0.11, `houdini-svelte` 3.0.6, `houdini-react` 2.3.1, `houdini-lsp` 2.0.5
- **urql:** `urql` 5.0.4, `@urql/core` 6.0.3, `@urql/vue` 2.1.1, `@urql/exchange-graphcache` 9.0.1, `@urql/exchange-persisted` 5.0.1
- **graphql-codegen:** `@graphql-codegen/client-preset` 6.2.0, `@graphql-codegen/cli` 7.4.1
- **gql.tada:** `gql.tada` 1.11.3, `@0no-co/graphqlsp` 1.17.5

To reproduce any measured bundle size, re-export the listed runtime symbols from an entry file, bundle with `esbuild <entry> --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"'` (passing `--external:` for framework packages and `$flamme/*`), pipe through `gzip -9`, and check the byte count.
