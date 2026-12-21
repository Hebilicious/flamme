---
title: "Comparison with other clients"
group: "Start here"
order: 4
slug: "parity"
---

# Comparison with other clients

How Flamme compares with the GraphQL stacks Vue teams evaluate most: **Vue Apollo**, **urql + Graphcache**, **Villus**, **Vue Query + codegen/tada**, plus **Relay** (React) and **Houdini** (Svelte/React).

Legend: **✓** built in · **◐** partial or companion package · **–** not provided. For measured timings and bundle sizes on the same workload, see [Client benchmark results](/client-benchmarks).

## Compiler and types

| Capability                                         | Flamme | Vue Apollo | urql + Graphcache | Villus | Vue Query + codegen/tada | Relay | Houdini |
| -------------------------------------------------- | ------ | ---------- | ----------------- | ------ | ------------------------ | ----- | ------- |
| AOT Rust/native compiler (zero browser parser)     | ✓      | ◐          | –                 | –      | ◐                        | ✓     | ✓       |
| Native TS 7.1 content mappers (no codegen watcher) | ✓      | –          | –                 | –      | –                        | –     | –       |
| Runtime fragment masking                           | ✓      | ◐          | ◐                 | –      | ◐                        | ✓     | ✓       |
| Enforced 1:1 component-fragment ownership          | ✓      | –          | –                 | –      | –                        | –     | –       |
| Unused/unreachable fragment errors                 | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | –       |
| Runtime custom scalar marshalling                  | ✓      | –          | –                 | –      | –                        | –     | ✓       |
| Fragment arguments & `@as` multi-binding           | ✓      | –          | –                 | –      | –                        | ✓     | ◐       |

- **Zero codegen watchers:** Flamme pairs `@flamme-graphql/content-mapper` and `@vue/content-mapper` so TypeScript 7.1 types `.gql` files and `<fragment lang="graphql">` Vue SFC blocks directly in memory.
- **Real runtime masking:** Masked cache reads strip child fields and enforce branded `$key` props (`fragmentProp()`). Codegen and `gql.tada` mask at the type level only; Apollo 4 offers opt-in `dataMasking: true` (off by default and not mirrored in `@vue/apollo-composable`).
- **Compiler-owned diagnostics:** `FLM1002` (unreachable fragment), `FLM1075`/`FLM1076` (fragment ownership), and `FLM1056` (conflicting bindings) run inside one Rust compiler instead of separate ESLint/GraphQLSP plugins.

## Runtime and data

| Capability                                                 | Flamme | Vue Apollo | urql + Graphcache | Villus | Vue Query + codegen/tada | Relay | Houdini |
| ---------------------------------------------------------- | ------ | ---------- | ----------------- | ------ | ------------------------ | ----- | ------- |
| Normalized entity cache                                    | ✓      | ✓          | ◐                 | –      | –                        | ✓     | ✓       |
| Declarative `@list` mutations (`insert`/`remove`/`toggle`) | ✓      | ◐          | ◐                 | –      | –                        | ✓     | ✓       |
| Cursor & offset `@paginate`                                | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | ✓       |
| Optimistic rollback & automatic `@optimisticKey` remap     | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | ◐       |
| Zero-dep WebSocket & `graphql-sse` subscriptions           | ✓      | ◐          | ◐                 | ◐      | –                        | ◐     | ◐       |
| `@defer` and `@stream` incremental delivery                | ✓      | ◐          | ◐                 | –      | –                        | ◐     | –       |
| Durable offline outbox & cross-tab persistence             | ✓      | ◐          | ◐                 | –      | ◐                        | –     | –       |
| Cache GC, polling, focus/reconnect, GET, uploads           | ✓      | ✓          | ◐                 | ◐      | ◐                        | ◐     | ◐       |
| Persisted queries (SHA-256 manifest + APQ)                 | ◐      | ◐          | ◐                 | –      | ◐                        | ◐     | ◐       |

- **Normalized cache by default:** Entity updates propagate automatically across mounted queries and fragments. `urql` requires `@urql/exchange-graphcache`; `Villus` and `Vue Query` use document/key caches.
- **Built-in subscriptions:** Both `graphql-transport-ws` and `graphql-sse` ship with zero extra dependencies, reconnection jitter, and direct cache writes.

```proof
id: subscription-runs-over-graphql-sse
claim: Subscriptions run over graphql-sse and write streamed payloads straight into the cache.
check: subscription-runs-over-graphql-sse
expected: One POST carries the document with `accept: text/event-stream`; streamed frames update both the handle and cache, and the transport returns to idle on `complete`.
```

- **Local-first outbox:** `@flamme-graphql/local` persists confirmed cache state to IndexedDB/localStorage and replays queued offline mutations across reloads with Web Locks tab coordination.
- **Persisted queries (◐ across all clients):** Your GraphQL server owns operation registration; Flamme emits `.flamme/persisted.json`, verifies freshness in CI (`FLM1025`), and handles APQ retries ([details](/persisted-queries)).

## Vue, routing, and tooling

| Capability                                                            | Flamme | Vue Apollo | urql + Graphcache | Villus | Vue Query + codegen/tada | Relay | Houdini |
| --------------------------------------------------------------------- | ------ | ---------- | ----------------- | ------ | ------------------------ | ----- | ------- |
| Vue 3.6 + Vapor native                                                | ✓      | ✓          | ✓                 | ✓      | ✓                        | –     | –       |
| Filesystem route loader composition (one request/route)               | ✓      | –          | –                 | –      | –                        | ◐     | ◐       |
| First-party Nuxt 5 module                                             | ✓      | ◐          | ◐                 | –      | ◐                        | –     | ✓       |
| SSR cache transfer & zero-request hydration                           | ◐      | ◐          | ◐                 | ◐      | ◐                        | ◐     | ◐       |
| Vue / Nuxt DevTools inspector (0 B in prod)                           | ✓      | ✓          | ✓                 | –      | ✓                        | ✓     | –       |
| Dedicated GraphQL LSP + agent CLI (`check --json`, `explain`, `refs`) | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | ◐       |

- **One request per route:** Layouts and pages compose into a single pre-mount GraphQL query via `vue-router` data loaders (`usePageQuery(Doc)`), killing component mount waterfalls.
- **SSR status (◐ across all clients):** Route loaders hydrate with zero client requests (`serializeJSON()` / `hydrateJSON()`), while incremental `@defer`/`@stream` SSR HTML streaming is not yet streamed chunk-by-chunk (route loaders settle on the first payload; `useAwaitedQuery` waits for all patches).
- **Bundle size trade-off:** See live, reproducible Vite/Rolldown production gzip sizes in [Client bundle size](/client-benchmarks#client-bundle-size).

## Why Flamme has its own compiler

Flamme keeps per-document type locality (like Relay and codegen) and branded fragment keys (like `gql.tada`), while avoiding two trade-offs:

1. **No type-level GraphQL parsing:** The Rust compiler already emits flat runtime selection trees for masking and caching; re-parsing GraphQL strings inside TypeScript slows editors down and duplicates work.
2. **No type-only masking:** Runtime masking strips unselected fields at read time so casts cannot leak parent data and each fragment subscribes only to its own fields.

## Versions checked

Aligned with [Client benchmark results](/client-benchmarks): Flamme (`d1728b2f`), `@apollo/client` `4.3.9` (`@vue/apollo-composable` `5.0.0-beta.1`), `@urql/core` `6.0.4` + `@urql/exchange-graphcache` `9.0.3` (`@urql/vue` `2.1.1`), `villus` `3.5.2`, `@tanstack/vue-query` `5.108.9`, `@graphql-codegen/cli` `8.0.0` + `client-preset` `7.0.1`, `gql.tada` `1.11.6`, `relay-compiler`/`relay-runtime` `21.0.1`, `houdini` `2.0.13`.
