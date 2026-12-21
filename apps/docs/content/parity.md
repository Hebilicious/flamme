---
title: "Comparison with other clients"
group: "Start here"
order: 4
slug: "parity"
---

# Comparison with other clients

This page compares Flamme against the GraphQL clients and code generators Vue teams evaluate most often: **Vue Apollo / Apollo Client** (`@vue/apollo-composable` + `@apollo/client`), **urql** (`@urql/vue` + `@urql/exchange-graphcache`), **Villus**, **TanStack Vue Query** paired with **graphql-codegen**'s client preset or **gql.tada**, alongside **Relay** (React) and **Houdini** (Svelte and React).

**How to read the tables:**

- **Yes:** Built in and shipped by the stack's own packages.
- **Partial:** Shipped with a specific limit or requires an optional companion package (explained below each table).
- **No:** Not provided.
- **Unverified:** Available docs and source did not confirm the behavior.
- On the **Client bundle size** row, **Yes** means a reproducible gzip figure is reported below, **Partial** means only part of the stack is measured or build-tool sizes are published, and **Unverified** means no clean isolated runtime figure could be measured.

For side-by-side runtime, SSR, cache, codegen, and TypeScript measurements on the same GraphQL card workload, see [Client benchmark results](/client-benchmarks).

## Compile and types

| Capability                                    | Flamme | Vue Apollo | urql + Graphcache | Villus  | Vue Query + codegen/tada | Relay   | Houdini |
| --------------------------------------------- | ------ | ---------- | ----------------- | ------- | ------------------------ | ------- | ------- |
| Ahead-of-time compiler & codegen              | Yes    | Partial    | No                | No      | Partial                  | Yes     | Yes     |
| Runtime fragment masking                      | Yes    | Partial    | Partial           | No      | Partial                  | Yes     | Yes     |
| Fragment colocation                           | Yes    | Yes        | Yes               | Partial | Yes                      | Yes     | Yes     |
| Unused/unreachable fragment diagnostics       | Yes    | Partial    | Partial           | No      | Partial                  | Partial | No      |
| Type inference                                | Yes    | Yes        | Yes               | Partial | Yes                      | Yes     | Yes     |
| Runtime custom scalar marshalling             | Yes    | No         | No                | No      | No                       | No      | Yes     |
| Fragment arguments                            | Yes    | No         | No                | No      | No                       | Yes     | Yes     |
| Same fragment with two bindings on one record | Yes    | No         | No                | No      | No                       | Yes     | No      |

### Key differences

- **Ahead-of-time compilation:** Flamme (Rust compiler + TypeScript 7.1 content mapper), Relay (`relay-compiler` in Rust), and Houdini (Node + Go) compile every document ahead of time into runtime selection artifacts so the browser never parses GraphQL. **Vue Apollo** and **Vue Query + graphql-codegen** can precompile documents with `@graphql-codegen/client-preset`, while Apollo itself parses query strings at runtime without codegen. **urql** parses documents at runtime with `@0no-co/graphql.web` (memoized in a map), **Villus** sends string or `TypedDocumentNode` documents without a compiler, and **gql.tada** infers document types in TypeScript from a single `graphql-env.d.ts` schema file while parsing strings at runtime.
- **Fragment masking:** Flamme, Relay, and Houdini enforce masking at **runtime** by default, not just in TypeScript. In Flamme, a masked cache read strips child fields and emits a ` $fragments` reference, `$key` carries a required brand, and `.flamme/props.ts` generates real Vue prop validators (`is<Name>Key` and `<Name>Prop`). Masking is on by default (`defaultFragmentMasking: 'enable'`) with per-spread opt-out via `@mask_disable`. **Apollo Client** 4.x offers opt-in runtime `dataMasking: true` on `ApolloClient`, though it is off by default and `@vue/apollo-composable` does not yet mirror Apollo React's masked `useFragment` contract. **graphql-codegen**'s client preset and **gql.tada** (used with **urql** or **TanStack Vue Query**) mask at the type level only (`useFragment`/`readFragment`/`maskFragments` are identity functions, and codegen's optional ` $fragmentRefs?` lets `{}` pass type checking). **Villus** has no fragment masking.
- **Fragment colocation:** Flamme, Vue Apollo, urql, Vue Query + codegen/tada, Relay, and Houdini all support colocating fragments with components. Flamme enforces 1:1 component-fragment ownership (`FLM1075`/`FLM1076`): each fragment lives in a `.gql` file alongside its single owning `.vue` component (component subfolders by default) and is imported directly with native TypeScript 7.1 types and `fragmentProp()`. **Villus** supports GraphQL fragments in query strings or external `TypedDocumentNode` files without a fragment composable.
- **Unreachable fragment diagnostics:** Flamme fails the build on unreachable fragments (`FLM1002`) and unknown spreads (`FLM1001`), warns on spreads over unkeyed embedded types (`FLM1023`), and provides `flamme refs <Fragment>` for reverse lookups. **Relay** checks unused fields via `eslint-plugin-relay` rather than the compiler. **Vue Apollo**, **urql**, and **Vue Query + codegen/tada** rely on external GraphQLSP or ESLint plugins (GraphQLSP's co-located check only inspects call expressions). **Houdini** and **Villus** have no built-in unreachable-fragment check.
- **Type generation:** Flamme, Relay, Houdini, and `@graphql-codegen/client-preset` generate per-document modules so type-check cost stays localized. **gql.tada** parses documents inside the TypeScript type checker, trading build-step simplicity for slower type checking as document count grows. **Vue Apollo**, **urql**, **Villus**, and **TanStack Vue Query** consume `TypedDocumentNode` or explicit generics.
- **Runtime custom scalar marshalling:** Flamme and Houdini both support per-scalar `marshal` (outbound variables, including nested inputs and lists) and `unmarshal` (inbound reads, including SSR hydration) hooks in config. In Flamme, the cache stores JSON-safe wire values so `Date` and `bigint` survive serialization and hydration without custom snapshot codecs ([details](/types#custom-scalar-marshalling)). **Vue Apollo**, **urql**, **Villus**, **Vue Query + codegen/tada**, and **Relay** map custom scalars at the type level only (or require manual link/exchange/typePolicy transforms).
- **Fragment arguments:** Flamme implements the GraphQL fragment-arguments RFC syntax (`fragment F($size: Int! = 50) on User` and `...F(size: 100)`), compiles clones (`<Name>_<hash>`) for standard servers, and threads bindings through ` $fragments` references ([details](/fragments#fragment-arguments)). **Relay** uses `@argumentDefinitions` / `@arguments` and **Houdini** uses `@arguments` / `@with`. **Vue Apollo**, **urql**, **Villus**, and **Vue Query + codegen/tada** have no fragment parameters.
- **Multiple bindings on one record:** Flamme uses `@as(name: "...")` to give each extra binding its own property, cache key, and subscription (two unaliased conflicting bindings fail with `FLM1056`). **Relay** solves this with `@alias`. **Houdini** allows only one binding per fragment on a record.

## Runtime and data

| Capability                             | Flamme  | Vue Apollo | urql + Graphcache | Villus  | Vue Query + codegen/tada | Relay   | Houdini |
| -------------------------------------- | ------- | ---------- | ----------------- | ------- | ------------------------ | ------- | ------- |
| Normalized cache                       | Yes     | Yes        | Partial           | No      | No                       | Yes     | Yes     |
| Cache key configuration                | Yes     | Yes        | Yes               | No      | No                       | Yes     | Yes     |
| Lists and connections                  | Yes     | Partial    | Partial           | No      | No                       | Yes     | Yes     |
| Query-level cursor pagination          | Yes     | Partial    | Partial           | No      | Partial                  | No      | Yes     |
| Fragment-level cursor pagination       | Partial | No         | No                | No      | No                       | Yes     | Partial |
| Offset pagination                      | Yes     | Partial    | Partial           | No      | Partial                  | No      | Yes     |
| Optimistic updates and rollback        | Yes     | Yes        | Yes               | No      | Partial                  | Yes     | Partial |
| Optimistic temporary IDs               | Yes     | No         | Unverified        | No      | No                       | Partial | Yes     |
| Subscriptions                          | Yes     | Yes        | Partial           | Partial | No                       | Yes     | Partial |
| `@defer` / `@stream`                   | Yes     | Partial    | Partial           | No      | No                       | Partial | No      |
| Polling, focus/reconnect, GET, uploads | Yes     | Yes        | Partial           | Partial | Partial                  | Partial | Partial |
| Cache garbage collection and eviction  | Yes     | Yes        | Partial           | No      | Yes                      | Yes     | Partial |
| Local-first persistence and outbox     | Yes     | Partial    | Partial           | No      | Partial                  | No      | No      |
| Persisted queries                      | Partial | Partial    | Partial           | No      | Partial                  | Partial | Partial |

### Key differences

- **Normalized cache:** Flamme, Vue Apollo (`InMemoryCache`), Relay, and Houdini ship built-in normalized caches with entity-level updates. **urql** defaults to a document cache and requires `@urql/exchange-graphcache` for normalization. **Villus** and **TanStack Vue Query** use document/query-key caches without cross-query entity normalization, so mutating an entity requires tag invalidation (`Villus`) or manual `queryClient.setQueryData` / `invalidateQueries` calls (`Vue Query`).
- **Key configuration:** Flamme resolves keys in order: schema `@key`, `types[Type].keys`, `defaultKeys`, then `['id']`, and raises `MissingRecordError` in development when a payload misses its configured key. **Vue Apollo** uses `typePolicies[Type].keyFields`; **Relay** uses `defaultGetDataID` / `getDataID`; **Houdini** mirrors Flamme's config precedence; **urql** graphcache also checks `_id` by default.
- **Lists and connections:** Flamme supports `@list(name:)` and `@paginate(name:)` with generated `<Name>_insert`, `<Name>_remove`, `<Name>_toggle`, and `<Name>_upsert` spreads, `@append`/`@prepend`, `@listTarget`, `@allLists`, `@includeListID` (with typed `readonly __id: string`), `@listID`, and argument-matching `@when`/`@when_not` filters. **Relay** provides `@connection`, `ConnectionHandler`, and declarative append/prepend/delete directives. **Houdini** adds `_update` and `_delete` spreads plus `@parentID`. **Vue Apollo** and **urql** rely on imperative `typePolicies` / `cache.modify` or graphcache updaters.
- **Query-level cursor pagination:** Flamme and Houdini support `@paginate` directly on queries (`SinglePage` and `Infinite` modes, `loadNextPage()`, `loadPreviousPage()`, and compile-time checks `FLM1034`/`FLM1035`). **Vue Apollo** uses `fetchMore` paired with `relayStylePagination()` field policies; **urql** offers `relayPagination()` in `@urql/exchange-graphcache/extras`; **TanStack Vue Query** provides `useInfiniteQuery` with manual `getNextPageParam`. **Relay** focuses pagination on fragments (`usePaginationFragment`).
- **Fragment-level cursor pagination and refetching:** **Relay** ships first-class `@connection`, `@refetchable`, `usePaginationFragment`, and `useRefetchableFragment` (re-resolving owners via `Node`, `Viewer`, or `Query`). Flamme (`usePaginatedFragment`, `useRefetchableFragment`) and Houdini similarly generate companion pagination and `@refetchable` queries: Flamme resolves owners via `Query.node(id:)` for `Node` types or `types.<Type>.resolveQuery` for non-`Node` schemas, while paginated fields cannot sit inside `@list` (`FLM1046`). **Vue Apollo**, **urql**, **Villus**, and **TanStack Vue Query** attach pagination to queries rather than fragment-owned companions.
- **Offset pagination:** Flamme and Houdini both support `limit`/`offset` pagination on list fields (`loadNextPage()`, compile checks `FLM1036`/`FLM1037`). **Vue Apollo** (`offsetLimitPagination()`), **urql** (`simplePagination()`), and **TanStack Vue Query** (`useInfiniteQuery` / `keepPreviousData`) provide offset helpers; **Relay** uses manual updaters.
- **Optimistic updates and temporary IDs:** Flamme (`useMutation({ optimistic })` + `@optimisticKey`), **Relay** (`optimisticResponse` + `optimisticUpdater`), **Vue Apollo** (`optimisticResponse` + `update`), and **urql** all provide first-class optimistic updates with automatic rollback on failure. Flamme stamps `@@optimistic:<n>` temporary IDs and remaps them to server IDs on confirmation automatically. **Relay** supports optimistic layers broadly (its main caveat is not combining optimistic responses with `@defer`/`@stream`, and manual temporary IDs rather than automatic remapping). **Houdini** supports `@optimisticKey`, though its optimistic types omit fields from spread fragments. **TanStack Vue Query** supports per-query optimistic rollback via `onMutate`/`onError` without normalized cross-query propagation.
- **Subscriptions:** Flamme ships zero-dependency transports for both `graphql-transport-ws` (`createWebSocketTransport`) and `graphql-sse` (`createSseTransport`, supporting both single-POST and multiplexed-GET modes), complete with reconnection, jitter, and queueing. **Relay** (`requestSubscription` / `useSubscription`) and **Vue Apollo** (`useSubscription` + `GraphQLWsLink`) provide first-class normalized subscription hooks over a pluggable transport link/network layer. **Houdini**, **urql**, and **Villus** provide subscription hooks/plugins with bring-your-own transport libraries. **TanStack Vue Query** has no built-in GraphQL subscription primitive.

```proof
id: subscription-runs-over-graphql-sse
claim: Subscriptions run over graphql-sse and write streamed payloads straight into the cache.
check: subscription-runs-over-graphql-sse
expected: One POST carries the document with `accept: text/event-stream`; streamed frames update both the handle and cache, and the transport returns to idle on `complete`.
```

- **`@defer` and `@stream`:** Flamme supports incremental delivery end to end on the client: the compiler preserves the directives, the fetch transport parses both `multipart/mixed` and the 2024 `pending`/`incremental`/`completed` format, patches merge into the cache, `useQuery`/`useFragment` expose `hasNext`, `deferred`, and `partial`, and `<Deferred>` / `useDeferred` render fallbacks until labels resolve. Route loaders resolve on the initial payload so navigation paints immediately while patches stream in; during SSR, route loaders render `@loading` / `<Deferred>` placeholders on that first payload, while `useAwaitedQuery` and `client.query()` wait for all patches (`hasNext: false`). **Relay** compiles and merges `@defer`/`@stream` payloads when your network layer supplies a multipart observer; **Apollo Client** supports `@defer` via multipart incremental handlers without `@stream`; **urql** handles `@defer` in graphcache without `@stream`-specific handling; **Houdini**, **Villus**, and **TanStack Vue Query** do not merge incremental payloads.
- **Polling, focus/reconnect refetch, GET queries, and multipart uploads:** Flamme ships `pollInterval`, `refetchOnReconnect`, `refetchOnWindowFocus`, HTTP `GET` query support (`method: 'GET'`), and GraphQL multipart file uploads (`File`/`Blob` detection in `createFetchTransport`) in the core runtime. **Vue Apollo** provides polling, refetch hooks, GET queries, and upload links. **TanStack Vue Query** provides rich polling and focus/reconnect refetching natively, while GET and GraphQL multipart upload encoding live in your fetch function.
- **Cache garbage collection and eviction:** Flamme exposes `gc: { maxRecords, ttlMs }` eviction policies plus explicit `cache.evict()` / `cache.gc()` keeping active subscribers pinned. **Apollo Client** (`cache.gc()`, `cache.evict()`), **Relay** (reference-counted store GC), and **TanStack Vue Query** (`gcTime` per query key) all provide mature eviction models.
- **Local-first persistence and durable outbox:** `@flamme-graphql/local` persists the normalized cache to IndexedDB/localStorage and queues offline mutations with replay receipts, cross-tab Web Locks coordination, and credential holds. **Apollo Client** (`apollo3-cache-persist`), **urql** (`makeAsyncStorage`), and **TanStack Vue Query** (`@tanstack/query-persist-client-core`) offer optional persistence plugins without a built-in transactional GraphQL mutation outbox.
- **Persisted queries:** Every stack supporting persisted queries is **Partial** because your server owns operation registration. Flamme generates `.flamme/persisted.json` with `flamme generate --persisted`, checks freshness in CI via `flamme check --persisted` (`FLM1025`), and supports Apollo APQ retries via `persistedQueries` on `createFlamme` or `createClient` using each artifact's SHA-256 hash. See [Persisted queries](/persisted-queries).

## SSR, integration, and ecosystem

| Capability                 | Flamme  | Vue Apollo | urql + Graphcache | Villus  | Vue Query + codegen/tada | Relay   | Houdini    |
| -------------------------- | ------- | ---------- | ----------------- | ------- | ------------------------ | ------- | ---------- |
| SSR and hydration          | Partial | Partial    | Partial           | Partial | Partial                  | Partial | Partial    |
| Router integration         | Yes     | No         | No                | No      | No                       | Partial | Partial    |
| Vue support                | Yes     | Yes        | Yes               | Yes     | Yes                      | No      | No         |
| Meta-framework integration | Yes     | Partial    | Partial           | No      | Partial                  | No      | Yes        |
| DevTools inspector         | Yes     | Yes        | Yes               | No      | Yes                      | Yes     | No         |
| Editor tooling / LSP       | Yes     | Partial    | Partial           | No      | Partial                  | Yes     | Yes        |
| Client bundle size         | Yes     | Yes        | Yes               | Partial | Partial                  | Yes     | Unverified |

### Key differences

- **SSR and hydration:** Flamme creates one client per request, runs route loaders during SSR navigation, transfers cache state with `serialize()` / `hydrate()`, and provides `useAwaitedQuery` for non-route queries. Like Vue Apollo, urql, Villus, Vue Query, Relay, and Houdini, it is **Partial** because SSR does not stream incremental `@defer`/`@stream` HTML patches (route loaders settle on the first payload and `useAwaitedQuery` waits for all patches).
- **Router integration:** Flamme turns `src/pages/` into lazy-loaded routes with generated `vue-router` data loaders, composed layout + page queries, and `usePageQuery(Doc)`. **Relay** ships `loadQuery`, `usePreloadedQuery`, and EntryPoints specifically designed for render-as-you-fetch router integration (paired with React Router, Next.js, or custom routers), without shipping a filesystem router plugin itself. **Houdini** ships a React filesystem router and integrates with SvelteKit's router in Svelte. **Vue Apollo**, **urql**, **Villus**, and **TanStack Vue Query** are router-agnostic.
- **Vue and meta-framework support:** Flamme is built for Vue 3.6 (including pure Vapor mode with `createVaporApp` / `<script setup vapor>`) and ships a first-party Nuxt 5 module (`@flamme-graphql/nuxt`) that wires content mappers, per-request clients, payload hydration, `DataLoaderPlugin` loaders, and Nuxt DevTools ([Nuxt guide](/nuxt)). **Vue Apollo** (`@vue/apollo-composable` + community `@nuxtjs/apollo`), **urql** (`@urql/vue`, with `@urql/next` for Next.js and community Nuxt wiring), **Villus** (Vue-native), and **TanStack Vue Query** (`@tanstack/vue-query` + manual Nuxt `useState` dehydrate/hydrate) all run in Vue. **Relay** targets React and **Houdini** targets SvelteKit and React.
- **DevTools inspector:** Flamme ships a first-party Vue DevTools and Nuxt DevTools inspector (`Flamme GraphQL`) and timeline (`Flamme Operations`) that tree-shakes to 0 bytes in production ([DevTools guide](/devtools)). **Apollo Client**, **urql**, **TanStack Vue Query**, and **Relay** also provide dedicated DevTools extensions or panels.
- **Editor tooling and LSP:** Flamme ships both a TypeScript 7.1 content mapper (`@flamme-graphql/content-mapper`) and a dedicated GraphQL Language Server (`flamme lsp` / `flamme-lsp`) backed by the same Rust compiler as `flamme check`. Together with `@vue/content-mapper`, `tsc --runExternalCode` type-checks `.vue`, `.gql`, and `.ts` files directly in memory with zero generated files on disk, while `flamme lsp` provides schema-aware completion, directive completion, hover docs, fragment go-to-definition, and live `FLM` diagnostics ([Editor setup and LSP](/editor-setup)). Alongside it, `flamme check --json`, `flamme explain`, and `flamme refs` power CI and coding agents. **Relay** and **Houdini** also ship dedicated language servers. **Vue Apollo**, **urql**, and **Vue Query + codegen/tada** rely on GraphQLSP or editor plugins (GraphQLSP does not run inside `.vue` SFCs).

### Measured client bundle sizes

All measured figures below were bundled at commit `c020e317` with `esbuild --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"' --define:import.meta.env.DEV=false` (marking framework packages external) and compressed with `gzip -9` (decimal KB, 1 KB = 1,000 B). Flamme's runtime trades larger bundle weight than minimal document-cache or core-only clients (such as `urql`) for a built-in normalized cache, runtime fragment masking, incremental `@defer`/`@stream` parsing, and zero-dependency WebSocket/SSE transports:

| Client / entry                                            | Gzipped                   | Notes                                                                                                                          |
| --------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Flamme** (`runtime`)                                    | **49.6 KB** (49,620 B)    | 165.1 KB minified; compiler is Node-only and ships 0 B to the browser.                                                         |
| **Flamme** (`runtime` + `vue`)                            | **57.3 KB** (57,260 B)    | `vue` external, without `@flamme-graphql/local` (**71.7 KB** / 71,681 B with `@flamme-graphql/local` included).                |
| **Flamme** (`runtime` + `vue` + `router` + `router/auto`) | **66.0 KB** (66,040 B)    | `vue`, `vue-router`, and `$flamme/*` external (**80.5 KB** / 80,451 B with `@flamme-graphql/local` included).                  |
| **Apollo Client** (`@apollo/client` 4.3.9)                | **53.9 KB** (53,935 B)    | `ApolloClient` + `InMemoryCache` + `HttpLink` (`rxjs` + `graphql` bundled; framework bindings external).                       |
| **Relay** (`relay-runtime` 21.0.1)                        | **56.1 KB** (56,114 B)    | `react` external (`react-relay` adds React bindings on top).                                                                   |
| **urql** (`@urql/core` 6.0.4 / `+ graphcache` 9.0.3)      | **11.1 KB** / **19.3 KB** | 11,058 B / 19,303 B gzip; framework bindings external; document cache vs normalized graphcache.                                |
| **gql.tada** (`1.11.6`, `initGraphQLTada` + masking)      | **2.8 KB** (2,780 B)      | Includes `@0no-co/graphql.web`; no client or cache (add `@tanstack/vue-query` or `urql` for transport).                        |
| **Villus** / **TanStack Vue Query**                       | Not locally re-measured   | Document/query-key caches without a normalized entity store; final weight depends on the chosen transport and codegen pairing. |
| **Houdini**                                               | Unverified                | Main package mixes build-time code; no isolated runtime gzip figure published.                                                 |
| **Codegen client preset**                                 | Build-time only           | `@graphql-codegen/cli` never ships to the browser; runtime weight comes from your chosen client adapter.                       |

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

External package versions below are aligned with the benchmark harness ([Client benchmark results](/client-benchmarks)) and npm registry releases checked alongside this comparison:

- **Flamme:** commit `c020e317` (matching [Client benchmark results](/client-benchmarks))
- **Apollo / Vue Apollo:** `@apollo/client` 4.3.9 (benchmarked), `@vue/apollo-composable` 5.0.0-beta.1
- **urql:** `@urql/core` 6.0.4, `@urql/exchange-graphcache` 9.0.3 (benchmarked), `@urql/vue` 2.1.1
- **Villus:** `villus` 3.5.2
- **TanStack Vue Query + codegen / gql.tada:** `@tanstack/vue-query` 5.108.9, `@graphql-codegen/cli` 8.0.0, `@graphql-codegen/client-preset` 7.0.1, `gql.tada` 1.11.6
- **Relay:** `relay-compiler` 21.0.1, `relay-runtime` 21.0.1, `react-relay` 21.0.1 (`eslint-plugin-relay` 2.1.0)
- **Houdini:** `houdini` 2.0.13 (benchmarked), `houdini-svelte` 3.0.6, `houdini-react` 2.3.1, `houdini-lsp` 2.0.5

To reproduce any measured bundle size, re-export the listed runtime symbols from an entry file, bundle with `esbuild <entry> --bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"' --define:import.meta.env.DEV=false --tsconfig-raw='{}'` (passing `--external:` for framework packages and `$flamme/*`), pipe through `gzip -9`, and check the byte count.
