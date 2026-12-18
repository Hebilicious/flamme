---
title: "Local-first"
group: "Core concepts"
order: 5
slug: "local-first"
---

# Local-first

A local-first app answers from the device. A reload paints from a durable cache before the network is
consulted, a mutation is visible at once and survives a reload, and the server catches up when it
can. In Flamme the mode is one option on `createFlamme`: an app needs no second client, and the routing
convention and the document syntax stay as they are.

The invariant: **the serialized cache is the confirmed state, the queue is the local
intent**. A snapshot holds only what the server confirmed, because `client.serialize()` writes the
base layer alone; a local write goes into an optimistic layer and onto the durable queue, and those
layers are re-derived from the queue on restore. A queued write therefore cannot be applied twice, and
a reload cannot resurrect a write the app discarded.

The mode is **off until you set it**. `createFlamme({ local: true })` takes the browser defaults,
`createFlamme({ local: { ... } })` configures the store, and without the option there is no store:
`flamme.local` is `null` and `useSyncStatus()` throws.

## Turn it on

```ts:src/main.ts
import { createFlamme } from '@flamme-graphql/vue'
import { createApp } from 'vue'

const flamme = createFlamme({ fetch, keys, defaultKeys, local: true })
await flamme.ready                          // the snapshot is restored before the first render

const app = createApp(App)
app.use(flamme.plugin)                      // installs the client and the store
app.use(router)
app.mount('#app')
```

`await flamme.ready` is the restore: it resolves once the durable snapshot is back and every queued
write is re-derived into its optimistic layer. Await it before the router is built and before the
first render.

`local: true` takes the browser defaults: IndexedDB, then `localStorage`, then memory, under the key
`'flamme.local.v1'`, with `navigator.onLine` as the connectivity source. An object configures the
store exactly as `createLocalFirst()` does:

```ts
local: { adapter: indexedDBAdapter(), key: 'pokedex.local.v1' }
```

`flamme.local` is the store, or `null` when the mode is off. Nothing else in the app changes:
`usePageQuery()` and the fragment components are exactly as they were, and `useMutation` is
local-first because the store is there.

## The explicit path

An app that owns its store, or a host that is not Vue, builds it itself. The order matters:
the store first, so `local.plugin` can sit in the client's plugin list, which is what persists
after every request.

```ts:src/main.ts
import { browserAdapter, createLocalFirst } from '@flamme-graphql/local'
import { localFirstPlugin } from '@flamme-graphql/local/vue'
import { createClient } from '@flamme-graphql/runtime'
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
const client = createClient({ fetch, keys });
const local = createLocalFirst({ client });
await local.restore();
```

`restore()` must run before the app mounts, and it is safe to call twice: it replaces the base cache
and rebuilds the queue's optimistic layers. The name is deliberate: `hydrate` already means
SSR cache hydration throughout Flamme (`createFlamme({ hydrate })`, `client.hydrate`), while `restore()`
brings back what this device persisted and replays it. `local.hydrate()` exists only to throw.

## What a warm reload does

The snapshot is restored before the router exists, so the first navigation's route loader reads its
document from the cache and the page paints with no request. Every route the snapshot covers behaves
the same; a route it does not cover reads the network as usual.
[Cache](/cache) has the check that measures the read side: one cold client fills a snapshot, and a
second client hydrated with it answers with the same data and 0 requests.

## What an offline write does

With the network off, `mutate()` writes the optimistic payload into a layer, puts the mutation on the
durable queue and resolves. The new value is on screen at once and the call is not an error: the
handle's `outcome` reports `'queued'`. Nothing is sent, and the request count stays at zero.

When connectivity returns, the queue drains in order. A write queued offline is sent once, its
response is written into the base layer, and the entry leaves the queue. The app stayed readable
throughout, and a reload in between changed nothing: the snapshot held what the server confirmed and
the queue held what it had not.

```proof
id: offline-write-replays-once
claim: An offline write survives a reload and replays exactly once.
check: offline-write-replays-once
expected: The write is queued with its optimistic note while offline, the queue still holds it after the reload, and the server records exactly one write after it drains.
```

## Writing locally

`useMutation()` is the whole API, and it is the one already called. With the mode on, that call is
local-first: the optimistic payload is written into a cache layer, the mutation is queued durably, and
it is delivered when the queue reaches it. The handle's shape does not change.

```vue
<script setup lang="ts">
const { mutate, pending, outcome } = useMutation(toggleFavoriteDocument);

async function toggleFavorite(): Promise<void> {
  await mutate({
    variables: { id: current.id },
    optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
  });
  if (outcome.value?.status === "parked") mutationError.value = outcome.value.error.message;
}
</script>
```

```proof
id: optimistic-write-visible-first
claim: An optimistic write is visible before the server answers.
check: optimistic-write-visible-first
expected: The mutation's payload is readable from the cache while the transport is still holding the response, and the server's own value wins once it answers.
```

The write is visible to every reader immediately, including through a route loader's read, and it is
still there after a reload. The call resolves with the response's data (or `null`), and the handle's
`outcome` ref carries the local verdict (`null` when the app has no store):

| `outcome.value.status` | What the reader sees                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `'confirmed'`          | The server answered during this call, and its payload is in the cache.                   |
| `'queued'`             | The write is queued (offline, or an earlier entry is still pending) and visible locally. |
| `'parked'`             | The server rejected it; it stays queued until `retry()` or `discard(id)`.                |

With a store installed, `throwOnError` defaults to `false`: a parked write is a state the queue holds,
not a failed call, so the promise resolves and `errors` and `outcome` report it. `throwOnError: true`
opts back into the rejection.

The explicit path's `useLocalMutation()` and `local.mutate()` do the same with the store's own
handle, for an app that installed the store itself instead of through `createFlamme({ local })`.

A confirmed response is applied field by field and list by list to the confirmed cache: the entry's
optimistic layer is dropped, the payload's records are written into the base layer, its `@list`
operations (the `...FavoriteSpecies_insert`/`_remove`/`_toggle` the compiler emits for a spread) are
applied to that same layer, and the entries still queued are re-derived on top afterwards. A
list-backed UI therefore keeps the membership the server confirmed, rather than the inverse an
optimistic read of the list would compute.

A mutation without an `optimistic` payload is still queued durably, but nothing changes locally until
the server answers. That suits a create whose identifier only the server knows.

## The pending of a component's own call

`pending` on the handle is the lifetime of the calls made through that handle, exactly as it is
without a store.

```vue
<script setup lang="ts">
const { online, pending, retry } = useSyncStatus(); // the queue: online, pending, syncing, error
const { mutate, pending: favoritePending, outcome } = useMutation(toggleFavoriteDocument);

async function toggleFavorite(): Promise<void> {
  mutationError.value = null;
  await mutate({
    variables: { id: current.id },
    optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
  });
  if (outcome.value?.status === "parked") mutationError.value = outcome.value.error.message;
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

`useSyncStatus()` returns the status fields a sync UI needs, all reactive, plus `status`, `queue`
and the queue's actions (`flush`, `retry`, `resume`, `discard`, `setUser`):

```vue
<script setup lang="ts">
const { online, pending, syncing, lastSyncedAt, error, retry } = useSyncStatus();
</script>

<template>
  <p v-if="!online || pending > 0" data-testid="sync-status">
    {{ online ? `${pending} change(s) waiting to sync` : "Offline, changes are saved locally" }}
  </p>
  <p v-if="error" class="warning">
    {{ error.message }}
    <button @click="retry()">Retry</button>
  </p>
</template>
```

The fields are `online`, `pending`, `syncing`, `lastSyncedAt` and `error`, mirroring `LocalStatus`,
plus `awaitingCredentials`: the server answered 401 or an `UNAUTHENTICATED` error and the queue
waits for `resume()` (see [the queue rules](#queue-rules)). `status.durable` is `false` while the
adapter refuses writes: the queue still delivers, but a crash or a reload would lose what never
reached the adapter ([What is durable](#what-is-durable-and-when)). `status.coordinated` says whether the tabs on this adapter key
deliver one at a time ([Offline](/offline#tabs)); it is `false` on a host without Web Locks.
`user` is the signed-in user the store holds the queue of ([Users](#users)).
`pending` here is the queue's count and `syncing` is a whole delivery pass, so neither is one call's
lifetime: a control that disables itself while its own write is on the wire takes `pending` from
[its own mutation handle](#the-pending-of-a-components-own-call) instead. `useSyncStatus()` throws
when the app has no store, because a status surface without the mode has nothing to report.

Without Vue, `flamme.local.status` is the same object and `local.subscribe(listener)` delivers every
change:

```ts
const off = local.subscribe((event) => {
  if (event.type === "parked") console.warn(event.payload.error);
});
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
- **Not signed in waits for credentials.** An HTTP 401, or a GraphQL error with
  `extensions.code: 'UNAUTHENTICATED'` whatever the status (and even next to `data`, as a refused
  nullable field answers), keeps the entry pending, neither parked
  nor retried on a timer: `status.awaitingCredentials` is `true` and `status.error.kind` is `'auth'`.
  The hold lifts by itself once another request through the client succeeds, and the held entry is
  tried once when the tab regains focus, becomes visible or comes back online
  ([Offline](/offline#credentials)). `local.resume()` (or `resume()` from `useSyncStatus()`) lifts
  it by hand when nothing has reached the server since the user signed back in. `retry()` lifts it
  too, and also re-sends parked entries, which `resume()` leaves alone.
- **Not allowed parks.** An HTTP 403, or a GraphQL error with the code `FORBIDDEN`, parks the entry
  with `status.error.kind === 'forbidden'`: signing in again would not change the answer, so the app
  shows the rejection and decides with `discard(id)` or `retry()`.
- **Every attempt carries the same idempotency key.** The entry's id travels as
  `extensions.idempotencyKey`, and an entry whose outcome is unknown after a reload is first sent
  with `extensions.replayOnly`. On a server that keeps receipts, a lost answer or a second tab cannot
  run a mutation twice; [Offline](/offline#a-queued-write-runs-once) has the server contract.
- **Every attempt is persisted.** The attempt count survives a reload, so the delay keeps growing and
  `maxAttempts` still bounds the entry. A reload retries once immediately when it comes back online
  rather than waiting out the delay.
- **One failure stops the queue, not one document.** A parked entry blocks the mutations queued
  behind it until the app resolves it.

## Conflicts

The policy is last write wins per field: the local intent is authoritative while an entry is pending,
and the server is authoritative once it answers.

- While an entry is pending, the local layer is above the base, so the app renders the local value
  even if a confirmed write from elsewhere lands on the same record.
- When the response arrives, its payload is written into the base layer and the entry's layer is
  dropped, so a field the response disagrees on resolves to the server's value.
- A field the response does not mention reverts to what the confirmed cache holds, absent if the base
  has nothing there.
- Two queued writes to one field replay in order, and the later response wins.

What this does not cover, and what to do instead:

| Case                                                       | Today                                                   | What it needs                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A remote edit lands between the local write and its replay | the replay overwrites it                                | a version or `updatedAt` on the record and a mutation that refuses a stale one |
| Two clients edit different fields of one record            | the response's fields win; the others revert to base    | a three-way merge against the base each entry was written from                 |
| A rejected mutation the app wants to edit rather than drop | `retry()` re-sends it unchanged, `discard(id)` drops it | an API to rewrite an entry's payload before replaying                          |
| Deleting a record while a write to it is queued            | the cache's own delete semantics                        | a tombstone-aware queue                                                        |

If the app must not lose a remote edit, have the server reject a stale write with a version check and
let it park: a parked entry keeps its local value visible and waits for the app.

## What is durable, and when

`local.persist()` writes one record: the confirmed cache (`client.serialize()`, so records, links,
lists, the page cache and the snapshot timestamp) plus the pending queue. Local writes are never in
the cache half; they are re-derived from the queue on `restore()`, which is why a reload can neither
lose a queued write nor apply one twice.

Writes happen after every queue change and every confirmation, after every request when `local.plugin`
is installed, on `pagehide`, on `freeze` and when the tab becomes hidden. Call `local.persist()`
yourself to make a query result durable sooner.

## Users

A queue is one user's intent, and it must never be delivered in another user's session: under that
user's scope the server has no receipt for it, so it would run again, as the wrong user. Give the
store the signed-in user's stable id, the same id the server scopes its receipts by:

```ts
const flamme = createFlamme({ fetch, keys, local: { user: session.userId } }); // null when signed out
```

- **One namespace per user.** The snapshot and the queue live under `<key>:user:<id>`
  (`<key>:signed-out` for `null`), and so do the tabs' locks and channel: a tab signed in as one user
  and a tab signed in as another never share a queue or a message.
- **Every entry is stamped.** An entry carries `user`, and every attempt sends it as
  `extensions.queuedFor`. A server running `@flamme-graphql/local/server` refuses it under any other
  authenticated user (HTTP 409), and the store parks it with `status.error.kind === 'user'`
  ([Offline](/offline#the-server-contract)).
- **Signed out, nothing is queued.** `mutate()` throws while the user is `null`, because a write
  queued then could only ever be delivered under whoever signs in next.
- **Switches and restores run one at a time.** `setUser()` resets the session at once, and a
  restore still reading the previous user's snapshot hydrates nothing when it lands. A write made
  while a switch is in progress waits for it and is queued for the user switched to; if the user
  changes again before that, `mutate()` throws instead of queuing it for someone else. The previous
  user's snapshot is written from their state as it was at the switch, and never from a session
  whose own snapshot was not read yet.
- **Switching needs no reload.** `local.setUser(id)` (or `useSyncStatus().setUser(id)`) writes the
  previous user's snapshot and leaves it on disk, stops delivery (an attempt in flight is aborted
  and later recovered with `replayOnly`), drops their local writes and **every record** from memory
  (`Cache.clearData()`: mounted components stay subscribed and refetch), and restores the next
  user's snapshot, replaying their pending writes. Signing back in as the first user delivers theirs.
- **Nothing in flight crosses the switch.** A query, a page, a `@defer` patch, a mutation or a
  subscription payload that was requested for the previous user and answers after the switch is
  dropped, and its request settles without an error; the client aborts its requests in flight, and
  open subscriptions restart, so the transport sends them again with the credentials it carries now
  (spec §6, "The data epoch").

```ts
await local.setUser(null); // sign-out: the previous user's queue waits on disk
await local.setUser("user-42"); // sign-in: their snapshot paints, their queue drains
```

Without `user`, the store keeps the one unattributed snapshot under `key`, as before.

**A snapshot that cannot be read.** When the adapter fails to read the current snapshot (or a read
does not settle within 10 seconds), the store writes nothing to that key, because it would overwrite
data it never saw: `status.error` is the `storage` error, the read is retried on the transport's
backoff, and a write made meanwhile is shown, queued in memory and delivered while online
(`status.durable` is `false`). The read that succeeds merges what is still queued into the stored
queue and writes the result. `mutate()` therefore never waits on a
read for longer than the timeout.

**The variables a queued write is sent with.** The queue stores a write's variables as the caller
passed them, and every send and every cache write (the optimistic layer and the confirmed payload)
marshals them the way the client's own `mutate` does: the operation's defaults apply, the stand-in
variables of fragment defaults are filled, and only the variables the operation declares are sent.
Marshalling at each use, not when the write is queued, covers writes an earlier release queued too.
`useIdempotency` fingerprints the variables the operation declares, each one's value or else its
default, so a first attempt an earlier release sent with raw variables and a retry sent today agree.
A receipt an earlier server version stored is still replayed when its fingerprint covers the raw
variables, or the declared variables without the ones equal to their default (what an earlier client
sent when it relied on a default); dropping a value equal to its default does not change what runs,
so neither can match a different mutation. One case is left uncovered: an earlier client that also
sent variables the operation does not declare, retried after both the client and the server were
upgraded, gets `IDEMPOTENCY_KEY_REUSED` and the write is parked.

**Rotating build-time cached data without losing the queue (`local: { scope }`).** When an app
answers some documents from bundled build-time data (or deploys new content without changing the
GraphQL schema or cache keys), pass a build or content identifier in `local: { scope }`:

```ts
const flamme = createFlamme({
  fetch: transport,
  keys: cacheKeys,
  local: { scope: contentVersion },
});
```

The `scope` string is stored in the local snapshot header. On reload, if `local.scope` changed while
the schema and key configuration stayed compatible, `restore()` discards the previous build's cached
records so the new build's data is never shadowed, re-derives the pending queue's optimistic layers,
persists the clean snapshot under the new scope, and replays the pending mutations normally once
online. If the schema or key configuration also changed, the incompatible cache is discarded and the
queued mutations are parked for inspection instead.

**A snapshot from an incompatible schema or key scope.** Every serialized cache carries a `scope`
header derived from the snapshot format and key configuration (or overridden via `createClient({ scope })`
/ `createFlamme({ scope })`). When `restore()` loads a stored snapshot whose cache scope no longer
matches (`SnapshotScopeMismatchError`, `FLM4022`), `@flamme-graphql/local` discards the incompatible cache
half so stale record ids or field keys never enter the cache, reports a `storage` error, and **keeps
every queued mutation as a parked entry** instead of dropping the user's work. Parked entries are
held out of automatic replay until the app inspects `local.queue` and calls `retry()` or
`discard(id)`.

**A snapshot from before format 2.** The stored envelope is version 2, and its cache half uses the
cache's snapshot format 2 (enum values in field keys are spelled as JSON strings). A version-1
envelope is still read: its cache half is discarded, because today's cache would miss every such key,
and its queue, confirmations and drain time are kept, so no queued write is lost. Each queued write
keeps the artifact it was queued with, the one its replay sends, with the enum literals in its field
keys re-spelled the version-2 way (`name(format: Slug)` becomes `name(format: "Slug")`), so the replay's
optimistic layer and its confirmed payload land under the keys today's readers resolve, even when the
mutation's document has changed since. The restore reports
the discarded cache as a `storage` error, and the next persist writes the envelope as version 2. This
holds for the plain key and for every per-user key, so a version-1 unscoped queue still counts in
`status.unscopedPending` and can be adopted.

**A queue from before users.** When an app adds `user`, entries an earlier version queued under the
plain `key` are not delivered and not moved: only the app knows whose they are. The store counts
them in `status.unscopedPending`, and `local.adoptUnscoped()` moves them into the signed-in user's
queue, keeping each entry's id (so a receipt the server already holds still answers it once). It
removes only the entries it adopted from the plain key, under that key's storage lock, so an older
tab still running without `user` keeps what it queues meanwhile; without Web Locks a write that lands
between its last read and its write is dropped from storage, and that tab writes it again with its
next persist:

```ts
if (local.status.unscopedPending > 0 && userWroteThemOnThisDevice) {
  await local.adoptUnscoped();
}
```

## Limitations

- **One store per client, one client per app.** `connect()` refuses a second client, and the queue is
  per browser profile, not per tab.
- **A queued artifact replays the document it was queued with.** A schema change to a mutation's
  selection does not invalidate a queued entry, because the artifact is persisted verbatim. Discard
  the queue (`local.queue` plus `discard()`) after a migration when that matters.
- **The adapter is string-based.** A large cache costs a JSON round trip on every persist; use
  IndexedDB (the default) rather than `localStorage`, whose 5 MB ceiling a large normalized cache
  reaches.
- **No background sync.** Replay happens while the page is alive.
- **An adapter failure keeps the app working in memory.** A failed read or write is reported as a
  `storage` error, and the store keeps serving the cache it has. A queued write is still delivered
  while online (its idempotency key keeps the server from running it twice), but until a write
  succeeds `status.durable` is `false`: a crash or a reload loses what never reached the adapter.
  The store retries the write on the transport's backoff, and `status.error` stays the `storage`
  error until a write succeeds.
- **A store without `user` is one queue for whoever signs in.** Give it the user
  ([Users](#users)) in any app where more than one person can sign in on a device.
