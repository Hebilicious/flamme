---
title: "Offline and the service worker"
group: "Operating"
order: 9
slug: "offline"
---

# Offline and the service worker

A reload with the network off still renders, from two layers:

| Layer | What it owns | What it makes possible |
| --- | --- | --- |
| A service worker (`dist/sw.js`) | The shell: the HTML of every route, the JavaScript, the CSS and the search index. | A cold reload with the network off still gets a page. |
| `@flamme/local` | The Flamme cache and the queue of local writes. | A warm reload paints from the device, and a write made offline runs once on a server that keeps [idempotency receipts](#a-queued-write-runs-once). |

The service worker is hand-written and never asks a CDN for anything. `scripts/service-worker.ts`
holds all of it: it precaches the files the build's manifest names, serves a navigation from the
cache before the network, and moves the reader onto a new build as soon as that build is complete.

## Cache version and update

`dist/precache-manifest.json` carries `version`, a hash of every precached file, and `files`, the
list. The worker names its cache `flamme-docs-<version>`, so a new build is a new cache, its files are
fetched into it before the worker activates, and the activation deletes every other
`flamme-docs-*` cache. A page can therefore never be assembled from one build's HTML and another
build's chunks: there is no cache that holds both.

A new build does not wait to be accepted. `install` precaches and then calls `skipWaiting`, so the
worker activates as soon as its whole cache is in place (a file that fails to fetch fails the
install, which leaves the complete previous build serving). `activate` claims the open pages and tells
them its version. A page that was rendered from a different version reloads itself, once, and a page
that boots under this build records it as the version it is running. There is no update button and
nothing to click.

A client-side route change never asks the browser for `sw.js`, so the page asks on the reader's
behalf: every completed navigation calls `registration.update()`, which is how a deploy becomes
visible on the reader's next navigation rather than on their next reload.

## The check the reader can run

The check drives a real browser against the built app with the network off:

```bash
pnpm --filter @flamme/docs run build
pnpm --filter @flamme/docs run serve &          # http://127.0.0.1:4179
playwright-cli open http://127.0.0.1:4179/proofs
playwright-cli eval "navigator.serviceWorker.ready.then((r) => r.active.state)"
playwright-cli reload
playwright-cli network-state-set offline
playwright-cli reload
playwright-cli eval "document.body.innerText.includes('Every claim in this documentation')"
```

The last command prints the line the page rendered while the browser had no network. `pnpm --filter
@flamme/docs run offline:check` runs that sequence and prints the observed result.

The other half of the story, a rebuild that reaches a reader who is already on the page, is
`pnpm --filter @flamme/docs run update:check`: it loads the built app, rebuilds the served tree with a
changed page and a renamed chunk, reloads, and asserts the reader sees the new content without
accepting anything.

## A queued write runs once

A queue that retries cannot tell "the request failed" from "the answer failed". When the server
commits a mutation and the connection drops before the answer arrives, the entry is still pending,
and the next attempt would run the mutation a second time. Two tabs that both restore the same queue
have the same problem. `@flamme/local` closes both with a key the server remembers; the client half is
built in, and the server half is the contract below.

### What the client sends

Every queued entry has a stable id (`StoredMutation.id`, a random UUID plus the clock reading and the
operation name), and every attempt of that entry sends it in the request's `extensions`:

```json
{
  "query": "mutation ToggleFavorite($id: Int!) { … }",
  "variables": { "id": 1 },
  "operationName": "ToggleFavorite",
  "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…" }
}
```

The key lives in `extensions` so it survives [persisted queries](/persisted-queries): the id-only body
is `{ variables, operationName, extensions: { persistedQuery, idempotencyKey } }`, and the retry with
the document carries the same two members.

Nothing leaves the client before the adapter holds it. `mutate()` sends only after the write that
queues the entry succeeded, and before an entry's first attempt the store writes it durably with
`sent: true`. When the adapter refuses either write (a full disk), the entry stays pending and
visible, `status.error` is the `storage` error until a write succeeds, and the store tries again on
the transport's backoff (`retry: { initialDelayMs, maxDelayMs, factor }`), so the queue moves by
itself once storage recovers. These attempts never reached the server, so they do not count toward
`maxAttempts`. The `sent` mark
is the journal a recovery reads. A store that finds `sent` on an entry it did not send
itself in this page load (after a crash, a reload, or a tab that died in the middle of a delivery)
cannot know whether the server committed it, so its first attempt asks only for the receipt:

```json
{ "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…", "replayOnly": true } }
```

A receipt confirms the entry exactly like a fresh answer. A 404 means the mutation never committed,
and the store sends the entry for real, with the same key. That inference holds only while the
server still has the receipt under the same scope, which is what the
[retention and scope rules](#receipt-retention-and-scope) below guarantee. A 404 to an ordinary
attempt is not a replay answer and still parks the entry.

### The server contract

A server that wants the guarantee implements four rules. Without them the queue is at-least-once:
the client still sends the key, and a server that ignores it runs a repeated attempt again.

| Rule | What the server does |
| --- | --- |
| Receipt | For a mutation whose `extensions.idempotencyKey` is a non-empty string, record a receipt `(scope, key) → result` **in the same transaction as the mutation's writes**. The scope is the stable id of the user the request is authenticated as, never a session id; a key never crosses scopes. Record only a committed result: an execution error that rolls the transaction back leaves no receipt, so the next attempt runs again. |
| Repeat | When the key already has a receipt, answer the stored result with HTTP 200 and do not run the resolvers. Refuse (HTTP 422) a key that arrives with a different operation or different variables. |
| Replay only | When `extensions.replayOnly` is `true`, never run the mutation: answer the receipt, or HTTP 404 when there is none. |
| Lock | Serialize the attempts that share `(scope, key)` across every process that serves the endpoint (a row lock, or an advisory lock on the pair), and read the receipt while holding it. A unique index alone is not enough: two attempts that both find no receipt both run. |

### Receipt retention and scope

A replay-only 404 is read as "never committed", so a missing receipt must never mean anything else:

- **Retention.** Keep a receipt at least as long as an entry can stay queued: the longest a device
  can stay offline, signed out or waiting on a parked entry. A receipt that expires while its entry
  is still queued turns a committed write into a 404, and the client runs it again. With no bound on
  how long a queue can wait, do not expire receipts at all.
- **Scope.** Scope receipts by the user's stable id, never by a session or token id. A 401 holds the
  queue until the user signs back in, and the new session is a new session id: under a session
  scope, the entry's receipt would be invisible to the replay, and a committed write would run again.

**One user per queue.** The queue holds what one user did on this device, and it is delivered with
whatever credentials the transport carries when it drains. The store cannot tell users apart, so the
app keys the store per user: ``createLocalFirst({ key: `app.local.${userId}` })`` (or the same key in
`createFlamme({ local })`), and opens the next user's store when another user signs in. Never let a
second user's session drain the first user's queue: under the second user's scope there is no
receipt, so the first user's writes would run again, as the wrong user. Switching stores at runtime
without a reload is [issue #19](https://github.com/Hebilicious/flamme/issues/19); until it lands, a
reload after the switch is the supported path.

The receipt covers only what the transaction covers. A side effect outside it
(an email, a payment, a call to another service) needs its own idempotency, keyed by the same value:
pass the key to the payment provider, or record the email in the transaction and send it from an
outbox.

### The reference implementation

The Pokedex fixture server applies the contract, and its tests are the executable form of it.
`apps/pokedex/server/idempotency.ts` is the rule over a pluggable `ReceiptStore`:

```ts:apps/pokedex/server/idempotency.ts
export function runIdempotent(
  store: ReceiptStore,
  request: IdempotentRequest,
  execute: () => Promise<ReceiptResult>,
): Promise<IdempotentOutcome> {
  return store.withLock(request.scope, request.key, async () => {
    const receipt = store.read(request.scope, request.key)
    if (receipt !== undefined) {
      return receipt.fingerprint === request.fingerprint
        ? { kind: 'result', result: receipt.result, replayed: true }
        : { kind: 'conflict' }
    }
    if (request.replayOnly) return { kind: 'missing' }
    const result = await execute()
    if (result.data !== undefined && result.data !== null) {
      store.write(request.scope, request.key, { fingerprint: request.fingerprint, result })
    }
    return { kind: 'result', result, replayed: false }
  })
}
```

`server/handler.ts` routes every keyed mutation through it and maps `missing` to 404 and `conflict`
to 422. The fixture's store is a `Map` with a promise chain per key, because its state is in memory
and one process serves it; a production `ReceiptStore` keeps the receipts in the database, opens the
transaction in `withLock`, and runs the resolvers against that transaction.
`apps/pokedex/test/durable-delivery.test.ts` drives the real queue against the real handler over
HTTP: the server commits, the answer is dropped, the retry gets the receipt, and the server's write
counter moves by exactly one; a second page load that finds the entry `sent` recovers it with
`replayOnly` and the counter still reads one.

### Tabs

Two tabs on one adapter key share one queue. With Web Locks (`navigator.locks`) the store delivers
under a lock named `<key>:delivery`, so one tab drains the queue at a time, and it merges the stored
queue when it takes the lock, so an entry the other tab confirmed meanwhile is dropped instead of
sent. Storage writes take a separate `<key>:storage` lock and merge the stored queue before they
write, encoding the payload only once they hold the lock, so one tab persisting its cache never
removes an entry the other tab queued nor brings back one it confirmed, and a delivery never waits
for a cache write. A `BroadcastChannel` named after the key tells the other tabs when an entry is
queued (once it is durable), confirmed, parked or discarded, and when a credentials hold starts or
ends, so their status and optimistic layers follow without re-reading the snapshot.

A tab can learn from the stored queue that another tab confirmed an entry before the message
arrives, or without it. The snapshot therefore carries the most recent confirmations (`confirmed`,
the last 32, written only when the tabs coordinate), and the tab applies the server's payload from
there exactly as it would have from its own delivery: the confirmed value is on screen and a
`mutate()` call waiting on the entry gets its data, whichever arrives first. The log keeps the most
recent confirmations by time, so a tab holding an older log never pushes newer ones out. When more
than 32 confirmations land between two reads of a tab that missed the messages, or another tab
discarded the entry, the answer is not in the log: the tab drops the entry's local write and marks
the records it touched stale, so the next read refetches them rather than showing the base layer as
if it were current.

A host without Web Locks (an insecure context, an old browser) keeps one tab's behaviour and reports
`status.coordinated === false`. Two tabs can then send the same entry, and the receipt is what keeps
the server at one run.

### Credentials

A 401 or 403 is not a rejected mutation: the entry stays pending, `status.awaitingCredentials` is
`true`, `status.error.kind` is `'auth'`, and nothing is retried on a timer. Call `local.resume()`
(`useSyncStatus().resume()`) once the user has signed back in, and the queue picks up where it
stopped, with the same keys. `retry()` lifts the hold too, along with any parked entry. The hold and
its lifting reach the other tabs on the channel, so a second tab does not spend its own 401.

The hold is not persisted. A reload, or a tab opened later, makes one attempt, and that attempt is
the check that tells a fresh sign-in from an expired one: an app that never calls `resume()` still
delivers once the user is signed in again. It costs one 401 per page load while signed out.
