---
title: "Overview"
group: "Start here"
order: 1
slug: "index"
---

Flamme connects Vue, GraphQL, and TypeScript directly through native content mappers and Vite virtual modules. You get strict end-to-end types with no codegen watcher before `vite dev`, no required generated barrels, and no browser GraphQL parser.

Each component declares the fields it renders in a `<fragment lang="graphql">` SFC block or a sibling `.gql` file. Each route merges its layout and page queries into a single HTTP request before mount, and one normalized cache keeps every view in sync online and offline. This documentation site runs on Flamme and Vue Vapor itself, and every live proof executes against the real client.

## Native GraphQL types with zero codegen

Register `@vue/content-mapper` and `@flamme-graphql/content-mapper` in `tsconfig.json`. TypeScript (`tsc --runExternalCode`) checks `.vue` files, inline `<fragment lang="graphql">` blocks, and `.gql` imports straight from memory through the Rust compiler, while Vite serves compiled runtime artifacts and `virtual:flamme/*` modules in memory (`virtual: true` by default; opt into materialized `.flamme/` and `$flamme/*` barrels only when needed, such as multi-client setups).

- **1:1 fragment ownership:** Each standalone fragment belongs to one component or composable (`FLM1075`, `FLM1076`). Put fragments inside `<fragment lang="graphql">` in the `.vue` file, beside it in a component folder (`Sprite/Sprite.vue` + `SpriteInfo.gql`), or as a matching sibling or `<Owner>_*.gql` file next to a `.vue` component or `.ts` composable.
- **Pure Vue Vapor composables:** `fragmentProp`, `useFragment`, `useFragments`, `useQuery`, and `usePageQuery` work natively with `createVaporApp` and `vue-router/experimental/vapor`.

## One request per navigation

During route navigation, Flamme composes the layout query (`+layout.gql`) and page query (`+page.gql`) into one GraphQL operation and fetches both before the page mounts. Child components read their fragments from the cache with zero extra requests.

[Run the navigation check](/routing#proof-composition-one-request) to inspect the wire operation and watch repeat visits resolve straight from cache.

::: note When queries stay separate
If a layout and page select the same response key with conflicting arguments, the compiler warns and runs separate loaders. See [Routing and route loaders](/routing#what-a-navigation-issues).
:::

## Local-first persistence and offline queue

Pass `local` to `createFlamme({ local })` and await `flamme.ready` before mounting Vue. Confirmed cache state persists across reloads so returning visitors paint immediately with zero network traffic, while `useMutation` writes optimistic layers locally and replays queued writes in order once reconnected.

Read [Local-first](/local-first) and [Cache](/cache), or verify [warm cache rendering](/cache#proof-warm-cache-paints) and [offline replay](/local-first#proof-offline-write-replays-once) live.

## End-to-end type safety

Route parameters coerce automatically from GraphQL variable types (`$id: Int!` turns `/pokemon/1` into `1`). Every document exports typed `$result`, `$input`, `$unmasked`, `$data`, and `$key` types directly, and fragment masking turns any read of an unselected field into a compile error.

Continue to [Getting started](/getting-started), or explore [Types](/types), [Fragments](/fragments), and the [masked-read compile check](/types#proof-masked-read-is-compile-error).
