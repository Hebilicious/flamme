---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

Flamme connects `.vue` (Vue 3.6 Vapor), `.gql`, and TypeScript 7.1 through native content mappers: no codegen step before `vite dev`, no `$flamme` barrel imports, and no `vue-tsc`. Each component owns a `.gql` fragment in its folder, each route composes its layout and page queries into one request, and a single normalized cache keeps every component in sync online and offline. This documentation site runs on Flamme and pure Vue Vapor itself, and every live proof linked below executes directly against the running client.

## Native `.vue` + `.gql` + TypeScript 7.1 content mappers

Register `@vue/content-mapper` and `@flamme-graphql/content-mapper` in `tsconfig.json`, and TypeScript 7.1 (`tsc --runExternalCode`) types your Vue Vapor components and `.gql` files directly in memory from the Rust compiler:

- **Direct `.gql` imports:** Import queries, mutations, subscriptions, and fragments straight from their `.gql` files (`import SpriteInfo from './SpriteInfo.gql'`). Vite serves compiled artifacts in memory (`virtual: true` by default).
- **Enforced 1:1 fragment ownership:** A fragment belongs to one component (`FLM1075` / `FLM1076`), never a shared bag of GraphQL text. Co-locate each component and its fragment in a component subfolder (`src/components/Sprite/Sprite.vue` + `SpriteInfo.gql`), or as flat matching siblings (`Sprite.vue` + `Sprite.gql`).
- **Built for Vue 3.6 Vapor:** Composables use pure Composition API (`fragmentProp`, `useFragment`, `useQuery`, `usePageQuery`), running with `createVaporApp` and `vue-router/experimental/vapor` without `vaporInteropPlugin`.

## One request per navigation, no waterfalls

When you navigate to a route, Flamme merges the layout query (`+layout.gql`) and the page query (`+page.gql`) into a single GraphQL operation. The deepest matched route fetches both selections before the page mounts, and every child component reads its fragment straight from the cache with zero extra requests.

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
- **Per-document types:** Every `.gql` file exports its typed artifact handle alongside `$result`, `$input`, `$unmasked`, `$data`, and `$key` types directly via `@flamme-graphql/content-mapper`.
- **Enforced fragment masking:** Child components declare the exact fields they need in their `.gql` fragment and accept `fragmentProp(SpriteInfo)`. Reading a field outside that fragment fails `tsc --runExternalCode` at build time and returns `undefined` at runtime.
- **Live cache reads:** Every query and fragment subscribes to the normalized cache, so a mutation updates every affected component without manual refetching or type casts.

Continue to [Getting started](/getting-started) to set up your first app, or explore [Types](/types), [Fragments](/fragments), and the [masked-read compile check](/types#proof-vue-tsc-rejects-masked-field).
