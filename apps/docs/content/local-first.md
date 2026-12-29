---
title: "Local-first"
group: "Core concepts"
order: 5
slug: "local-first"
---

# Local-first

Local-first mode renders from on-device storage on reload, applies mutations immediately while offline, and replays them in order when connectivity returns. Enable it with one option on `createFlamme`: your queries, fragments, mutations, and routes stay identical.

Flamme separates confirmed server state from local intent: the persisted cache snapshot stores only the base cache layer (`client.serialize()`), while the durable mutation queue stores unconfirmed writes and re-derives their optimistic layers on restore. Reloading never double-applies or resurrects discarded edits.

::: note Delivery semantics: at-least-once by default, exactly-once with server receipts
Every queued write sends a stable `extensions.idempotencyKey` and recovers in-flight writes after crashes with `extensions.replayOnly: true`. For **exactly-once** execution, pair `createLocalFirst()` with a receipt-backed server (`@flamme-graphql/local/server`, `@flamme-graphql/local/envelop`, or [the server contract](/offline#the-server-contract)).
:::

Local-first mode is off by default (`flamme.local === null`, and `useSyncStatus()` throws).

## Quick setup

Pass `local: createLocalFirst()` (from `@flamme-graphql/local`) to `createFlamme` and await `flamme.ready` before mounting Vue so route loaders and `usePageQuery(Doc)` read restored data on first paint:

```ts:src/main.ts
import { createLocalFirst } from '@flamme-graphql/local';
import { createFlamme } from '@flamme-graphql/vue';
import { createVaporApp } from 'vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

const flamme = createFlamme({
  fetch,
  keys: cacheKeys,
  defaultKeys,
  local: createLocalFirst(),
});
await flamme.ready;

const app = createVaporApp(App);
app.use(flamme.plugin);
app.use(router);
app.mount('#app');
```

Defaults for `createLocalFirst()`: `browserAdapter()` (IndexedDB -> `localStorage` -> memory), key `'flamme.local.v1'`, and `navigator.onLine`. Customize storage via `local: createLocalFirst({ adapter: indexedDBAdapter(), key: 'pokedex.local.v1' })` (available adapters: `browserAdapter`, `indexedDBAdapter`, `localStorageAdapter`, `memoryAdapter`). Apps that omit `local` never import `@flamme-graphql/local` and bundle 0 bytes of local-first or IndexedDB code.

### Nuxt setup (`flamme.local`)

In Nuxt 5, enable browser-only persistence directly through `nuxt.config.ts` without a custom plugin:

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  flamme: {
    endpoint: '/graphql',
    local: true,
  },
});
```

`@flamme-graphql/nuxt` forwards `flamme.local` (or a serializable options object with `key`, `maxAge`, `queryMaxAge`, `maxBytes`, `retry`, `maxAttempts`, `user`) only in browser runtime, keeps SSR clients strictly request-scoped, hydrates fresher SSR payload data first, merges missing cached entries on restore, and auto-imports `useSyncStatus()`. See [Nuxt](/nuxt).

### Manual setup (without `createFlamme`)

```ts:src/main.ts
import { browserAdapter, createLocalFirst } from '@flamme-graphql/local';
import { localFirstPlugin } from '@flamme-graphql/local/vue';
import { createClient } from '@flamme-graphql/runtime';
import { FlammePlugin } from '@flamme-graphql/vue';
import { createVaporApp } from 'vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

const local = createLocalFirst({ adapter: browserAdapter() });
const client = createClient({ fetch, keys: cacheKeys, defaultKeys, plugins: [local.plugin] });
local.connect(client);
await local.restore();

const app = createVaporApp(App);
app.use(FlammePlugin, { client });
app.use(localFirstPlugin(local));
app.use(router);
app.mount('#app');
```

::: note `restore()` vs `hydrate()`
`hydrate()` loads an SSR snapshot from the server. `local.restore()` loads this device's persisted snapshot and rebuilds queued optimistic layers.
:::

## Warm reloads and offline writes

Once `flamme.ready` resolves, cached routes paint with zero network requests. Offline `mutate()` calls apply optimistic payloads immediately, persist to the queue, and settle with `outcome.status === 'queued'`. On reconnect, the queue drains strictly in FIFO order, writing confirmed server responses into the base layer.

```proof
id: offline-write-replays-once
claim: Offline mutations survive reloads and replay once when connectivity returns.
check: offline-write-replays-once
expected: A write made offline stays queued with its optimistic state across a reload, then reaches the server once when the queue drains.
```

## Running local mutations

Use `useMutation()` identically to online mode and inspect `outcome`, or call `mutateOutcome()` to receive each call's own `MutationOutcome` directly when concurrent writes may overlap, and `discard(id)` to drop a superseded queued or parked entry. Pass `{ local: false }` (`useMutation(Doc, { local: false })`) for device-local mutations that execute immediately against a local transport without entering the offline network queue.

```vue:src/components/FavoriteButton.vue
<script setup vapor lang="ts">
import { useMutation } from '@flamme-graphql/vue';
import { ref } from 'vue';
import ToggleFavorite from '../documents/ToggleFavorite.gql';

const { mutateOutcome, discard, pending } = useMutation(ToggleFavorite);
const mutationError = ref<string | null>(null);

async function toggleFavorite(id: number, currentFavorite: boolean): Promise<void> {
  mutationError.value = null;
  const result = await mutateOutcome({
    variables: { id },
    optimistic: {
      toggleFavorite: {
        species: { id, favorite: !currentFavorite },
      },
    },
  });

  if (result.status === 'parked') {
    mutationError.value = result.error.message;
  }
}
</script>
```

```proof
id: optimistic-write-visible-first
claim: Optimistic mutations appear in the cache before the server responds.
check: optimistic-write-visible-first
expected: Readers see the optimistic payload while the network request is still pending, and the server's response replaces it once confirmed.
```

| `outcome.status` | Meaning                                                  |
| ---------------- | -------------------------------------------------------- |
| `'confirmed'`    | Server confirmed; data written to base cache             |
| `'queued'`       | Saved locally and visible in UI, waiting to sync         |
| `'parked'`       | Server rejected; paused until `retry()` or `discard(id)` |

With local-first enabled, `throwOnError` defaults to `false` so parked writes remain queue state rather than unhandled rejections. Keep per-button `pending` from `useMutation()` separate from queue-wide `pending` in `useSyncStatus()`.

## Monitoring sync status

Call `useSyncStatus()` for reactive queue refs (`online`, `pending`, `syncing`, `lastSyncedAt`, `error`, `awaitingCredentials`, `durable`, `user`, `queue`, `status`) and controls (`flush`, `retry`, `resume`, `discard`, `setUser`):

```vue:src/components/SyncBanner.vue
<script setup vapor lang="ts">
import { useSyncStatus } from '@flamme-graphql/vue';

const { online, pending, error, retry } = useSyncStatus();
</script>

<template>
  <p v-if="!online || pending > 0" data-testid="sync-status">
    {{ online ? `${pending} change(s) waiting to sync` : 'Offline, changes are saved locally' }}
  </p>
  <p v-if="error" class="warning">
    {{ error.message }}
    <button @click="retry()">Retry</button>
  </p>
</template>
```

Outside Vue, inspect `flamme.local.status` (including `durable` and `coordinated` for Web Locks) and subscribe to `'change' | 'queued' | 'confirmed' | 'parked' | 'error' | 'synced'` events via `local.subscribe(listener)`.

## Queue rules

The queue replays strictly one entry at a time so later writes never overtake earlier ones:

| Failure / condition                   | Queue behavior                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GraphQL error or HTTP 4xx             | Parks entry (`retry()` replays, `discard(id)` rolls back)                                                 |
| Network / 5xx transport failure       | Exponential backoff (1s -> 30s, `maxAttempts` persisted across reloads)                                   |
| `401` or `UNAUTHENTICATED`            | Sets `awaitingCredentials: true`; resumes on any successful request, focus, or `resume()`                 |
| `403` or `FORBIDDEN`                  | Parks immediately (`error.kind === 'forbidden'`)                                                          |
| Unconfirmed `sent: true` after reload | Sends `extensions.replayOnly: true` first to fetch receipt ([Offline](/offline#a-queued-write-runs-once)) |

See [Offline](/offline#multi-tab-coordination) and [Expired credentials](/offline#expired-credentials-and-auth-holds) for multi-tab Web Locks and auth-hold details.

## Conflict handling

Conflicts use **last-write-wins per field**: optimistic layers sit above the base cache while queued, confirmed server fields replace them on commit, and omitted fields revert to base.

| Scenario                        | Behavior                      | Recommended pattern                                |
| ------------------------------- | ----------------------------- | -------------------------------------------------- |
| Remote edit lands before replay | Replay overwrites remote edit | Reject stale versions on server so the write parks |
| Concurrent edits to same record | Returned fields win           | Merge against base version on server               |
| Editing a parked mutation       | `retry()` resends unchanged   | `discard(id)` and submit updated mutation          |
| Record deleted while queued     | Standard cache delete         | Use tombstones or server conflict rejection        |

## Persistence limits (`maxAge` and `maxBytes`)

Bound persisted cache freshness and storage size in `local`:

```ts:src/main.ts
import { createLocalFirst } from '@flamme-graphql/local';
import { createFlamme } from '@flamme-graphql/vue';

const flamme = createFlamme({
  fetch,
  keys: cacheKeys,
  local: createLocalFirst({
    maxAge: 24 * 60 * 60 * 1000,
    queryMaxAge: { Info: 60 * 60 * 1000 },
    maxBytes: 2 * 1024 * 1024,
  }),
});
```

`maxAge` (and per-query `queryMaxAge` / `persistMaxAge`) measures from fetch time, never paints expired records on `restore()`, and keeps shared fields alive under the longest-lived query. `maxBytes` evicts expired then LRU documents while never evicting pending mutations; mutations exceeding `maxBytes` reject before applying optimistic layers.

## Users

Pass the authenticated user's stable ID to `local.user` (or `null` when signed out) to isolate storage keys, Web Locks, and `BroadcastChannel` per account (`<key>:user:<id>`):

```ts:src/main.ts
import { createLocalFirst } from '@flamme-graphql/local';
import { createFlamme } from '@flamme-graphql/vue';

const flamme = createFlamme({
  fetch,
  keys: cacheKeys,
  local: createLocalFirst({ user: session.userId }),
});
```

Every queued mutation sends `extensions.queuedFor` so a receipt-backed server rejects cross-user delivery with HTTP 409 (`error.kind === 'user'`). Calling `mutate()` while `user` is `null` throws. Switch accounts in place without reloading via `await local.setUser(nextUserId)` (which persists the outgoing queue, clears in-memory records, restarts subscriptions, and restores the next user's namespace). To adopt pre-existing unscoped queues after adding `user`, check `status.unscopedPending` and call `await local.adoptUnscoped()`.

## Versioning, scope rotation, and recovery

Pass a build or content version in `local.scope` to invalidate stale cached data on deploy while keeping queued mutations intact. On an incompatible schema/key scope (`FLM4022`), `restore()` discards the cache, reports a `'storage'` error, and **preserves every queued mutation as parked** so user work is never silently dropped. Format v1 envelopes migrate automatically to v2. If storage fails to read, `status.durable` flips to `false` and the app continues working in memory until storage recovers.

## Limitations

Each `LocalFirst` store binds to one client (use `setUser()` for account switches), already-queued mutations keep their original compiled artifact across schema changes, IndexedDB (`browserAdapter()`) is recommended over `localStorage` (~5 MB quota), and replay runs while a tab is open (no Background Sync API). See [Authentication](/auth) for token refresh and sign-out flows.
