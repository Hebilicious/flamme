---
title: "DevTools"
group: "Guides"
order: 8
slug: "devtools"
---

# DevTools

`@flamme-graphql/vue` registers a **Flamme GraphQL** inspector and **Flamme Operations** timeline in Vue DevTools during development, with **0 bytes** included in production builds.

## What the inspector shows

Open Vue DevTools (v6, v7/v8, or Nuxt DevTools) in development and select **Flamme GraphQL**:

| Section                            | Contents                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------- |
| **Cache Records**                  | Normalized entities grouped by GraphQL type, links, and staleness           |
| **Cache Layers**                   | Stack from `Base (#0)` through `Optimistic` and `Local` outbox layers       |
| **Active Queries & Subscriptions** | Mounted `useQuery` stores, `useFragment` field deps, and live subscriptions |
| **Recent Operations**              | Last 50 operations with policy, source, duration (ms), variables, errors    |
| **Local-First Outbox**             | Sync status (`online`, `pending`, `durable`, `user`) and queued entries     |

In multi-client apps, each client gets its own root node (`Client: shop`, `Client: cms`). The **Flamme Operations** timeline records completed operations, errors, and outbox events live.

## Configuration and tree-shaking

DevTools hooks install automatically in development (`import.meta.env.DEV`). Opt out with `devtools: false` on `createFlamme()` (or `flamme: { devtools: false }` in `nuxt.config.ts`). During SSR, DevTools never activates; in production (`vite build` / `nuxt build`), `import.meta.env.DEV` folds to `false` and tree-shakes the module to 0 bytes.

```ts:src/main.ts
import { createFlamme } from '@flamme-graphql/vue';

const flamme = createFlamme({
  fetch: transport,
  devtools: false,
});
```

## Programmatic snapshot extraction

For custom debug overlays or tests, call `extractDevtoolsSnapshot`:

```ts
import { extractDevtoolsSnapshot } from "@flamme-graphql/vue/devtools";

const snapshot = extractDevtoolsSnapshot([
  { name: "default", client: flamme.client, local: flamme.local },
]);

console.log(snapshot.clients[0]?.recordsByType);
console.log(snapshot.clients[0]?.layers);
```

## Related pages

- [Cache](/cache) for normalized record keys and optimistic layers.
- [Testing](/testing) for server-free mock clients and strict fragment seeding.
- [Local-first](/local-first) for durable snapshots and the offline outbox.
- [Nuxt](/nuxt) for Nuxt DevTools configuration.
