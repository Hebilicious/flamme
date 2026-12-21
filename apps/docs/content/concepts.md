---
title: "Core concepts"
group: "Core concepts"
order: 1
slug: "concepts"
---

# Core concepts

Flamme's model builds on nine core ideas. Once you know how these fit together, every API in the framework is predictable.

| Concept                                                                       | What it does                                                                               |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [Document](#document)                                                         | A single GraphQL query, mutation, subscription, or fragment that compiles to one artifact. |
| [Artifact and compiled selection](#artifact-and-compiled-selection)           | The generated TypeScript module your app imports and the cache walks at runtime.           |
| [Masked reads](#masked-reads)                                                 | Ensures parents pass fragment references down without reading a child's fields.            |
| [Page query](#page-query)                                                     | The query owned by a route page (`+page.gql` or `+page.ts`).                               |
| [Route loader](#route-loader)                                                 | Fetches and caches a route's data before the page mounts.                                  |
| [Components and route-level documents](#components-and-route-level-documents) | Decides when a component should use a fragment, a layout query, or its own `useQuery`.     |
| [Normalized cache](#normalized-cache)                                         | Stores one record per entity so every mounted component stays in sync automatically.       |
| [Key fields](#key-fields)                                                     | Tells the cache how to identify and link records.                                          |
| [Local-first](#local-first)                                                   | Persists confirmed state and queues offline mutations with optimistic UI.                  |

## Document

A **document** is a single named GraphQL definition: one `query`, `mutation`, `subscription`, or `fragment`. The compiler turns each document into one artifact module using its GraphQL name as the filename, barrel export, and CLI identifier.

Putting two definitions in one file fails with `FLM1064`. When an operation spreads fragments, those fragments live in their own component files and the compiler merges them into the operation automatically.

Two built-in checks keep your document graph clean:

- **No dead fragments (`FLM1002`):** Every fragment must be reachable from at least one operation. If you delete the last spread of a fragment, the compiler tells you to wire it up or remove it.
- **No unused variables (`FLM1007`):** Declaring a GraphQL variable you never use fails validation (except variables consumed only by conditional directives like `@when`).

### Where to place each document

| Document type            | Where it lives                                                                                                                                                            | Notes                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Page query               | `+page.gql` (or `+page.graphql`) next to `+page.vue`                                                                                                                      | Discovered automatically by the route generator; imported directly into `+page.vue` and passed to `usePageQuery(Doc)`. |
| Layout query             | `+layout.gql` next to `+layout.vue`                                                                                                                                       | Composes with nested pages into one request during navigation.                                                         |
| Component fragment       | Co-located `.gql` file in the component subfolder (`components/Sprite/SpriteInfo.gql` beside `Sprite.vue`), or a matching flat sibling (`Sprite.gql` beside `Sprite.vue`) | 1:1 ownership enforced by `FLM1075` (every fragment needs an owning `.vue`) and `FLM1076` (only the owner imports it). |
| Standalone query         | `.gql` / `.graphql` file (e.g., `components/LinkedFrom/LinkedFrom.gql` or `src/documents/Search.gql`)                                                                     | Use for non-route UI like modals, search boxes, or on-mount backlinks (`useQuery(Doc, variables)`).                    |
| Mutation or subscription | `.gql` / `.graphql` file                                                                                                                                                  | Imported directly via TypeScript 7.1 content mappers and Vite's in-memory `.gql` loader.                               |

Every `.gql` and `.graphql` file is typed directly by `@flamme-graphql/content-mapper` inside TypeScript 7.1 (`tsc --runExternalCode`) and compiled in memory by `@flamme-graphql/vite` (`virtual: true` by default). You do not need inline `graphql()` tags or a manual codegen step before `vite dev`.

## Artifact and compiled selection

For every `.gql` document, the compiler validates the selection against your schema and emits one typed artifact module (served in memory by `@flamme-graphql/vite` and mapped directly in TypeScript 7.1 by `@flamme-graphql/content-mapper`, or materialized under `.flamme/artifacts/` when you run `flamme generate`).

Every generated TypeScript file begins with `/** This file is automatically generated by Flamme. Do not edit. */`. Treat `.flamme/` as build output: read it whenever you want to inspect what Flamme generated, never edit it by hand, and keep it gitignored.

Take a page query that spreads `...UserAvatar`:

```gql:src/pages/user/[id]/+page.gql
query UserPage($id: ID!) {
  user(id: $id) {
    id
    ...UserAvatar
  }
}
```

The compiler generates `.flamme/artifacts/UserPage.ts` with the printed wire query (`raw`), its SHA-256 `hash`, and a compiled `selection` tree:

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
const artifact = {
  name: 'UserPage',
  kind: 'query',
  raw: `query UserPage($id: ID!) {
    user(id: $id) {
        __typename
        id
        ...UserAvatar
    }
}

fragment UserAvatar on User {
    __typename
    avatarUrl
    initials
}
`,
  // ...
};
```

Notice that Flamme injects `__typename`, sorts fields alphabetically, and appends every transitively spread fragment definition once at build time. The `hash` is the SHA-256 of those exact `raw` bytes, so the browser never parses, prints, or hashes GraphQL.

Alongside `raw`, the artifact carries `selection`, the normalized tree the cache walks on every read and write:

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
// ...inside the artifact literal:
selection: {
  fields: {
    user: {
      type: 'User',
      keyRaw: 'user(id: $id)',
      nullable: true,
      selection: {
        fields: {
          __typename: { type: 'String', keyRaw: '__typename' },
          id: { type: 'ID', keyRaw: 'id', visible: true },
          avatarUrl: { type: 'String', keyRaw: 'avatarUrl', visible: false },
          initials: { type: 'String', keyRaw: 'initials', visible: false },
        },
        fragments: {
          UserAvatar: { arguments: {} },
        },
      },
    },
  },
}
```

Fields selected directly by `UserPage` (like `id`) have `visible: true`. Fields coming from `...UserAvatar` (`avatarUrl`, `initials`) stay in the selection so the cache stores them, but are marked `visible: false` so `UserPage` cannot read them.

## Masked reads

When `UserPage` reads from the cache, Flamme projects only fields where `visible: true`, plus a ` $fragments` reference object for each spread fragment.

That means `data.user.avatarUrl` is a `tsc --runExternalCode` error at build time and `undefined` at runtime inside `UserPage`, even though the `User:1` record in the cache holds both `avatarUrl` and `initials`. Masking is a read-time projection, not a storage filter: when `UserPage` passes `data.user` to `<UserAvatar>`, the child calls `useFragment` and reads its own fields straight from `User:1`. See [Fragments](/fragments) for `fragmentProp()`, component subfolders, and opting out with `@mask_disable`.

## Page query

A **page query** is the GraphQL query associated with a route directory. Put `+page.gql` next to `+page.vue` and Flamme wires it into a route loader automatically:

```graphql:src/pages/species/[id]/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    ...SpriteInfo
  }
}
```

Import it directly in `+page.vue` and pass it to `usePageQuery(Species)`:

```vue:src/pages/species/[id]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Species from './+page.gql';

const { data, errors, fetching, refetch } = usePageQuery(Species);
</script>
```

`usePageQuery(Species)` walks `route.matched` from the deepest route outward, picks the first record marked `meta.flamme === 'page'` (intentionally skipping layout records), verifies at runtime that the active loader matches `Species` (`FLM4010`), and returns reactive refs for `data`, `errors`, `fetching`, `partial`, `stale`, `source`, `variables`, pagination helpers (`pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage`, `loadPreviousPage`), `refetch`, and `loaderError`.

- Calling `usePageQuery(Doc)` on a page without a matching loader throws `FLM4010`. Pages without queries simply skip the call.
- Each page supports one primary query in `+page.gql` (or `+page.ts` for programmatic query builders). Declaring both fails with `FLM1030`, and multiple queries on one surface emit `FLM3023`.

## Route loader

A **route loader** is a `vue-router` data loader generated via `createPageLoader` (or created manually with `queryLoader`). During navigation it handles four steps automatically:

1. **Coerces route params into variables:** `$id: Int!` turns URL param `"152"` into `152`.
2. **Subscribes to the cache:** Keeps the route's reactive data live after navigation finishes.
3. **Fetches before render:** Runs `client.query({ variables, policy, signal })` so the page mounts with cached data instead of flashing a loading spinner. Network or GraphQL failures wrap in `QueryLoaderError`, which `createFlammeRouter` treats as an expected error so your page renders its own error state.
4. **Aborts stale navigations:** Passes the router's `AbortSignal` to the transport so a newer navigation cancels an in-flight one cleanly.

Flamme generates these loader bindings in `.flamme/routes.ts`:

```ts:.flamme/routes.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export const records: readonly FlammeRoute[] = [
  {
    name: '[[id]]',
    path: '/:id?',
    parent: '+layout',
    meta: { flamme: 'page' },
    component: Page2,
    params: ['id'],
    loaders: [
      {
        load: (client) =>
          createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]),
      },
    ],
  },
];
```

::: diagram The route-loading sequence
route-loading
:::

`createFlammeRouter()` binds each factory to your client and installs `meta.loaders` / `meta.pageLoaders`, while `usePageQuery(Doc)` infers its exact masked result type directly from the imported `.gql` module through `@flamme-graphql/content-mapper`.

::: tip The cache is the source of truth, not the loader
A route loader works like a `prefetch`: it populates the normalized cache and reads from it via a cache subscription. That is why mounting the page costs zero extra requests, back/forward navigation is instant, and mutations update the page automatically.
:::

See [Routing and route loaders](/routing) for route conventions and [Router integration](/router) for building manual loaders with `useRouteQuery`.

## Components and route-level documents

Choose the right GraphQL primitive based on who owns the data:

- **UI components use fragments (`useFragment`).** Place each component and its `.gql` fragment in a component subfolder (`src/components/Sprite/Sprite.vue` + `SpriteInfo.gql`), declare the prop with `fragmentProp(SpriteInfo)`, and spread `...SpriteInfo` into the page or layout query. The compiler enforces 1:1 fragment ownership (`FLM1075`/`FLM1076`), and all component data arrives in the route's single request with zero child waterfalls.
- **Persistent chrome uses layouts (`+layout.vue` + `+layout.gql`).** A layout wraps child pages through `<RouterView>` and stays mounted across sibling navigations. Give it a `+layout.gql` so its query composes with the page query during navigation. Because `usePageQuery(Doc)` targets page records, read layout queries with `useQuery(Chrome)` and pass fragments down to layout children. Pathless folders like `(auth)/+layout.vue` share layouts without adding URL segments.
- **Independent UI regions use `useQuery`.** Use a standalone query file for data that does not belong to the route (for example, a live search dropdown, tooltip, or modal):

```ts:src/components/LinkedFrom.vue (excerpt)
import { useQuery } from '@flamme-graphql/vue';
import LinkedFrom from './LinkedFrom.gql';

const props = defineProps<{ readonly slug: string }>();

const { data, errors } = useQuery(LinkedFrom, () => ({ slug: props.slug }));
```

If you manage `vue-router` manually instead of using filesystem routing, `useRouteQuery` connects your manual `queryLoader` instances to your components.

## Normalized cache

Flamme does not store whole JSON responses per query. Instead, it normalizes every entity into a flat record store keyed by `Type:key` (such as `Species:1`, with `_ROOT_` for root query fields).

This gives you three guarantees by default:

- **Single source of truth:** Updating `Species:1` in a mutation immediately updates every list, card, and detail view displaying that record.
- **Fine-grained reactivity:** Each query and fragment subscribes only to the `(record, field)` pairs it read. Updates coalesce per microtask so unrelated components never re-render.
- **Automatic deduplication:** Each `(artifact, variables)` pair shares one refcounted document store and one in-flight request slot (`hash::variables`). Two mounted components, a racing `prefetch`, or a loader and a component asking for the same query always collapse into one network request.

## Key fields

The compiler resolves cache keys for every object type from `@key` schema directives, `types` in `flamme.config.ts`, or `defaultKeys` (default `['id']`), and emits them into `.flamme/runtime/index.ts` as `cacheKeys` and `defaultKeys`.

Pass both to `createFlamme({ keys: cacheKeys, defaultKeys })`. Types without key fields are stored inline as **embedded values** inside their parent record and cannot produce a ` $fragments` reference (`FLM1023`). See [Cache](/cache) for full details on keys, layers, policies, and result flags.

## Local-first

Local-first mode makes the normalized cache durable across reloads and lets mutations succeed offline. Enable it by passing `local: true` (or an options object) to `createFlamme({ local })`. Your queries, fragments, routes, and `useMutation` calls stay identical.

Local-first mode separates state into two clean halves: **the serialized cache holds confirmed server state; the queue holds pending local intent.**

- **Confirmed state:** `local.persist()` saves `client.serialize()` (the base cache layer only) alongside the mutation queue as a `LocalSnapshot`. Unconfirmed writes never pollute the base snapshot.
- **Local intent:** Each `useMutation` call applies its `optimistic` payload to an optimistic `CacheLayer` immediately so the UI updates right away, and appends a `StoredMutation` entry to the durable queue.
- **Ordered replay:** The queue replays strictly in FIFO order, one entry at a time. On page reload, `restore()` hydrates the base cache and re-derives every queued mutation's optimistic layer from the queue, so nothing is ever lost or double-applied.

Each `useMutation` handle exposes an `outcome` ref (`MutationOutcome`) reporting how the call settled:

| `outcome`     | Meaning                                                                               |
| ------------- | ------------------------------------------------------------------------------------- |
| `'confirmed'` | Server accepted the mutation; confirmed data is in the base cache.                    |
| `'queued'`    | Change is visible locally and waiting to sync.                                        |
| `'parked'`    | Server rejected the mutation; stays paused until you call `retry()` or `discard(id)`. |

To render sync indicators or retry buttons, call `useSyncStatus()` from `@flamme-graphql/vue`. It exposes reactive `LocalStatus` refs plus `flush()`, `retry()`, `resume()`, and `discard(id)`:

| Ref                   | Meaning                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `online`              | Whether the client is online and able to sync.                                                                                                                         |
| `pending`             | Number of unconfirmed mutations currently in the queue.                                                                                                                |
| `syncing`             | `true` while a replay pass is in flight.                                                                                                                               |
| `lastSyncedAt`        | Timestamp of the last confirmed sync.                                                                                                                                  |
| `error`               | Error that paused queue delivery, if any.                                                                                                                              |
| `awaitingCredentials` | `true` when a `401`/`UNAUTHENTICATED` response pauses the queue until you refresh auth and call `resume()`. (`403`/`FORBIDDEN` parks the individual mutation instead.) |
| `durable`             | `false` if the storage adapter failed to write (the queue still replays in memory, without crash recovery).                                                            |

::: note Queue `pending` vs mutation `pending`
`useSyncStatus().pending` counts all unconfirmed writes in the queue. To disable a single submit button while its own call runs, use `pending` from `useMutation()` instead.
:::

Conflict resolution is last-write-wins per field: optimistic layers sit above the base layer while queued, server responses commit into the base layer, and queued mutations replay in order. See [Local-first](/local-first) for adapters and conflict scenarios.

## Conditional fields (`@include` and `@skip`)

When a field is gated by `@include` or `@skip`, Flamme marks the generated TypeScript property optional (`?`):

```gql:src/pages/species/[id]/+page.gql
query Species($id: Int!, $withTag: Boolean!) {
  species(id: $id) {
    id
    name
    tag @include(if: $withTag)
  }
}
```

When `$withTag` is `false`, `tag` is omitted from the result object (absent, not `null`). See [Types](/types) for how directive modifiers map to TypeScript and [Directives](/directives) for the live `@include` check.

## Next steps

- [Fragments](/fragments) for masking, `$key` props, fragment arguments, and fragment pagination.
- [Types](/types) for every generated TypeScript type and import path.
- [Cache](/cache) for record keys, optimistic layers, lists, and cache policies.
- [Local-first](/local-first) for durable offline storage and replay controls.
