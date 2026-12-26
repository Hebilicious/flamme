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

| Section                            | Contents                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Cache Records**                  | Normalized entities grouped by GraphQL type, links, and staleness                                                              |
| **Cache Layers**                   | Stack from `Base (#0)` through `Optimistic` and `Local` outbox layers                                                          |
| **Active Queries & Subscriptions** | Mounted `useQuery` stores, `useFragment` / `useFragments` field deps, and live subscriptions                                   |
| **Recent Operations**              | Last 50 operations with causal reason, changed variable names, `after` link, outcome, policy, duration (ms), variables, errors |
| **Local-First Outbox**             | Sync status (`online`, `pending`, `durable`, `user`) and queued entries                                                        |

In multi-client apps, each client gets its own root node (`Client: shop`, `Client: cms`). The **Flamme Operations** timeline records completed operations, causal reasons, deduped joins, errors, and outbox events live.

## Causal request tracking

During development and tests, Flamme tags each request with a per-client correlation ID, its trigger reason, any parent `after` link, and its final outcome (`cache-hit`, `deduped`, `network`, `aborted`, or `failed`):

| Trigger          | Source                                                                              |
| ---------------- | ----------------------------------------------------------------------------------- |
| `mount`          | Initial `useQuery` setup fetch                                                      |
| `variables`      | Reactive variable change (records sorted variable names only)                       |
| `enabled`        | `useQuery` transitioning from disabled to enabled                                   |
| `refetch`        | `useQuery().refetch()`, `useFragment().refetch()`, or stale resend                  |
| `poll`           | `pollInterval` timer tick                                                           |
| `focus`          | Window focus or tab visibility return (`refetchOnFocus`)                            |
| `reconnect`      | Browser `online` event (`refetchOnReconnect`)                                       |
| `page`           | Cursor or offset pagination fetch                                                   |
| `missing-fields` | Tick-coalesced `fetchMissingFields` recovery batch (`useFragment` / `useFragments`) |
| `client-defer`   | Client-mode `@defer` companion fetch (linked via `after`)                           |
| `route-load`     | `@flamme-graphql/router` `queryLoader` navigation read                              |
| `route-prefetch` | `prefetchRoute`, `prefetch`, or `prefetchFragment` warm                             |
| `offline-replay` | `@flamme-graphql/local` outbox mutation replay                                      |

When multiple triggers join an in-flight request or coalesce into one batch, the leader keeps every attached cause in `causes`, and each deduped joiner points at the leader via `after`. Variable values never enter causal metadata, so secrets cannot leak into logs or the **Causality** inspector section. In production builds (`vite build` / `nuxt build`), all causal tagging and reason strings tree-shake to 0 bytes.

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
