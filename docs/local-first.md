---
title: "Local-first"
---

# Local-first

A local-first app answers from the device, not from the network: a reload paints from a durable
cache, a mutation is visible immediately and survives a reload, and the server catches up when it
can. Flamme has that as a **mode of the app container**: one option on `createFlamme`, no second
client, no change to the routing convention or the document syntax.

The mode is **off until you set it**. `createFlamme({ local: true })` is the browser defaults;
`createFlamme({ local: { … } })` configures the store; without the option there is no store,
`flamme.local` is `null`, and every other page of this documentation describes the app you have.

The concept is one invariant: **the serialized cache is the confirmed state; the queue is the local
intent**. The terms it is built from are [Core concepts](/concepts#local-first)'s: the confirmed
state a snapshot carries, the local intent one call writes into an optimistic layer, the durable
queue of intents the server has not confirmed, the replay that delivers them in order, and the
outcome `'confirmed'`, `'queued'` or `'parked'` a call returns.

The mechanism behind the invariant is one sentence: **a local write goes into an optimistic layer
and onto the durable queue, and the layers are re-derived from the queue on restore.**
`client.serialize()` is base-layer only, so a snapshot never contains a local write. An optimistic
payload therefore cannot be applied twice, and a reload cannot resurrect a write the app discarded.
The package imports `@flamme/runtime` and never Vue; the composables live in the separate
`@flamme/local/vue` entry point.

Three properties follow, and they are the reason to turn the mode on:

- **A warm cache paints with zero requests.** The snapshot is restored before the router is built,
  so the first navigation's loaders are cache hits.
- **An offline write is state, not an error.** The optimistic payload is readable at once, is
  durable, and comes back after a reload.
- **Replay is exactly once, in order.** The snapshot holds the confirmed cache and the queue
  separately, and the local layers are re-derived from the queue on restore.

The rest of this page is the mode in detail: how to turn it on, what `useMutation` does with it,
what the status surface reports, the queue's rules, the conflict policy and what is durable when.

## Install

Nothing extra. `@flamme/vue` depends on `@flamme/local`, so the mode is available as soon as the Vue
binding is:

```ts
const flamme = createFlamme({ fetch, keys, defaultKeys, local: true });
await flamme.ready;                          // the snapshot is restored before the first render
const app = createApp(App);
app.use(flamme.plugin);                      // installs the client and the store
```

`local: true` takes the browser defaults: IndexedDB, then `localStorage`, then memory, under the key
`'flamme.local.v1'`, with `navigator.onLine` as the connectivity source. An object configures the
store exactly as `createLocalFirst()` would:

```ts
local: { adapter: indexedDBAdapter(), key: 'pokedex.local.v1' }
```

Install `@flamme/local` directly only for the explicit path below, which is what an app that builds
its own client, or a non-Vue host, uses.

::: warning The packages are not published yet
Like every package in this repository, `@flamme/local` is `"private": true` at version `0.0.0` on
this branch, so an install command does not resolve from a registry. [Getting started](/getting-started)
has the `link:`/`file:` form to use until it is published.
:::

## Wiring

The container does it. `createFlamme({ local })` builds the store before it builds the client, puts
the store's pipeline plugin in that client's plugin list, and installs the store with
`app.use(flamme.plugin)`. `flamme.ready` is the restore: it resolves once the durable snapshot is
back and every queued local write is re-derived into its optimistic layer. Await it before the router
is built and before the first render.

```ts:src/main.ts
import { createFlamme } from '@flamme/vue'
import { createApp } from 'vue'

const flamme = createFlamme({ fetch, keys, defaultKeys, local: true })
await flamme.ready                          // before the router and the first render

const app = createApp(App)
app.use(flamme.plugin)
app.use(router)
app.mount('#app')
```

`flamme.local` is the store, or `null` when the mode is off. Nothing else in the app changes:
`usePageQuery()` and the fragment components are exactly as they were, and `useMutation` is
local-first because the store is there.

### The explicit path

An app that owns its store, or a host that is not Vue, builds it itself. The order is the part that
matters: the store first, so `local.plugin` can be in the client's plugin list, which is what
persists after every request.

```ts:src/main.ts
import { browserAdapter, createLocalFirst } from '@flamme/local'
import { localFirstPlugin } from '@flamme/local/vue'
import { createClient } from '@flamme/runtime'
import { createApp } from 'vue'

const local = createLocalFirst({ adapter: browserAdapter() })
const client = createClient({ fetch, keys, defaultKeys, plugins: [local.plugin] })
local.connect(client)
await local.restore()                       // before the first render

const app = createApp(App)
app.use(localFirstPlugin(local))
app.use(router)
app.mount('#app')
```

`browserAdapter()` is IndexedDB, then `localStorage`, then memory. Pass `indexedDBAdapter()`,
`localStorageAdapter()` or `memoryAdapter()` to be explicit; a test passes `memoryAdapter()`.

Without the plugin the store still persists on every queue change, on `pagehide`, on `freeze`, on a
hidden tab and on an explicit `persist()`:

```ts
const client = createClient({ fetch, keys })
const local = createLocalFirst({ client })
await local.restore()
```

`restore()` must run before `app.mount`, and it is safe to call twice: it replaces the base cache and
rebuilds the queue's optimistic layers. The name is deliberate: `hydrate` already means SSR cache
hydration throughout Flamme (`createFlamme({ hydrate })`, `client.hydrate`, `Cache.hydrate`), and
`restore()` does something else, because it brings back what this device persisted and replays it.
The retired `local.hydrate()` is still present, typed `never`, and throws with that explanation
rather than silently doing the wrong thing.

## Writing locally

`useMutation()` is the whole API, and it is the one you already call. With the mode on, that call is
**local-first**: the optimistic payload is written into a cache layer, the mutation is queued
durably, and it is delivered when the queue reaches it. The handle's shape does not change.

```vue
<script setup lang="ts">
const { mutate, pending, outcome } = useMutation(toggleFavoriteDocument)

async function toggleFavorite(): Promise<void> {
  await mutate({
    variables: { id: current.id },
    optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
  })
  if (outcome.value?.status === 'parked') mutationError.value = outcome.value.error.message
}
</script>
```

The write is visible to every reader immediately, including through a route loader's cache hit, and
it is still there after a reload. The call resolves with the response's data (or `null`), and the
handle's `outcome` ref carries the local verdict (`null` when the app has no store):

| `outcome.value.status` | Meaning |
| --- | --- |
| `'confirmed'` | the server answered during this call, and its payload is in the cache |
| `'queued'` | it is queued (offline, or an earlier entry is still pending) and visible locally |
| `'parked'` | the server rejected it; it stays queued until `retry()` or `discard(id)` |

With a store installed, `throwOnError` defaults to `false`: a parked write is a state the queue
holds, not a failed call, so the promise resolves and `errors` and `outcome` report it.
`throwOnError: true` opts back into the rejection.

The explicit path's `useLocalMutation()` and `local.mutate()` do the same thing with the store's own
handle, for an app that installed the store itself rather than through `createFlamme({ local })`.

A confirmed response is applied **field by field and list by list** to the confirmed cache: the
entry's optimistic layer is dropped, the payload's records are written into the base layer and its
`@list` operations (the `...FavoriteSpecies_insert`/`_remove`/`_toggle` the compiler emits for a
spread) are applied to that same layer, and the entries still queued are re-derived on top
afterwards. The order is the rule: `ListHandle.toggle` computes the next membership from the
stack-resolved ids, so applying the operation while the optimistic layer was still up would compute
the inverse of the state the server just confirmed and take the record out of the list. A
list-backed UI therefore keeps the membership the server confirmed.

A mutation without an `optimistic` payload is still queued durably, but nothing changes locally until
the server answers. That is useful for a create whose identifier only the server knows.

### The pending of a component's own call

`pending` on the handle is the lifetime of the calls made through that handle, exactly as it is
without a store.

```vue
<script setup lang="ts">
const { online, pending, retry } = useSyncStatus()      // the queue: online, pending, syncing, error
const { mutate, pending: favoritePending, outcome } = useMutation(toggleFavoriteDocument)

async function toggleFavorite(): Promise<void> {
  mutationError.value = null
  await mutate({
    variables: { id: current.id },
    optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
  })
  if (outcome.value?.status === 'parked') mutationError.value = outcome.value.error.message
}
</script>

<template>
  <button :disabled="favoritePending" @click="toggleFavorite">★</button>
</template>
```

`favoritePending` is `true` between a call through that handle and its outcome, so the button is
disabled for its own write and for nothing else: a delivery pass for another entry, or an entry
waiting for a later one, never lights it up. The queue-wide numbers are the other two on the status:
`pending` counts the entries the server has not confirmed and `syncing` says a delivery pass is
running.

## Sync status

`useSyncStatus()` from `@flamme/vue` returns the five status fields a sync UI needs, all reactive,
plus `status`, `queue` and the three actions:

```vue
<script setup lang="ts">
const { online, pending, syncing, lastSyncedAt, error, retry } = useSyncStatus()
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

The fields are `online`, `pending`, `syncing`, `lastSyncedAt` and `error`, mirroring `LocalStatus`.
`pending` here is the queue's count and `syncing` is a whole delivery pass, so neither is one call's
lifetime: a control that disables itself while its own write is on the wire takes `pending` from
[its own mutation handle](#the-pending-of-a-components-own-call) instead.
Without Vue, `flamme.local.status` is the same object and `local.subscribe(listener)` delivers every
change:

```ts
const off = local.subscribe((event) => {
  if (event.type === 'parked') console.warn(event.payload.error)
})
```

The event types are `change`, `queued`, `confirmed`, `parked`, `error` and `synced`. A listener that
throws is isolated, never stops the queue, and is reported on the status.

## Queue rules

The queue replays strictly in order, one entry at a time. Nothing behind a parked entry is sent, so a
later mutation can never reach the server before an earlier one.

- **A GraphQL error parks the entry.** It is never retried automatically; `status.error` and the
  `parked` event carry the response's errors, and the app decides: `retry()` clears the failure and
  replays, `discard(id)` drops the entry and undoes its local write. Replaying a parked entry applies
  its response exactly like any other confirmation, list operations included.
- **A transport failure retries with exponential backoff** (1 s, 2 s, 4 s, and so on, capped at 30 s;
  configure with `retry: { initialDelayMs, maxDelayMs, factor }`). `maxAttempts` bounds it, and when
  the bound is spent the entry parks with the attempt count in the message. A 4xx parks immediately,
  because retrying cannot change the answer, and so does a body the transport cannot read as a
  GraphQL response. An `online` event replays at once.
- **Every attempt is persisted.** The attempt count survives a reload, so the delay keeps growing and
  `maxAttempts` still bounds the entry. A reload retries once immediately when it comes back online
  rather than waiting out the delay.
- **One failure stops the queue, not one document.** A parked entry blocks the mutations queued
  behind it until the app resolves it. That is what keeps the replay order meaningful.

## Conflicts

The policy is **last write wins per field**: the local intent is authoritative while an entry is
pending and the server authoritative once it answers.

- While an entry is pending, the local layer is above the base, so the app renders the local value
  even if a confirmed write from elsewhere lands on the same record.
- When the response arrives, its payload is written into the base layer and the entry's layer is
  dropped, so a field the response disagrees on resolves to the server's value.
- A field the response does not mention reverts to what the confirmed cache holds, absent if the base
  has nothing there.
- Two queued writes to one field replay in order, and the later response wins.

What this does not cover, and what to do instead:

| Case | Today | What it needs |
| --- | --- | --- |
| A remote edit lands between the local write and its replay | the replay overwrites it | a version or `updatedAt` on the record and a mutation that refuses a stale one |
| Two clients edit different fields of one record | the response's fields win; the others revert to base | a three-way merge against the base each entry was written from |
| A rejected mutation the app wants to edit rather than drop | `retry()` re-sends it unchanged, `discard(id)` drops it | an API to rewrite an entry's payload before replaying |
| Deleting a record while a write to it is queued | the cache's own delete semantics | a tombstone-aware queue |

If the app must not lose a remote edit, have the server reject a stale write with a version check and
let it park: a parked entry keeps its local value visible and waits for the app.

## What is durable, and when

`local.persist()` writes one record: the confirmed cache (`client.serialize()`, so records, links,
lists, the page cache and the snapshot timestamp) plus the pending queue. Local writes are never in
the cache half; they are re-derived from the queue on `restore()`, which is why a reload can neither
lose a queued write nor apply one twice.

Writes happen after every queue change and every confirmation, after every request when `local.plugin`
is installed, on `pagehide`, on `freeze` and when the tab becomes hidden. Call `local.persist()`
yourself if you want a query result durable sooner.

## Limitations

- **One store per client, one client per app.** `connect()` refuses a second client, and the queue is
  per browser profile, not per tab.
- **A schema change to a mutation's selection does not invalidate a queued entry.** A queued artifact
  is persisted verbatim, so an entry still replays the document it was queued with. Discard the queue
  (`local.queue` plus `discard()`) after a migration if that matters.
- **The adapter is string-based.** A very large cache costs a JSON round trip on every persist; use
  IndexedDB (the default) rather than `localStorage`, whose 5 MB ceiling a large normalized cache will
  reach.
- **No cross-tab coordination.** Two tabs share the adapter and the last writer wins.
- **No background sync.** Replay happens while the page is alive.
- **Adapter failures do not break the app.** A failed read or write is reported as a `storage` error
  and the store keeps working in memory.

## Related pages

- [Cache](/cache) for `serialize()`/`hydrate()` on the client and the layer stack the local writes
  live in. `restore()` is this package's method, not the cache's.
- [Pokedex tutorial](/tutorial-pokedex) for the app this package is wired into.
- [Routing and route loaders](/routing) for the loader cache hits a local write serves.
- [Errors](/errors) for the runtime error classes a transport failure carries.
