---
title: "Local-first"
group: "Core concepts"
order: 5
slug: "local-first"
---

# Local-first

Local-first mode lets your Vue app render from on-device storage on reload, apply mutations immediately while offline, and sync with your GraphQL server once connectivity returns. You enable it with a single option on `createFlamme`: your queries, fragments, mutations, and routes stay unchanged.

Flamme separates confirmed data from pending local edits:

- **The persisted cache snapshot** stores only server-confirmed data (`client.serialize()` writes the base cache layer alone).
- **The durable mutation queue** stores unconfirmed local writes. On restore, Flamme replays each queued mutation's optimistic payload into a fresh optimistic layer on top of the confirmed cache.

Because local intent lives in the queue rather than the base snapshot, a reload never applies a queued write's optimistic layer twice or resurrects a write you discarded.

::: note Delivery semantics: at-least-once by default, exactly-once with server receipts
Enabling `local: true` gives you **at-least-once** mutation delivery out of the box. Flamme automatically attaches a stable `extensions.idempotencyKey` to every queued write and sends `extensions.replayOnly: true` when recovering an in-flight write after a crash or reload, so a dropped response can still be reconciled. **Exactly-once** server execution is not automatic from `local: true` alone: your GraphQL server must implement the transactional receipt contract (via `@flamme-graphql/local/server`, `@flamme-graphql/local/envelop`, or the five rules in [Offline: the server contract](/offline#the-server-contract)).
:::

Local-first mode is **off by default**. Without `local`, `flamme.local` is `null` and calling `useSyncStatus()` throws.

## Quick setup

Pass `local: true` to `createFlamme` and await `flamme.ready` before mounting your app or building your router:

```ts:src/main.ts
import { createFlamme } from '@flamme-graphql/vue';
import { createApp } from 'vue';

const flamme = createFlamme({ fetch, keys, defaultKeys, local: true });
await flamme.ready;

const app = createApp(App);
app.use(flamme.plugin);
app.use(router);
app.mount('#app');
```

Awaiting `flamme.ready` restores the cached snapshot and rebuilds any queued optimistic layers before the first navigation runs. That ensures route loaders and `usePageQuery(Doc)` see restored data immediately on the first paint.

With `local: true`, Flamme uses browser defaults:

- **Adapter:** `browserAdapter()` (IndexedDB first, falling back to `localStorage`, then in-memory storage).
- **Storage key:** `'flamme.local.v1'`.
- **Connectivity:** `navigator.onLine`.

Pass an options object to customize any setting (the same options accepted by `createLocalFirst()`):

```ts:src/main.ts
const flamme = createFlamme({
  fetch,
  keys,
  defaultKeys,
  local: {
    adapter: indexedDBAdapter(),
    key: 'pokedex.local.v1',
  },
});
```

Access the underlying store via `flamme.local` (or `null` when local-first mode is off). Once enabled, `useMutation()` automatically writes optimistically and queues mutations durably.

## Manual setup (without `createFlamme`)

If you manage your own runtime `Client` or run outside Vue, create the local store with `createLocalFirst()` first so you can register `local.plugin` on the client. That plugin persists the cache after every completed request.

```ts:src/main.ts
import { browserAdapter, createLocalFirst } from '@flamme-graphql/local';
import { localFirstPlugin } from '@flamme-graphql/local/vue';
import { createClient } from '@flamme-graphql/runtime';
import { createApp } from 'vue';

const local = createLocalFirst({ adapter: browserAdapter() });
const client = createClient({ fetch, keys, defaultKeys, plugins: [local.plugin] });
local.connect(client);
await local.restore();

const app = createApp(App);
app.use(localFirstPlugin(local));
app.use(router);
app.mount('#app');
```

Choose a specific adapter when you want explicit storage behavior:

- `browserAdapter()`: tries IndexedDB, then `localStorage`, then memory.
- `indexedDBAdapter()`: IndexedDB only (recommended for larger caches).
- `localStorageAdapter()`: `localStorage` only (subject to the ~5 MB browser quota).
- `memoryAdapter()`: in-memory `Map`, ideal for unit tests.

You can also pass `{ client }` directly to `createLocalFirst({ client })` without adding `local.plugin`. The store still persists on every queue change, `pagehide`, `freeze`, tab visibility changes, and manual `local.persist()` calls; adding `local.plugin` additionally persists after every query response.

::: note Why `restore()` instead of `hydrate()`
Throughout Flamme, `hydrate()` loads an SSR snapshot from the server (`createFlamme({ hydrate })`, `client.hydrate()`). `local.restore()` loads this device's persisted snapshot and rebuilds queued optimistic layers. Calling `restore()` before mount is idempotent; calling `local.hydrate()` throws to prevent mixing the two up.
:::

## Warm reloads and offline writes

Because `flamme.ready` finishes before your router initializes, the initial route navigation reads straight from the restored normalized cache and renders with zero network requests for any route already cached. Routes missing from the snapshot fall back to the network as usual. See [Cache](/cache) for snapshot read guarantees.

When the device is offline, calling `mutate()` writes your `optimistic` payload into a cache layer, saves the mutation to the durable queue, and resolves cleanly without throwing. The UI updates immediately, `outcome.value.status` is `'queued'`, and zero network requests are sent.

Once the browser comes back online, the queue drains in strict FIFO order. Each queued write is sent to the server with its `extensions.idempotencyKey`, writes the server's confirmed response to the base cache, and leaves the queue. With a receipt-backed server ([the server contract](/offline#the-server-contract)), execution is guaranteed exactly-once even across dropped responses or reloads; without server receipts, delivery is at-least-once. Reloading while offline changes nothing: the restored snapshot holds confirmed server state, and the queue re-applies pending local edits on top.

```proof
id: offline-write-replays-once
claim: Offline mutations survive reloads and replay once when connectivity returns.
check: offline-write-replays-once
expected: A write made offline stays queued with its optimistic state across a reload, then reaches the server once when the queue drains.
```

## Running local mutations

Use `useMutation()` just as you do without local-first mode. When a local store is installed, `mutate()` automatically routes through the queue and exposes the local result on `outcome`:

```vue:src/components/FavoriteButton.vue
<script setup lang="ts">
import { useMutation } from '@flamme-graphql/vue';
import { ref } from 'vue';

const { mutate, pending, outcome } = useMutation(toggleFavoriteDocument);
const mutationError = ref<string | null>(null);

async function toggleFavorite(id: number, currentFavorite: boolean): Promise<void> {
  mutationError.value = null;
  await mutate({
    variables: { id },
    optimistic: {
      toggleFavorite: {
        species: { id, favorite: !currentFavorite },
      },
    },
  });

  if (outcome.value?.status === 'parked') {
    mutationError.value = outcome.value.error.message;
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

The `outcome` ref is `null` when local-first mode is disabled. With a store installed, `outcome.value.status` is one of:

| Status        | Meaning                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| `'confirmed'` | The server responded during this call and the confirmed payload is in the cache.          |
| `'queued'`    | The write is saved locally (offline or behind an earlier entry) and visible in UI.        |
| `'parked'`    | The server rejected the write; it stays paused until you call `retry()` or `discard(id)`. |

When a local store is installed, `throwOnError` defaults to `false`: a parked mutation is a queue state rather than an unhandled rejection, so inspect `outcome` and `errors` instead (or pass `throwOnError: true` to reject).

If you set up the store manually with `localFirstPlugin(local)` instead of `createFlamme({ local })`, use `useLocalMutation()` from `@flamme-graphql/local/vue` or call `local.mutate()` directly for the same behavior.

When a queued mutation confirms, Flamme drops its optimistic layer, writes the confirmed fields and any `@list` operations (`...FavoriteSpecies_insert`, `_remove`, `_toggle`, `_upsert`) into the base cache, and re-applies any remaining queued entries on top.

Mutations without an `optimistic` payload are still queued durably, which is useful for creates whose IDs are assigned by the server. Their changes appear once confirmed.

### Per-button `pending` vs queue-wide `pending`

Keep component loading indicators separate from overall sync progress:

- `useMutation()`'s `pending` tracks **only calls made through that handle**, from invocation until its outcome settles (`confirmed`, `queued`, or `parked`). Use it to disable the button that triggered the write.
- `useSyncStatus()`'s `pending` counts **all unconfirmed entries in the queue**, and `syncing` is `true` while any background delivery pass is running.

```vue:src/components/FavoriteButton.vue
<script setup lang="ts">
import { useMutation, useSyncStatus } from '@flamme-graphql/vue';

const { online, pending: queuedCount, retry } = useSyncStatus();
const { mutate, pending: favoritePending, outcome } = useMutation(toggleFavoriteDocument);
</script>

<template>
  <button :disabled="favoritePending" @click="toggleFavorite">★</button>
</template>
```

Disabling the button with `favoritePending` prevents a background sync of an unrelated mutation from locking out this control.

## Monitoring sync status

Call `useSyncStatus()` inside a component to get reactive sync state and queue controls (`flush`, `retry`, `resume`, `discard`, `setUser`):

```vue:src/components/SyncBanner.vue
<script setup lang="ts">
import { useSyncStatus } from '@flamme-graphql/vue';

const { online, pending, syncing, lastSyncedAt, error, retry } = useSyncStatus();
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

Available reactive properties on `useSyncStatus()`:

- `online`: whether the browser reports network connectivity.
- `pending`: number of unconfirmed mutations in the queue.
- `syncing`: `true` while a delivery pass is actively running.
- `lastSyncedAt`: timestamp of the last full queue drain, or `null`.
- `error`: current failure stopping or degrading the queue, or `null`.
- `awaitingCredentials`: `true` when the server answered HTTP 401 or `UNAUTHENTICATED` and the queue is paused until `resume()`.
- `user`: current signed-in user ID (see [Users](#users)).
- `queue`: reactive snapshot of queued mutations, oldest first.
- `status`: the full `LocalStatus` object, including `status.durable` (`false` if the storage adapter is currently refusing writes) and `status.coordinated` (`true` when Web Locks coordinate delivery across tabs; see [Offline](/offline#multi-tab-coordination)).

Outside Vue, read `flamme.local.status` and listen to events with `local.subscribe(listener)`:

```ts
const unsubscribe = local.subscribe((event) => {
  if (event.type === "parked") {
    console.warn("Mutation parked:", event.payload.error);
  }
});
```

Event types are `'change'`, `'queued'`, `'confirmed'`, `'parked'`, `'error'`, and `'synced'`. Listener exceptions are isolated so a buggy listener never halts queue delivery.

## Queue rules

The queue replays strictly in order, one mutation at a time. A parked entry blocks everything behind it so later mutations never overtake earlier ones.

- **GraphQL errors park the entry.** They are never retried automatically. `status.error` and the `parked` event carry the errors so your UI can call `retry()` to replay or `discard(id)` to drop the entry and roll back its local write.
- **Transport failures retry with exponential backoff.** Delays default to 1 s, 2 s, 4 s, capped at 30 s (configure via `retry: { initialDelayMs, maxDelayMs, factor, maxAttempts }`). Exhausting `maxAttempts` parks the entry. HTTP 4xx responses and unreadable response bodies park immediately. Coming back online triggers an immediate retry.
- **Unauthenticated responses pause for sign-in.** HTTP 401 or a GraphQL error with `extensions.code: 'UNAUTHENTICATED'` (even alongside partial `data`) keeps the entry pending without parking or timer retries: `status.awaitingCredentials` becomes `true` and `status.error.kind` is `'auth'`. The hold clears automatically once any other client request succeeds, retries once when the tab regains focus/visibility/connectivity ([Offline](/offline#expired-credentials-and-auth-holds)), or clears manually via `resume()`. Calling `retry()` also lifts the hold and retries parked entries, whereas `resume()` leaves parked entries alone.
- **Forbidden responses park.** HTTP 403 or `extensions.code: 'FORBIDDEN'` parks the entry with `status.error.kind === 'forbidden'`, because re-authenticating will not resolve a permission refusal.
- **Idempotency keys prevent duplicate execution.** Every attempt sends the entry ID in `extensions.idempotencyKey`. After a reload, an entry whose previous attempt outcome is unknown is sent with `extensions.replayOnly` first so a receipt-aware server never executes it twice ([Offline](/offline#a-queued-write-runs-once)).
- **Attempt counts persist across reloads.** Backoff schedules and `maxAttempts` survive page refreshes, though a fresh reload back online retries once immediately instead of waiting out the previous delay.

## Conflict handling

Flamme resolves conflicts with **last-write-wins per field**:

- While a mutation is queued, its optimistic layer sits above the base cache, so your local value stays visible even if confirmed updates arrive for the same record.
- When the server confirms the mutation, its payload writes to the base layer and the optimistic layer is dropped. Server values win for every field returned.
- Fields present in the optimistic payload but omitted from the server response revert to the base cache value.
- Multiple queued writes to the same field replay in order, so the last response wins.

| Scenario                                              | Current behavior                                      | Recommended pattern                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A remote edit lands before your offline write replays | Replay overwrites the remote edit                     | Add a version or `updatedAt` field and have your server reject stale writes so they park |
| Two clients edit different fields of one record       | Returned fields win; unreturned fields revert to base | Implement three-way merging on the server against the base version                       |
| Editing a parked mutation instead of discarding it    | `retry()` resends unchanged; `discard(id)` drops it   | Discard and queue a new mutation with updated variables                                  |
| Deleting a record while edits to it are queued        | Standard cache delete semantics                       | Use tombstones or server-side conflict rejection                                         |

If preserving remote edits matters, reject stale versions on the server: the write parks, keeps the user's local draft visible, and lets your UI prompt them to resolve or discard it.

## Persistence lifecycle, `maxAge`, and `maxBytes`

Calling `local.persist()` stores one combined envelope containing:

1. The confirmed cache snapshot (`client.serialize()`: records, links, lists, page cache, and `fetchedAt`).
2. The pending mutation queue.
3. Optional per-document persistence metadata (`meta.documents`) when `maxAge`, `queryMaxAge`, `persistMaxAge`, or `maxBytes` is active.

Flamme persists automatically on every queue change, after every confirmation, after every query response (when `local.plugin` is installed), and on `pagehide`, `freeze`, and tab-hide events. Call `local.persist()` manually if you want a query result saved immediately without waiting for those hooks.

### Expiring stored data with `maxAge`

Bound how long persisted query data stays reusable across reloads with `maxAge` (global default in milliseconds) and `queryMaxAge` / `persistMaxAge` (per-query overrides):

```ts:src/main.ts
const flamme = createFlamme({
  fetch,
  keys,
  local: {
    maxAge: 24 * 60 * 60 * 1000,
    queryMaxAge: {
      Info: 60 * 60 * 1000,
    },
    maxBytes: 2 * 1024 * 1024,
  },
});
```

- **Measured from fetch, not last read.** Cache hits update LRU recency (`lastUsedAt`), never the fetch timestamp or expiry.
- **Per-query overrides.** Configure `queryMaxAge` as a `{ [operationName]: ms }` map or `(artifact, variables) => ms | undefined` callback on `local`, or pass `persistMaxAge` to `useQuery(Artifact, variables, { persistMaxAge })`.
- **Per-field longest-lived expiry.** When two queries select the same record with different `maxAge` values, each field expires under the longest-lived query that fetched it.
- **Never paint expired data.** `restore()` prunes expired fields and records before hydrating the client cache.

### Bounding storage size with `maxBytes`

Set `maxBytes` (in UTF-8 bytes) to keep the persisted snapshot within a deterministic storage budget:

- **Eviction order:** Expired data drops first, followed by least-recently-used documents. Any record or field still referenced by a kept document stays intact.
- **Pending mutations are never evicted.** Eviction only trims persisted query cache data; pending mutations always survive.
- **Pre-optimistic guard on `mutate()`.** If a new pending mutation cannot fit within `maxBytes` even with an empty cache, `mutate()` rejects **before** applying its optimistic layer or adding to the queue.
- **Oversized single responses stay in memory.** If one newly fetched query response is larger than `maxBytes` on its own, Flamme skips persisting that response without evicting other stored documents, while keeping it usable in memory for the current session.

## Users

A mutation queue belongs to a specific user. Delivering one user's offline queue under another user's session would execute mutations as the wrong account. Pass the authenticated user's stable ID to `local.user` (or `null` when signed out):

```ts:src/main.ts
const flamme = createFlamme({
  fetch,
  keys,
  local: { user: session.userId }, // null when signed out
});
```

Setting `user` enforces strict account isolation:

- **Isolated namespaces:** Storage keys, Web Locks, and cross-tab broadcast channels are scoped to `<key>:user:<id>` (or `<key>:signed-out` for `null`). Two tabs signed in as different users never share caches or queues.
- **Server verification:** Every queued attempt sends `extensions.queuedFor`. A server using `@flamme-graphql/local/server` rejects mismatched users with HTTP 409, parking the entry with `status.error.kind === 'user'` ([Offline](/offline#the-server-contract)).
- **No anonymous queuing:** While `user` is `null`, `mutate()` throws so writes cannot sit in limbo for whichever account signs in next.
- **In-place user switching:** Call `local.setUser(id)` (or `useSyncStatus().setUser(id)`) to switch accounts without reloading:

```ts
await local.setUser(null); // sign out: persists current user's queue on disk
await local.setUser("user-42"); // sign in: restores user-42's cache and drains their queue
```

Switching users saves the previous user's snapshot, aborts in-flight requests, clears all in-memory records (`Cache.clearData()`) while keeping mounted components subscribed so they refetch, drops any late responses from the previous user's data epoch, restarts open subscriptions with current credentials, and restores the new user's snapshot and queue. Mutations called during a switch wait for the switch to finish; if the user changes again before queuing completes, `mutate()` throws instead of attributing the write to the wrong account.

### Adopting pre-user queues

If you add `user` to an existing app that previously stored queues under the unscoped `key`, Flamme leaves old entries untouched until you explicitly claim them. Check `status.unscopedPending` and call `local.adoptUnscoped()` once you verify the signed-in user created them:

```ts
if (local.status.unscopedPending > 0 && userWroteThemOnThisDevice) {
  await local.adoptUnscoped();
}
```

Adopted entries retain their original IDs so existing server idempotency receipts still prevent duplicate execution.

## Versioning, scope rotation, and recovery

### Rotating bundled data with `local.scope`

If your app serves build-time data or deploys updated static content without changing your GraphQL schema or cache keys, pass a build or content version in `local.scope`:

```ts:src/main.ts
const flamme = createFlamme({
  fetch: transport,
  keys: cacheKeys,
  local: { scope: contentVersion },
});
```

When `local.scope` changes across reloads (while the schema and key config stay compatible), `restore()` discards stale cached records so new content is never shadowed, re-applies queued optimistic layers, persists the clean snapshot under the new scope, and drains pending mutations normally.

### Incompatible schema or key changes

Every serialized cache stamps a scope derived from the snapshot format, schema hash, and key configuration. If `restore()` encounters an incompatible cache scope (`SnapshotScopeMismatchError`, `FLM4022`), it discards the incompatible cache, reports a `'storage'` error, and **preserves every queued mutation as a parked entry** so user work is never silently dropped. Inspect `local.queue` and call `retry()` or `discard(id)`.

### Migrating from format v1

Current envelopes use format version 2 (where enum literals in field keys serialize as JSON strings). When restoring a v1 envelope, Flamme discards the v1 cache half (reporting a `'storage'` error) while preserving the mutation queue, rewriting enum literals in stored artifact field keys to format v2 (`name(format: Slug)` becomes `name(format: "Slug")`), and writing format v2 on the next persist.

### Variable marshalling on replay

Queued mutations store caller variables as passed and marshal them at send and cache-write time (applying operation defaults, fragment defaults, and stripping undeclared variables). Server idempotency receipts generated by earlier releases remain compatible unless an earlier client sent undeclared extra variables, in which case the server returns `IDEMPOTENCY_KEY_REUSED` and the entry parks.

### Unreadable storage

If the storage adapter fails to read or times out after 10 seconds, Flamme refuses to overwrite the unreadable key, sets `status.durable` to `false`, reports a `'storage'` error, and retries the read with backoff. Your app stays functional in memory: online writes still deliver, and once a read succeeds Flamme merges any in-memory queued writes with the stored queue.

## Limitations

- **One store per client instance (switch accounts via `setUser()`).** `connect()` binds one `LocalFirst` store to one `Client` instance; to switch accounts at runtime without reloading or building a second client, pass `local: { user }` and call `local.setUser(nextUserId)` (which saves the outgoing user's queue, clears in-memory records, and restores the next user's namespace).
- **Queued mutations keep their original artifact.** A schema change to a mutation's selection does not rewrite already-queued artifacts. Inspect `local.queue` and `discard()` stale entries after breaking migrations.
- **String-serialized storage.** Each persist serializes the snapshot to JSON. Prefer IndexedDB (`browserAdapter()` default) over `localStorage`, which hits a ~5 MB ceiling quickly on large caches.
- **No Background Sync API.** Queued mutations replay only while a tab is open.
- **Degraded durability on adapter errors.** If storage writes fail, the app continues working in memory and delivers online writes with idempotency keys, but `status.durable` stays `false` until a write succeeds; a crash or reload during that window loses unsaved writes.
- **Set `user` for multi-user devices.** Without `local.user`, all sessions in the same browser profile share one queue. See [Authentication](/auth) for integrating token refresh, WebSocket auth, and account switches.
