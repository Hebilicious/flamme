# `@flamme/local` — local-first support for a Flamme app

Implementation report for the new package `packages/local` (published as `@flamme/local`), plus the
exact diff plan that makes `apps/pokedex` the local-first example, and the full content of the
`docs/local-first.md` page another agent owns.

Written against `slice/contracts` with `apps/pokedex`, `packages/core` and `packages/router` being
migrated by other agents at the same time. Nothing under `apps/**`, `docs/**`, `spec/**`,
`packages/core`, `packages/runtime`, `packages/router`, `packages/vue`, `packages/vite` or
`packages/cli` was modified. The only files outside `packages/local/**` are the three wiring files a
new package needs: `tsconfig.base.json` (two `paths` entries), `vitest.config.ts` (one project, two
aliases) and `pnpm-lock.yaml` (via `pnpm install`).

## 1. Architecture

One invariant carries the whole design:

> **The serialized cache is the confirmed state; the queue is the local intent.**

A local mutation writes into an optimistic layer and is queued. `Cache.serialize()` is base-layer
only (§6.10 rule 6), so it never contains a local write; on hydration the layers are **re-derived**
from the queue. An optimistic payload therefore cannot be applied twice, and a reload cannot
resurrect a write the user discarded.

```
                 mutate(artifact, { variables, optimistic })
                                  │
        ┌─────────────────────────┴──────────────────────────┐
        │ 1. push the entry on the durable queue             │
        │ 2. write the optimistic payload into a fresh layer │  ← visible immediately
        │ 3. persist { cache: client.serialize(), queue }     │  ← one adapter record
        │ 4. flush() when online                             │
        └─────────────────────────┬──────────────────────────┘
                                  │
        confirmed ── write the server payload into the base layer, drop the entry, rebuild layers
        parked    ── a GraphQL error (or a 4xx, or `maxAttempts` spent): stop, surface, wait for the app
        retry     ── a transport failure: keep the entry, back off, keep the local write visible
```

Files (all under `packages/local/`):

| File | Responsibility |
| --- | --- |
| `src/types.ts` | the public types: `LocalFirst`, `LocalStatus`, `LocalError`, `StoredMutation`, `LocalSnapshot`, `LocalEvent`, adapter and option shapes |
| `src/adapter.ts` | the persistence boundary: `memoryAdapter`, `localStorageAdapter`, `indexedDBAdapter`, `browserAdapter`, and the structural IDB interfaces that make a fake injectable without an assertion |
| `src/snapshot.ts` | the envelope codec: `encodeSnapshot`, `decodeSnapshot`, per-entry validation, `SNAPSHOT_VERSION` |
| `src/store.ts` | `createLocalFirst`: the queue, the layer stack, delivery, backoff, parking, persistence, the pipeline plugin and the browser wiring |
| `src/internal.ts` | module-private helpers (`isRecord`, `recordsOf`, `dropLayer`, `notifyRecords`, `describeError`) |
| `src/index.ts` | the framework-agnostic entry point (imports `@flamme/runtime`, never `vue`) |
| `src/vue.ts` | `@flamme/local/vue`: `localFirstPlugin`, `useLocalFirst`, `LOCAL_KEY` |

Layer mechanics worth knowing:

* **One layer per pending entry**, in queue order, so a queue of local writes reads exactly as the
  sequence that produced it.
* The stack is **rebuilt** whenever the queue changes. `InMemoryStorage` resolves and drops layers in
  LIFO order only, so the rebuild drops every local layer top-first and re-creates them; that is also
  why a foreign optimistic layer above the store's is reported as a `stack` error rather than
  corrupting the stack (test: `offline-mutation.test.ts` → "reports a rebuild blocked by another
  optimistic layer").
* The rebuild deliberately does **not** go through `Cache.clearLayer`, which marks a layer's fields
  stale. A queued local write is not an invalidation: going through `clearLayer` would turn every
  enqueue into a `CacheOrNetwork` refetch. It uses `cache.storage.removeLayer` +
  `cache.stale.dropLayer` and then notifies the vanished records through
  `cache.subscriptions.keysForRecords`/`markDirty`.
* A confirmation writes the server payload with `writeDocument` into the **base** layer and then
  drops the entry's layer, which is the documented conflict resolution (below).

## 2. Persistence format and the adapter boundary

**The existing payload was enough.** `Cache.serialize()` already carries the records, the links, the
lists with their membership, the page cache (`pages`) and `fetchedAt`, and `Cache.hydrate()` restores
all of it. What it omits is the open optimistic layers, and that omission is deliberate and correct
(§6.10 rule 6: a layer may hold record ids that are not on the wire). Rather than extend the wire
format with layer data, the layer stack is a *function of the queue*, which is strictly better: a
layer that cannot be named by a queue entry could never be replayed anyway. No runtime change was
needed for persistence, and none was made.

One record per store, written under `DEFAULT_KEY` (`'flamme.local.v1'`):

```ts
interface LocalSnapshot {
  readonly v: 1;                              // envelope version; a mismatch is reported and ignored
  readonly cache: SerializedCache;            // client.serialize() verbatim
  readonly queue: readonly StoredMutation[];  // oldest first
  readonly lastSyncedAt: number | null;
}

interface StoredMutation {
  readonly id: string;                        // `${now}-${sequence}-${artifact.name}`
  readonly artifact: Artifact<'mutation'>;   // stored verbatim: an artifact is plain JSON data
  readonly variables: Variables;
  readonly optimistic?: Variables;            // absent when the caller supplied none
  readonly createdAt: number;
  readonly attempts: number;                  // survives a reload, so backoff keeps growing
}
```

Storing the artifact itself is what makes replay survive a reload with **no app-side registry**: a
generated artifact is plain data (`name`, `kind`, `hash`, `raw`, `rootType`, `selection`,
`stripVariables`, `pluginData`), so a queued `ToggleFavorite` replays on a route that never imports
the document. `decodeSnapshot` validates the envelope version and each entry's replayable shape
(`kind === 'mutation'`, string `name`/`hash`/`raw`, object `selection`, object `variables`), drops
unreadable entries and reports how many; the cache half is validated by `Cache.hydrate` itself,
which refuses a malformed payload with `SnapshotVersionMismatchError` (FLM4005) without touching the
cache. A refused or unreadable snapshot is reported as a `storage` error and the app boots empty.

The **adapter boundary** is a three-method string store:

```ts
interface LocalAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
```

* `memoryAdapter(initial?)` — the test adapter and the last-resort fallback.
* `localStorageAdapter({ storage? })` — synchronous under the hood; throws when there is no storage.
* `indexedDBAdapter({ database?, store?, factory? })` — one database, one object store; `set` resolves
  after the transaction *completes*, so `persist()` resolving means the snapshot is committed. Its
  `factory` is a **structural** interface (`IndexedDBFactoryLike`: `open` plus the request, database,
  transaction and store shapes), so a test fake satisfies it with no assertion while the DOM's own
  types satisfy it unchanged.
* `browserAdapter({ ... })` — IndexedDB, then `localStorage` (probed inside a `try`, so Safari's
  private mode falls through), then memory. This is the default when no adapter is given.

Adapter failures never break the app: a failing read or write becomes a `LocalError` of kind
`storage`, the store keeps working in memory, and the queue is unaffected (tests:
`persistence.test.ts` → "reports a failed adapter read/write").

## 3. The queue and the replay rules

`flush()` walks the queue from the head, one entry at a time, and cannot be re-entered (`syncing`).
Nothing is sent while the head is parked, so entry *N+1* never reaches the server before entry *N*.

| Outcome of one attempt | Classification | Queue's reaction |
| --- | --- | --- |
| `data` present (with or without `errors`) | **confirmed** | payload written into the base layer, entry dropped, layers rebuilt, `lastSyncedAt` set when the queue empties; a partial success (`data` + `errors`) still reports the errors on the `error` event, without parking |
| `errors`, no `data` | **parked** (`graphql`) | the entry stays queued, the pass stops, `status.error` is set, a `parked` event fires; no timer, no retry until `retry()` or `discard()` |
| no `data`, no `errors` | **parked** (`graphql`) | a response that confirms nothing cannot be confirmed; same as above |
| transport rejects (not an abort) | **retry** (`transport`) | `attempts` grows, a retry is scheduled with `min(maxDelay, initial × factor^(attempts-1))` (defaults 1000 ms, 30 000 ms, ×2), the pass stops, the local write stays visible |
| a 4xx `HttpError` | **parked** (`transport`) | the request itself is wrong: retrying cannot change the answer, so it parks with the status |
| a `GraphQLHttpError` | **parked** (`graphql`) | the transport saw a GraphQL-error body |
| abort (dispose) | — | the pass ends, nothing is recorded |

Rules that matter in practice:

* **A GraphQL error is never retried automatically.** `retry()` clears the parked set and the backoff
  and flushes; `discard(id)` drops the entry and undoes its local write. A later `mutate()` while an
  earlier entry is parked appends to the queue and returns `queued` without re-sending the parked
  entry (test: "parks a GraphQL error, reports it, and never loops" counts the transport calls).
* **A transport failure is retryable with backoff**, bounded by `maxAttempts` (default `Infinity`);
  when the bound is spent the entry parks with `gave up after N attempts`. Reconnecting (`online`
  event, or a live `online()` source turning true, or `flush()`) cancels the pending timer and
  replays immediately.
* **Persistence is coalesced** but eager: `schedulePersist()` (used by the pipeline plugin and by
  `pagehide`/`freeze`/hidden) collapses a burst into one microtask, `mutate()`/`discard()`/`retry()`
  await their own write, and writes are serialised through one promise chain. The JSON is encoded
  before the write is queued, so a later queue change cannot leak into the snapshot a call promised.
* **Ordering is strict FIFO.** A queue of two renames replays in order and the second server answer
  wins; a parked head blocks everything behind it (documented, and covered by a test).
* **A queued mutation that fails with a GraphQL error is surfaced three ways**: `status.error`
  (`{ kind, mutationId, message, errors, status, at }`), a `parked` event, and the `mutate()` return
  value (`{ status: 'parked', id, error }`).
* APQ is honoured: a replay sends the same `persistedQuery` marker the runtime's `fetchPlugin` sends,
  retries once with the document on `PersistedQueryNotFound` (test: "retries an APQ miss once with the
  document").

## 4. Conflict policy, and what it does not cover

**Policy: last write wins per field, with the server authoritative once it answers, and the local
intent authoritative until then.**

* While an entry is pending, the local layer is above the base, so the app renders the local value
  even if a confirmed write from elsewhere lands on the same record (test: "reports the remote value
  after a rebase, and keeps the local intent in the queue").
* When the response arrives, its payload is written into the base layer and the entry's layer is
  dropped. If the response disagrees with the optimistic payload for a field, **the response wins**
  and the local guess disappears (test: "lets the server value win when the response disagrees with
  the local write").
* A field the response does not mention falls back to whatever the base layer holds: the local value
  is dropped, and an absent base value becomes absent (test: "keeps a field the response does not
  mention on its base value"). That is a field-level "the server did not confirm my write, so it did
  not happen", not a merge.
* Two queued writes on one field replay in order and the later response wins (test: "applies the
  response of each queued mutation in order, so the last one wins").

Not covered, deliberately:

* **No concurrency control.** No version, ETag or timestamp is sent, so a remote edit that lands
  between the local write and its replay is overwritten by the replay (test: "does not cover a
  concurrent remote edit to the field being replayed"). Detecting it needs a server-side compare (an
  `updatedAt` on the record, or a mutation that fails on a stale version) plus an app policy; Flamme
  has no version field today.
* **No merge of concurrent writes to different fields of one record.** A response payload only writes
  the fields it carries, so an unmentioned field reverts to base even if another client just changed
  it. True three-way merging needs a base snapshot per pending entry, which this package does not
  keep.
* **No rejection-based resolution the app cannot reach.** A parked entry is resolved by `retry()` or
  `discard()`; there is no API to rewrite an entry's optimistic payload before replaying it.
* **`discard()` after a partial server effect.** Discarding a parked entry removes the local write;
  if the server actually applied part of the mutation (a partial success is confirmed, not parked),
  there is nothing to undo. Discarding is only safe for an entry the server rejected.
* **No tombstone/delete conflict handling beyond the cache's own delete semantics.**
* **A parked queue is global, not per document.** One rejected mutation blocks every later mutation
  until the app resolves it. That is the honest reading of "replay in order"; a per-record queue would
  need a dependency graph the app would have to declare.

## 5. The reactive status API

`LocalFirst.status` is an immutable snapshot of five fields, replaced (never mutated) on every change:

```ts
interface LocalStatus {
  readonly online: boolean;          // an online/offline event, else the live online() source
  readonly pending: number;          // entries the server has not confirmed
  readonly syncing: boolean;         // a delivery pass is running
  readonly lastSyncedAt: number | null; // the clock reading of the last full drain
  readonly error: LocalError | null; // the failure that stopped the queue
}
```

`LocalFirst` also exposes `queue`, `mutate`, `flush`, `retry`, `discard`, `hydrate`, `persist`,
`schedulePersist`, `subscribe` and `dispose`. `subscribe(listener)` delivers a **discriminated union**
(`{ type: 'change' | 'queued' | 'confirmed' | 'parked' | 'error' | 'synced'; payload }`), so a
listener narrows by `event.type` with no assertion. A listener that throws is isolated and recorded
on the status (`N local-first listeners threw while handling "…"`); it never stops the queue.

In Vue, `@flamme/local/vue` exports `useLocalFirst()`, which returns the five fields as
`ComputedRef`s plus `status`, `queue` and the four actions, driven by one store subscription that the
component's effect scope disposes:

```vue
<script setup lang="ts">
const { online, pending, syncing, lastSyncedAt, error, mutate, retry } = useLocalFirst()
</script>

<template>
  <p v-if="!online || pending > 0" data-testid="sync-status">
    {{ online ? `${pending} pending` : 'offline' }}
  </p>
</template>
```

The composable requires a store provided by `app.use(localFirstPlugin(local))` and throws with an
actionable message otherwise.

## 6. The wiring API, and why the entries are split

```ts
// main.ts — the whole wiring
const local = createLocalFirst({ adapter: indexedDBAdapter() })   // or browserAdapter()
const client = createClient({ fetch, keys, defaultKeys, plugins: [local.plugin] })
local.connect(client)
await local.hydrate()                       // before the first render
app.use(localFirstPlugin(local))
```

The one-liner form is also supported when the pipeline plugin is not wanted:

```ts
const client = createClient({ fetch, keys })
const local = createLocalFirst({ client })
await local.hydrate()
```

`createLocalFirst({ client })` persists on every queue change, on `pagehide`/`freeze`/a hidden tab and
on an explicit `persist()`. Adding `local.plugin` to the client's plugin list also persists after
**every request** (`end` stage), which is what keeps a query result durable without waiting for the
page to be hidden. The two-phase shape exists because `createFlamme({ client })` ignores its
`plugins` option (plugins are only forwarded when the factory builds the client), so an app that
wants the plugin must create the store before the client and bind it with `connect(client)`.

`parent`/rendering is untouched: `@flamme/local` imports `@flamme/runtime` only, and the composable
lives in the separate `./vue` entry point, where `vue` is an **optional peer**
(`peerDependenciesMeta.vue.optional`). An app that never renders a sync status never loads Vue through
this package, and `packages/local/src/index.ts` has no `vue` import at all (asserted by
`exports.test.ts`). The package needs no router change: the convention's generated routes and
`usePageQuery()` are what the fixture exercises.

## 7. Tests, and the proof each one carries

`moon run local:test` → **90 tests, 9 files, all passing**; coverage 97.59 % lines, 89.75 % branches,
96.22 % functions, 97.43 % statements over `packages/local/src/**` (gate 90/85/90/90). `src/index.ts`
and `src/types.ts` report 0 % because they are pure barrels of re-exports and type declarations.

| File | Tests | Proof |
| --- | --- | --- |
| `test/adapter.test.ts` | 15 | every adapter round-trips; `browserAdapter` prefers IDB, falls back to `localStorage`, then memory, including a throwing `localStorage`; the IDB adapter reports an open failure, a blocked upgrade, a transaction failure and a non-string value, through a **fake IndexedDB built on the structural factory interface** |
| `test/persistence.test.ts` | 15 | the codec round-trips and refuses bad JSON, a wrong version, a missing cache and unreadable entries; `persist()` writes `{confirmed cache, queue}`; `hydrate()` restores the cache and **re-derives the queued local write**; an unreadable snapshot and a runtime-refused cache payload are reported and the app boots empty; failed adapter reads/writes are reported and do not stop the queue |
| `test/offline-mutation.test.ts` | 9 | a write while offline is visible immediately, queued, durable and survives a `discard()`; the `@list` membership moves with it; a mutation with no optimistic payload still queues; the local write does **not** mark fields stale (a `CacheOrNetwork` read stays a cache hit with no request); a rebuild blocked by a foreign optimistic layer is reported as a `stack` error |
| `test/replay.test.ts` | 16 | ordering and drain; exponential backoff with a fake scheduler (50/100/200 ms); parking on `maxAttempts`, on a GraphQL error, on a 4xx and on a `GraphQLHttpError`; **no loop** (later flushes and later mutations do not re-send a parked entry); `retry()` re-sends exactly once; `discard()` unblocks the queue; a partial success is applied *and* reported; an APQ miss is retried with the document; `attempts` is persisted |
| `test/conflict.test.ts` | 5 | the server wins on disagreement; an unmentioned field reverts to base; ordered replays let the last response win; a confirmed remote write does not displace a pending local intent; the uncovered concurrent-edit case is stated as a test |
| `test/status.test.ts` | 16 | every status transition (`pending` 1→1→0→0, `syncing` false→true→true→false, fresh objects, no publish when nothing changed); the full event stream order; unsubscribe; a throwing listener; the browser wiring (`online`/`offline`, `pagehide`, `freeze`, hidden tab, no-op without a client); persistence after a request only when the plugin is installed; the two-phase wiring's errors |
| `test/vue.test.ts` | 7 | `useLocalFirst()` reactive fields as a component renders them, the four actions, the scope-disposed subscription, the no-scope path, mounting against a persisted store |
| `test/exports.test.ts` | 4 | the exact public surface of both entries, and that the framework-agnostic entry carries no Vue binding |
| `test/demo.test.ts` | 3 | **the acceptance fixture**, below |

The demo fixture (`test/fixture/**`, 1009 lines) is a miniature Pokédex built out of real parts:
`createClient` with a recording transport that has real server state and an `online` switch, a
generated-shaped `FlammeRoute[]` installed through `setGeneratedRoutes`, `createFlammeRouter` with a
memory history (`createPageLoader` with `{ variable: 'id', param: 'id', coercion: 'int' }`), a shell
component with the favourites bar (`useQuery`), a page component using `usePageQuery()` with no
argument and `useLocalFirst()`, a memory adapter, and hand-written artifacts shaped exactly like the
compiler's output (`species(id: $id, delay: 500)`, `toggleFavorite`, the `FavoriteSpecies` toggle
operation). The three tests prove:

1. **A warm cache paints with no request.** Load, `persist()`, unmount; a second app hydrates before
   mounting and issues **zero** transport calls for the route's loader and the bar.
2. **An offline favourite is visible, queued and survives a reload.** The star and the bar both move
   from the optimistic layer with no request; the queue holds the entry and the adapter holds the
   snapshot; a third app hydrates offline and paints the queued favourite with **zero** requests; on
   reconnect the only request of the whole reload is the replayed `ToggleFavorite`, the queue drains,
   `lastSyncedAt` is set, the server's state agrees, and the local and confirmed values match.
3. **A persisted queue replays on the next load** without the app touching the store: hydration
   itself drives the replay when the host is online.

## 8. The exact diff plan for `apps/pokedex`

`apps/pokedex` is being migrated by another agent, so this is a plan, not a patch. Five files, no
route-table change, no document change, no test change required.

**1. `apps/pokedex/package.json`** — one dependency:

```diff
   "dependencies": {
     "@flamme/core": "workspace:*",
+    "@flamme/local": "workspace:*",
     "@flamme/router": "workspace:*",
```

Then `pnpm install` (the lockfile must record the workspace link).

**2. `apps/pokedex/src/client.ts`** — build the store first so its plugin is in the client's plugin
list, then bind it; return it on the container:

```diff
+import { browserAdapter, createLocalFirst, type LocalAdapter, type LocalFirst } from '@flamme/local';
 import { createFlamme, type FlammeApp } from '@flamme/vue';

 export interface AppClientOptions {
   readonly fetch?: TransportFn;
   readonly hydrate?: SerializedCache;
+  /** Where the durable snapshot lives. Default IndexedDB, then localStorage, then memory. */
+  readonly adapter?: LocalAdapter;
 }

-export function createAppClient(options: AppClientOptions = {}): FlammeApp {
-  return createFlamme({
-    fetch: options.fetch ?? transport,
-    keys: cacheKeys,
-    defaultKeys,
-    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
-  });
-}
+export interface AppClient extends FlammeApp {
+  readonly local: LocalFirst;
+}
+
+export function createAppClient(options: AppClientOptions = {}): AppClient {
+  // the store exists first so `local.plugin` can persist after every request
+  const local = createLocalFirst({
+    adapter: options.adapter ?? browserAdapter(),
+    key: 'pokedex.local.v1',
+  });
+  const flamme = createFlamme({
+    fetch: options.fetch ?? transport,
+    keys: cacheKeys,
+    defaultKeys,
+    plugins: [local.plugin],
+    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
+  });
+  local.connect(flamme.client);
+  return { ...flamme, local };
+}
```

**3. `apps/pokedex/src/main.ts`** — hydrate before the router mounts, install the plugin:

```diff
+import { localFirstPlugin } from '@flamme/local/vue';
 import { DataLoaderPlugin } from '@flamme/router';
@@
 async function start(): Promise<void> {
   const flamme = createAppClient();
+  // the cache and the queue have to exist before the first component renders, and before the
+  // router's loaders run: a warm load must not send a request
+  await flamme.local.hydrate();
   const { router, dataLoader } = await createAppRouter({
     client: flamme.client,
     history: createWebHistory(),
   });
   const app = createApp(App);
 
   app.use(flamme.plugin);
+  app.use(localFirstPlugin(flamme.local));
   app.use(DataLoaderPlugin, dataLoader());
   app.use(router);
```

**4. `apps/pokedex/src/pages/[[id]].vue`** — the star writes locally; the status renders:

```diff
-import { isLoaded, useMutation } from '@flamme/vue';
+import { useLocalFirst } from '@flamme/local/vue';
+import { isLoaded } from '@flamme/vue';
@@
-const { mutate, pending } = useMutation(toggleFavoriteDocument);
+const local = useLocalFirst();
+const mutationPending = shallowRef(false);
 const mutationError = shallowRef<string | null>(null);
@@
 async function toggleFavorite(): Promise<void> {
   const current = species.value;
   if (current === null) {
     return;
   }
   mutationError.value = null;
+  mutationPending.value = true;
   try {
-    await mutate({
+    // the optimistic payload is the local write: it is visible immediately, queued durably and
+    // replayed when connectivity returns, with no extra plumbing
+    const outcome = await local.mutate(toggleFavoriteDocument, {
       variables: { id: current.id },
       optimistic: {
         toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
       },
     });
-  } catch (error) {
-    mutationError.value =
-      error instanceof Error ? error.message : 'the favourite could not be saved';
+    if (outcome.status === 'parked') {
+      mutationError.value = outcome.error.message;
+    }
+  } finally {
+    mutationPending.value = false;
   }
 }
```

Template: pass `:favorite-pending="mutationPending"` instead of `pending`, and add the banner next to
the existing warning rows:

```diff
+    <p v-if="!local.online.value || local.pending.value > 0" class="local-status" data-testid="sync-status">
+      {{ local.online.value ? `${local.pending.value} change(s) waiting to sync` : 'Offline — changes are saved locally' }}
+    </p>
```

The favourites bar (`src/components/FavoritesContainer.vue`) needs **no change**: the mutation's
`...FavoriteSpecies_toggle` operation is applied to the optimistic layer, so the bar re-renders from
the cache the moment the star moves, online or offline. That is already its behaviour with
`useMutation`; it keeps working because the layer is a cache layer like any other.

**5. Optional, for the app's own test suite** (owned by the same agent): one test file that mounts the
app with a `memoryAdapter()` and a switchable transport and asserts the four acceptance behaviours
(cache-hit first paint, offline toggle, reload mid-queue, reconnect and drain). `packages/local`'s
`test/demo.test.ts` is the working template for it.

Ordering note that matters for the diff: `await local.hydrate()` must run **before** `app.mount`, and
it is also what makes the offline first paint possible. Hydration is safe to call twice (it replaces
the base and rebuilds the queue's layers).

## 9. `docs/local-first.md` (full page content)

````markdown
---
title: "Local-first apps"
---

# Local-first apps

A local-first app answers from the device, not from the network: a reload paints from a durable cache,
a mutation is visible immediately and survives a reload, and the server catches up when it can.
`@flamme/local` adds that to a Flamme app without changing the routing convention or the document
syntax.

```bash
pnpm add @flamme/local
```

## Wiring

Three lines, all of them `main.ts`:

```ts
import { browserAdapter, createLocalFirst } from '@flamme/local'
import { localFirstPlugin } from '@flamme/local/vue'
import { createClient } from '@flamme/runtime'
import { createApp } from 'vue'

const local = createLocalFirst({ adapter: browserAdapter() })
const client = createClient({ fetch, keys, defaultKeys, plugins: [local.plugin] })
local.connect(client)
await local.hydrate()                       // before the first render

const app = createApp(App)
app.use(localFirstPlugin(local))
app.use(router)
app.mount('#app')
```

`browserAdapter()` is IndexedDB, then `localStorage`, then memory. Pass `indexedDBAdapter()`,
`localStorageAdapter()` or `memoryAdapter()` to be explicit; a test passes `memoryAdapter()`.

The store exists before the client so that `local.plugin` can sit in the client's plugin list, which
is what persists after every request. If the pipeline plugin is not wanted, the one-line form works
too and persists on every queue change, on `pagehide` and on an explicit call:

```ts
const client = createClient({ fetch, keys })
const local = createLocalFirst({ client })
await local.hydrate()
```

## Writing locally

`local.mutate()` is the whole API. It writes the optimistic payload into a cache layer, queues the
mutation durably, and delivers it when it is the queue's turn:

```ts
const local = useLocalFirst()

await local.mutate(toggleFavoriteDocument, {
  variables: { id: current.id },
  optimistic: { toggleFavorite: { species: { id: current.id, favorite: !current.favorite } } },
})
```

The write is visible to every reader immediately, including through a route loader's cache hit, and it
is still there after a reload. `mutate()` resolves with a typed outcome:

| Outcome | Meaning |
| --- | --- |
| `{ status: 'confirmed', id, data }` | the server answered during this call, and its payload is in the cache |
| `{ status: 'queued', id }` | it is queued (offline, or an earlier entry is still pending) and visible locally |
| `{ status: 'parked', id, error }` | the server rejected it; it stays queued until `retry()` or `discard(id)` |

A mutation without an `optimistic` payload is still queued durably, but nothing changes locally until
the server answers. That is useful for a create whose identifier only the server knows, and it is why
the payload is optional rather than required.

## Sync status

`useLocalFirst()` returns the five fields a sync UI needs, all reactive:

```vue
<script setup lang="ts">
const { online, pending, syncing, lastSyncedAt, error, mutate, retry } = useLocalFirst()
</script>

<template>
  <p v-if="!online || pending > 0" data-testid="sync-status">
    {{ online ? `${pending} change(s) waiting to sync` : 'Offline — changes are saved locally' }}
  </p>
  <p v-if="error" class="warning">
    {{ error.message }}
    <button @click="retry()">Retry</button>
  </p>
</template>
```

Without Vue, `local.status` is the same object and `local.subscribe(listener)` delivers every change:

```ts
const off = local.subscribe((event) => {
  if (event.type === 'parked') console.warn(event.payload.error)
})
```

The event types are `change`, `queued`, `confirmed`, `parked`, `error` and `synced`.

## Queue rules

The queue replays strictly in order, one entry at a time. Nothing behind a parked entry is sent, so a
later mutation can never reach the server before an earlier one.

* **A GraphQL error parks the entry.** It is never retried automatically; `status.error` and the
  `parked` event carry the response's errors, and the app decides: `retry()` clears the failure and
  replays, `discard(id)` drops the entry and undoes its local write.
* **A transport failure retries with exponential backoff** (1 s, 2 s, 4 s, … capped at 30 s; configure
  with `retry: { initialDelayMs, maxDelayMs, factor }`). `maxAttempts` bounds it; when the bound is
  spent the entry parks like a GraphQL error. A 4xx parks immediately, because retrying cannot change
  the answer. An `online` event replays at once.
* **Every attempt is persisted**, so a reload keeps backing off instead of starting a hot loop.
* **One failure stops the queue, not one document.** A parked entry blocks the mutations queued behind
  it until the app resolves it. That is what keeps the replay order meaningful.

## Conflicts

The policy is **last write wins per field, with the server authoritative once it answers**:

* while an entry is pending, the local value is what the app renders, even if a confirmed write from
  elsewhere lands on the same record;
* when the response arrives, its payload is written into the base layer and the local guess is
  dropped, so a disagreement resolves to the server's value;
* a field the response does not mention reverts to what the confirmed cache holds (absent if the base
  has nothing there).

What this does not cover, and what to do instead:

| Case | Today | What it needs |
| --- | --- | --- |
| A remote edit lands between the local write and its replay | the replay overwrites it | a version/`updatedAt` on the record and a mutation that refuses a stale one |
| Two clients edit different fields of one record | the response's fields win; the others revert to base | a three-way merge against the base each entry was written from |
| A rejected mutation the app wants to edit rather than drop | `retry()` re-sends it unchanged, `discard(id)` drops it | an API to rewrite an entry's payload before replaying |
| Deleting a record while a write to it is queued | the cache's own delete semantics | a tombstone-aware queue |

If the app must not lose a remote edit, have the server reject a stale write (a version check) and let
it park: a parked entry is surfaced, keeps its local value visible, and waits for the app.

## What is durable, and when

`local.persist()` writes one record: the **confirmed** cache (`client.serialize()`, so records, links,
lists, the pagination cache and the snapshot timestamp) plus the **pending** queue. Local writes are
never in the cache half; they are re-derived from the queue on `hydrate()`, which is why a reload can
neither lose a queued write nor apply one twice.

Writes happen after every queue change and every confirmation, after every request when `local.plugin`
is installed, on `pagehide`, on `freeze` and when the tab becomes hidden. Call `local.persist()`
yourself if you want a query result durable sooner.

## Limitations

* **One store per client, one client per app.** The queue is per browser profile, not per tab.
* **A schema change to a mutation's selection does not invalidate a queued entry.** A queued artifact
  is persisted verbatim; if the document changes shape while an entry is queued, the entry still
  replays the old document. Discard the queue (`local.queue` plus `discard()`) after a migration if
  that matters.
* **The adapter is string-based.** A very large cache costs a JSON round trip on every persist; use
  IndexedDB (the default) rather than `localStorage`, whose 5 MB ceiling a large normalized cache will
  reach.
* **No cross-tab coordination.** Two tabs share the adapter and the last writer wins.
* **No background sync.** Replay happens while the page is alive.
````

## 10. Gate results

`moon run local:lint local:typecheck local:test local:build --concurrency 1 --force` (final run,
pasted in full apart from the repeated `▮▮▮▮` prefixes):

```text
▮▮▮▮ local:build (35feefec)
▮▮▮▮ local:lint | Found 0 warnings and 0 errors.
▮▮▮▮ local:lint | Finished in 380ms on 22 files with 229 rules using 22 threads.
▮▮▮▮ local:test |  ✓ |local| packages/local/test/replay.test.ts (16 tests) 68ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/demo.test.ts (3 tests) 98ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/vue.test.ts (7 tests) 59ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/status.test.ts (16 tests) 63ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/persistence.test.ts (15 tests) 48ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/conflict.test.ts (5 tests) 38ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/offline-mutation.test.ts (9 tests) 53ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/adapter.test.ts (15 tests) 16ms
▮▮▮▮ local:test |  ✓ |local| packages/local/test/exports.test.ts (4 tests) 9ms
▮▮▮▮ local:test |  Test Files  9 passed (9)
▮▮▮▮ local:test |       Tests  90 passed (90)
▮▮▮▮ local:test | Type Errors  no errors
▮▮▮▮ local:test | % Coverage report from v8
▮▮▮▮ local:test | -------------|---------|----------|---------|---------|-------------------------
▮▮▮▮ local:test | File         | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
▮▮▮▮ local:test | -------------|---------|----------|---------|---------|-------------------------
▮▮▮▮ local:test | All files    |   97.43 |    89.75 |   96.22 |   97.59 |
▮▮▮▮ local:test |  adapter.ts  |   97.26 |     82.5 |    93.1 |   98.55 | 179
▮▮▮▮ local:test |  index.ts    |       0 |        0 |       0 |       0 |
▮▮▮▮ local:test |  internal.ts |     100 |      100 |     100 |     100 |
▮▮▮▮ local:test |  snapshot.ts |   97.36 |    90.47 |     100 |   97.36 | 98
▮▮▮▮ local:test |  store.ts    |   97.13 |    90.32 |   96.29 |   97.07 |
▮▮▮▮ local:test |  types.ts    |       0 |        0 |       0 |       0 |
▮▮▮▮ local:test |  vue.ts      |     100 |      100 |     100 |     100 |
▮▮▮▮ local:typecheck (2s 942ms, 71f72be6)

Tasks: 4 completed
 Time: 10s 882ms
```

`moon run local:build` emits `dist/index.js`/`dist/index.d.ts` and `dist/vue.js`/`dist/vue.d.ts`,
which is what the package's `exports` map points at. `local:test` carries the same
90/90/85/90 thresholds as every other project (`packages/local/moon.yml` repeats them because
`coverage` is a root-only vitest option).

Repo-wide `moon run :lint :typecheck :test :build --concurrency 1 --force`. The command aborts at the
first failing task, and every failing task found was in another agent's in-flight work. Three runs,
about ten minutes apart:

| Run | Stopped at | The failure, verbatim from the log |
| --- | --- | --- |
| 13:29 | `effect:test` | `FAIL |effect| packages/effect/test/interruption.test.ts > interruption > aborts an in-flight incremental request when the stream is interrupted` / `AssertionError: expected [] to have a length of 1 but got +0`; 4 failed of 73 in that file, plus `TypeCheckError: Type '{ readonly transport: TransportFn; readonly aborts: unknown[] }' is missing … calls, entered` at `interruption.test.ts:49` |
| 13:34 | `vite:typecheck` | `../core/src/extract.ts(887,60): error TS2304: Cannot find name 'prepareFile'.` and six more in `packages/core/src` (`resolveScriptSource`, `unboundTagDiagnostic`, `toPosix`, `options`), i.e. another agent's mid-refactor `core` |
| 13:41 | `core:lint` | `Found 0 warnings and 3 errors.` — `eslint(no-unused-vars)` for `readFile`, `SfcParseError`, `SfcScriptBlock` in `packages/core/src/extract.ts` |

In the 13:34 run the tasks that ran before the abort include `local:build` ✓, `local:lint`
(`Found 0 warnings and 0 errors`) ✓ and `local:typecheck` ✓; the 13:29 run additionally reached
`effect:test` past `local`'s gates.

Because a single failing project stops the whole command, the meaningful repo-wide evidence is the
same four gates run **per project** at 13:31 (each with `--force --concurrency 1`, all in `/tmp/moon-*.log`):

| Project | Verdict | Note |
| --- | --- | --- |
| `runtime` | ✓ 4 tasks | untouched by this work; 85 files lint clean |
| `router` | ✓ 4 tasks | untouched |
| `vue` | ✓ 4 tasks | the 13:31 failure was transient: `Error: The coverage report directory "…/coverage/vue" is already in use by another Vitest process (pid 1042185)` from a concurrent run; the solo re-run passed |
| `vite` | ✓ 4 tasks | untouched |
| `cli` | ✓ 4 tasks | untouched |
| `effect` | ✓ 4 tasks | another agent's package; it failed at 13:29 and passed at 13:31 and 13:34 |
| `local` | ✓ 4 tasks | **this package** |
| `pokedex` | ✓ 12 tasks | includes `codegen`, `typecheck-server` and both builds at that moment |
| `core` | ✗ `core:test` | all 299 tests pass; `ERROR: Coverage for branches (84.76%) does not meet global threshold (85%)` over the other agent's in-flight `page-module.ts`/`contract.ts`. Not this package's code |

## 11. Findings the parent agent should act on

1. **A cold `@list` field reads as a complete empty list once the root record exists.**
   `readListField` (`packages/runtime/src/cache/read.ts`) reads membership from
   `ListManager.ids(name)`, which returns `[]` for a list that was never registered, and
   `readSelection` then reports `hasData: true` because `_ROOT_` exists. So a `CacheOrNetwork` read of
   `favorites @list(name: "FavoriteSpecies")` **does not fetch** if it happens after any root-field
   write (for example the route loader's `Info`). The Pokédex only escapes this because its favourites
   bar is mounted by the app shell *before* the first navigation resolves, so the read reaches an
   empty `_ROOT_` and misses. Consequences: (a) a layout that reads a `@list` document after the page
   loader writes will render an empty list with no request, and (b) a snapshot that holds records but
   no list registration hydrates into the same silent empty state. The local-first fixture works
   around it by mounting the bar in the shell (as the app does). A runtime fix would be to treat an
   unregistered list as `MISSING` (or to make the list registration part of the read's completeness),
   which is a `packages/runtime` behaviour change and out of this package's scope.
2. **`InMemoryStorage` resolves and drops layers in LIFO order only.** A local-first layer stack
   therefore has to be rebuilt from the top whenever the queue changes, and a foreign optimistic layer
   above the store's makes the rebuild impossible. The store detects that case and reports a `stack`
   error instead of corrupting the stack; a future runtime affordance ("replace this layer's contents")
   would remove the limitation.
3. **`createFlamme({ client })` silently ignores `plugins`.** It only forwards them when the factory
   builds the client itself, which is why the local-first wiring is two-phase
   (`createLocalFirst()` → `createClient({ plugins: [local.plugin] })` → `connect(client)`). Forwarding
   `plugins` for an existing client would make the one-line wiring possible.
4. **`useMutation`'s optimistic path is still the right tool for a non-local-first app**, and the two
   differ in one visible way: `useMutation` rejects on a GraphQL error and rolls the layer back,
   while `local.mutate` parks the entry and keeps the local value until the app resolves it. The
   Pokédex diff above therefore replaces `useMutation` only for the star toggle.

## 12. Deliberately not done

* **No runtime change.** `Cache`, `Client`, the pipeline and the wire format are untouched; the only
  cross-package edits are the three wiring files (two tsconfig paths, one vitest project and two
  aliases) and the lockfile entry for the new workspace package.
* **No `docs/local-first.md`.** The page content is in §9; `docs/**` belongs to another agent.
* **No edit to `apps/pokedex/**`.** §8 is the plan.
* **No coalescing of queued mutations** ("offline toggle twice" queues two toggles and replays both,
  which is the correct result for a toggle and the honest general rule). A `coalesce` option would help
  a high-frequency control and is the obvious next addition.
* **No cross-tab coordination, background sync, or service worker.** The queue is per profile and
  replays while the page is alive.
* **No per-record queue or dependency graph.** One failed entry blocks the queue, by design and by
  documentation.
* **No `@flamme/local/nuxt`, SSR streaming of queued writes, or an offline mutation API for
  subscriptions.**
* **No change to the `docs/site` API tables** (`docs/site/api-rows.mjs`), which are generated from
  `docs/**`.
