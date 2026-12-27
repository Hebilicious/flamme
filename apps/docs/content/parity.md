---
title: "Comparison with other clients"
group: "Start here"
order: 4
slug: "parity"
---

# Comparison with other clients

How Flamme compares with the GraphQL stacks Vue teams evaluate most: **Vue Apollo**, **urql + Graphcache**, **Villus**, **Vue Query + codegen/tada**, plus **Relay** (React) and **Houdini** (Svelte/React).

Legend: **✓** built in · **◐** partial or companion package · **–** not provided. For measured speed and bundle sizes on the same workload, see [Client benchmark results](/client-benchmarks).

## Compiler and types

| Capability                                     | Flamme | Vue Apollo | urql + Graphcache | Villus | Vue Query + codegen/tada | Relay | Houdini |
| ---------------------------------------------- | ------ | ---------- | ----------------- | ------ | ------------------------ | ----- | ------- |
| AOT Rust/native compiler (zero browser parser) | ✓      | ◐          | –                 | –      | ◐                        | ✓     | ✓       |
| Native TypeScript content mappers (no watcher) | ✓      | –          | –                 | –      | –                        | –     | –       |
| Runtime fragment masking                       | ✓      | ◐          | ◐                 | –      | ◐                        | ✓     | ✓       |
| Enforced 1:1 component-fragment ownership      | ✓      | –          | –                 | –      | –                        | –     | –       |
| Unused/unreachable fragment errors             | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | –       |
| Runtime custom scalar marshalling              | ✓      | –          | –                 | –      | –                        | –     | ✓       |
| Fragment arguments & `@as` multi-binding       | ✓      | –          | –                 | –      | –                        | ✓     | ◐       |

Flamme pairs `@flamme-graphql/content-mapper` and `@vue/content-mapper` so TypeScript checks `.gql` files and `<fragment lang="graphql">` Vue SFC blocks directly in memory with no codegen watcher. Masked cache reads strip unselected fields at runtime and enforce branded `$key` props (`fragmentProp()`), while compiler diagnostics (`FLM1002`, `FLM1056`, `FLM1075`, `FLM1076`) run in one Rust engine instead of separate ESLint/GraphQLSP plugins.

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

Entity updates propagate automatically across mounted queries and fragments, both `graphql-transport-ws` and `graphql-sse` ship with zero extra dependencies, and `@flamme-graphql/local` persists confirmed state with Web Locks cross-tab coordination. Persisted queries show ◐ across all clients because your server owns registration ([Persisted queries](/persisted-queries)).

```proof
id: subscription-runs-over-graphql-sse
claim: Subscriptions run over graphql-sse and write streamed payloads straight into the cache.
check: subscription-runs-over-graphql-sse
expected: One POST carries the document with `accept: text/event-stream`; streamed frames update both the handle and cache, and the transport returns to idle on `complete`.
```

## Vue, routing, and tooling

| Capability                                                            | Flamme | Vue Apollo | urql + Graphcache | Villus | Vue Query + codegen/tada | Relay | Houdini |
| --------------------------------------------------------------------- | ------ | ---------- | ----------------- | ------ | ------------------------ | ----- | ------- |
| Vue Vapor native                                                      | ✓      | ✓          | ✓                 | ✓      | ✓                        | –     | –       |
| Filesystem route loader composition (one request/route)               | ✓      | –          | –                 | –      | –                        | ◐     | ◐       |
| First-party Nuxt 5 module                                             | ✓      | ◐          | ◐                 | –      | ◐                        | –     | –       |
| SSR cache transfer & zero-request hydration                           | ✓      | ◐          | ◐                 | ◐      | ◐                        | ◐     | ◐       |
| Vue / Nuxt DevTools inspector (0 B in prod)                           | ✓      | ✓          | ✓                 | –      | ✓                        | ✓     | –       |
| Dedicated GraphQL LSP + agent CLI (`check --json`, `explain`, `refs`) | ✓      | ◐          | ◐                 | –      | ◐                        | ◐     | ◐       |

Layouts and pages compose into a single pre-mount GraphQL query via `vue-router` data loaders (`usePageQuery(Doc)`). SSR hydrates with zero client requests (`serializeJSON()` / `hydrateJSON()`) and streams `@defer` patches chunk-by-chunk via `streamDeferredHtml()` / `streamDeferredChunks()` (with automatic H3/Nitro middleware in `@flamme-graphql/nuxt`); `@stream` list chunks still await completion on SSR ([Server rendering](/ssr#defer-during-ssr)). See [Client bundle size](/client-benchmarks#client-bundle-size) for production gzip sizes.

## Why Flamme has its own compiler

Flamme keeps per-document type locality (like Relay and codegen) and branded fragment keys (like `gql.tada`) without re-parsing GraphQL inside TypeScript's type system (which slows editors and cannot emit runtime selection trees) and without type-only masking (which still lets casts leak parent fields at runtime).

## Versions checked

Aligned with [Client benchmark results](/client-benchmarks): Flamme (`261fa28d`), Vue `3.6.0-rc.20`, TypeScript `7.1.2`, `@apollo/client` `4.3.9` (`@vue/apollo-composable` `5.0.0-beta.1`), `@urql/core` `6.0.4` + `@urql/exchange-graphcache` `9.0.3` (`@urql/vue` `2.1.1`), `villus` `3.5.2`, `@tanstack/vue-query` `5.108.9`, `@graphql-codegen/cli` `8.0.0` + `client-preset` `7.0.1`, `gql.tada` `1.11.6`, `relay-compiler`/`relay-runtime` `21.0.1`, `houdini` `2.0.13`.
