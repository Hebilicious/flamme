---
title: "DevTools"
group: "Guides"
order: 8
slug: "devtools"
---

# DevTools

`@flamme-graphql/vue` registers a custom **Flamme GraphQL** inspector and **Flamme Operations** timeline in Vue DevTools during development, with zero bytes included in production builds.

## What the inspector shows

When your app mounts in development (`import.meta.env.DEV === true`), open Vue DevTools and select **Flamme GraphQL** under custom inspectors.

| Section                            | What it inspects                                                                                                                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cache Records**                  | Every normalized entity grouped by GraphQL type (`Species:1`, `Move:45`, `_ROOT_`, `List:Favorites`), showing scalar/inlined fields, record links, staleness, and which layers touch each record.                                                                             |
| **Cache Layers**                   | The full layer stack from bottom to top: `Base (#0)`, in-flight `Optimistic` mutation layers, and `Local` outbox layers stamped with their queued mutation ID and operation name, plus per-layer field overrides, deleted records, and list operations.                       |
| **Active Queries & Subscriptions** | Mounted `useQuery` stores (`fetching`, `partial`, `stale`, `hasNext`, `source`, variables, error count), field-level `useFragment` cache subscriptions (refcount and tracked `RecordId.field` dependencies), and live `useSubscription` connections (`connected` / `closed`). |
| **Recent Operations**              | Bounded ring buffer (50 most recent) of queries, mutations, and subscriptions with status, cache policy, source (`cache`, `network`, `partial`), duration in milliseconds, variables, and GraphQL/transport errors.                                                           |
| **Local-First Outbox**             | Shown whenever `@flamme-graphql/local` is enabled on `createFlamme({ local })`: sync status (`online`, `pending`, `syncing`, `lastSyncedAt`, `awaitingCredentials`, `coordinated`, `durable`, `user`) and each queued or parked mutation entry.                               |

In multi-client apps (`createFlamme({ clients })`), each client gets its own top-level node (`Client: pokedex`, `Client: billing`) containing those five sections.

The **Flamme Operations** timeline layer records completed operations, errors, and `@flamme-graphql/local` outbox events (`queued`, `confirmed`, `parked`, `synced`) as they happen.

## Configuration and production tree-shaking

DevTools registration is on by default in development and needs no extra package install: `@flamme-graphql/vue` talks directly to the standard Vue DevTools hook (`__VUE_DEVTOOLS_GLOBAL_HOOK__` and `__VUE_DEVTOOLS_HOOK_REPLAY__`), so it works with Vue DevTools v6, Vue DevTools v7/v8 (`vite-plugin-vue-devtools`), and Nuxt DevTools.

To opt out during development, pass `devtools: false`:

```ts:src/main.ts
import { createFlamme } from '@flamme-graphql/vue';

const flamme = createFlamme({
  fetch: transport,
  devtools: false,
});
```

In production builds (`vite build` / `nuxt build`), `import.meta.env.DEV` is statically folded to `false` and `@flamme-graphql/vue` sets `"sideEffects": false`. Bundlers eliminate the entire DevTools module, tracker plugin, and live subscription registry, so **0 bytes** of DevTools code ship in production bundles.

## Nuxt DevTools integration

`@flamme-graphql/nuxt` wires DevTools automatically in development:

- On the server (`import.meta.server`), DevTools is always disabled so SSR renders never touch browser globals or retain tracking buffers.
- In the browser during `nuxi dev`, `@flamme-graphql/nuxt` forwards `devtools: true` to `createFlamme()`, registering the live **Flamme GraphQL** inspector and **Flamme Operations** timeline inside Nuxt DevTools' embedded Vue DevTools panel.
- Disabling Nuxt DevTools (`devtools: { enabled: false }` in `nuxt.config.ts`) or setting `flamme: { devtools: false }` turns Flamme DevTools off cleanly:

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  flamme: {
    endpoint: '/graphql',
    devtools: false,
  },
});
```

Production Nuxt builds (`nuxi build`) tree-shake the DevTools code completely.

## Programmatic snapshot extraction

For custom debugging overlays, bug-report dumps, or automated tests, import `extractDevtoolsSnapshot` from `@flamme-graphql/vue` (or `@flamme-graphql/vue/devtools`):

```ts
import { extractDevtoolsSnapshot } from "@flamme-graphql/vue/devtools";

const snapshot = extractDevtoolsSnapshot([
  { name: "default", client: flamme.client, local: flamme.local },
]);

console.log(snapshot.clients[0]?.recordsByType);
console.log(snapshot.clients[0]?.layers);
```

## Related pages

- [Cache](/cache) for normalized record keys, optimistic layers, and invalidation rules.
- [Local-first](/local-first) for durable snapshots and the offline mutation outbox.
- [Nuxt](/nuxt) for `@flamme-graphql/nuxt` setup and module options.
