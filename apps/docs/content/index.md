---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

Flamme compiles your GraphQL documents at build time into typed modules, pairs every route with a data loader, and backs every component with a single normalized cache. This documentation site runs on Flamme itself, and you can run the live checks linked below directly against the running client.

## One request per navigation, no waterfalls

When you navigate to a route, Flamme combines the layout query and the page query into a single GraphQL operation. The deepest matched route fetches both selections before the page mounts, and every child component reads its fragment straight from the cache with zero extra requests.

[Run the navigation check](/routing#proof-one-composed-request-per-navigation) to inspect the exact operation sent during navigation and see a repeat visit resolve from cache.

::: note When queries stay separate
If a layout and a page select the same response key with conflicting arguments, the compiler warns you and runs separate loaders for each document. See [Routing and route loaders](/routing#what-a-navigation-issues) for every fallback case.
:::

## Built-in local-first mode

In local-first mode, the normalized cache persists across reloads and queues offline writes automatically. Pass `local` to `createFlamme({ local })` and await `flamme.ready` before mounting Vue:

- **Instant warm loads:** Returning visitors paint straight from local storage with zero network requests.
- **Offline mutations:** `useMutation` writes your optimistic update into a cache layer immediately, queues the mutation, and replays it once when the network returns. Your mutation code stays the same whether local-first mode is on or off.

Read [Local-first](/local-first) for setup and conflict rules, and [Cache](/cache) for how cache layers work. You can also verify [warm cache rendering](/cache#proof-warm-cache-paints) and [offline replay](/local-first#proof-offline-write-replays-once) live.

## End-to-end TypeScript safety

Flamme checks your data flow from the URL bar down to the leaf component:

- **Typed route params:** URL parameters coerce automatically from your GraphQL variable types. A `$id: Int!` variable turns `/pokemon/1` into the number `1` before the query runs.
- **Per-document types:** Every query, mutation, and fragment compiles into its own TypeScript module with `$result`, `$input`, and `$key` types.
- **Enforced fragment masking:** Child components declare the exact fields they need in a fragment and accept a `$key` prop. Reading a field outside that fragment fails `vue-tsc` at build time and returns `undefined` at runtime.
- **Live cache reads:** Every query and fragment subscribes to the normalized cache, so a mutation updates every affected component without manual refetching or type casts.

Continue to [Getting started](/getting-started) to build your first query, or explore [Types](/types), [Fragments](/fragments), and the [masked-read compile check](/types#proof-vue-tsc-rejects-masked-field).
