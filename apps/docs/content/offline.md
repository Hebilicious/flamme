---
title: "Offline and the service worker"
group: "Operating"
order: 9
slug: "offline"
---

# Offline and the service worker

A reload with the network off still renders, from two layers:

| Layer                           | What it owns                                                                      | What it makes possible                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A service worker (`dist/sw.js`) | The shell: the HTML of every route, the JavaScript, the CSS and the search index. | A cold reload with the network off still gets a page.                                                                                              |
| `@flamme/local`                 | The Flamme cache and the queue of local writes.                                   | A warm reload paints from the device, and a write made offline runs once on a server that keeps [idempotency receipts](#a-queued-write-runs-once). |

The service worker checks the network first for HTML and the search index. It falls back to the
cached copy when offline. Only assets with a content hash in their filename use the cache first.

## Cache version and update

The worker names each cache `flamme-docs-<version>` using the hash in `dist/precache-manifest.json`.
It keeps the current build and the previous one so open tabs can still load their chunks during an
update.

Each page includes the records used to render its HTML. On startup, the app loads those records
first. IndexedDB fills in missing records, so an older local copy cannot replace the article in the
new page. The sync badge shows the device’s connection status after the page mounts.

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
node --experimental-strip-types apps/docs/scripts/build.ts
node --experimental-strip-types apps/docs/scripts/serve.ts &  # http://127.0.0.1:4179
playwright-cli open http://127.0.0.1:4179/proofs
playwright-cli eval "navigator.serviceWorker.ready.then((r) => r.active.state)"
playwright-cli reload
playwright-cli network-state-set offline
playwright-cli reload
playwright-cli eval "document.body.innerText.includes('Every actionable claim in this documentation')"
```

The last command prints `true` if the article appears offline. `node --experimental-strip-types
apps/docs/scripts/offline-check.ts` runs that sequence and prints the observed result.

The other half of the story, a rebuild that reaches a reader who is already on the page, is
`node --experimental-strip-types apps/docs/scripts/update-check.ts`: it loads the built app, rebuilds the served tree with a
changed page and a renamed chunk, then checks that the rendered article contains the new text
after the automatic reload.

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

Before an entry's first attempt the store writes it durably with `sent: true`. When the adapter
refuses that write, or the one that queues the entry (a full disk), the entry is **delivered anyway**
while online: its idempotency key keeps the server from running it twice. What is lost until a
write succeeds is crash and reload recovery, because nothing durable records the entry, so
`status.durable` is `false`, `status.error` is the `storage` error, and the store retries the write
on the transport's backoff (`retry: { initialDelayMs, maxDelayMs, factor }`). The entry stays in
memory, so a transport failure is still retried in this page session, and offline it waits there
until the network returns. No other tab sees an entry without a durable record (it is announced
only once a write holds it), so only the tab that holds it can send it. The `sent` mark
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

A server that wants the guarantee implements five rules. Without them the queue is at-least-once:
the client still sends the key, and a server that ignores it runs a repeated attempt again.
`@flamme/local/server` implements all five over your database, and `@flamme/local/envelop` installs
them in a GraphQL Yoga or envelop server; [Implementing the server](#implementing-the-server) shows
both.

| Rule        | What the server does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Receipt     | For a mutation whose `extensions.idempotencyKey` is a non-empty string, record a receipt `(scope, key) → result` **in the same transaction as the mutation's writes**. The scope is the stable id of the user the request is authenticated as, never a session id; a key never crosses scopes. A result with no `data` commits **nothing**: roll the transaction back, the writes a resolver made before it failed included, and write no receipt, so the next attempt runs from a clean state. The same holds for a refusal that carries data (an error whose `extensions.code` is `UNAUTHENTICATED` or `FORBIDDEN`, as a refused nullable field answers `{ data: { field: null }, errors }`) and for a result whose root fields are all `null` while errors are present: a receipt would replay the refusal after the user signs in, and the write would never run. A receipt must survive JSON: it is what a database stores, and a replay must answer from it exactly what the first attempt answered. |
| Repeat      | When the key already has a receipt, answer the stored result with HTTP 200 and do not run the resolvers. Refuse (HTTP 422) a key that arrives with a different operation or different variables.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Replay only | When `extensions.replayOnly` is `true`, never run the mutation: answer the receipt, or HTTP 404 when there is none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Lock        | Serialize the attempts that share `(scope, key)` across every process that serves the endpoint (a row lock, or an advisory lock on the pair), and read the receipt while holding it. A unique index alone is not enough: two attempts that both find no receipt both run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| User        | When `extensions.queuedFor` names another user than the one the request is authenticated as, refuse it (HTTP 409, `extensions.code: 'QUEUED_FOR_ANOTHER_USER'`) without running it. The client parks the entry with `status.error.kind === 'user'`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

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
whatever credentials the transport carries when it drains. Under a second user's scope there is no
receipt for the first user's writes, so draining them in the second user's session would run them
again, as the wrong user. Two rules stop that, one on each side:

- **The store keeps one queue per user.** Give it the signed-in user's stable id
  (`createLocalFirst({ user })`, or `createFlamme({ local: { user } })`) and call
  `local.setUser(id)` (`useSyncStatus().setUser(id)`) when it changes. Each user's snapshot and queue
  live under `<key>:user:<id>`, so another user's records and pending writes are never loaded,
  shown or sent, and the switch needs no reload; [Local-first](/local-first#users) has the details.
- **The server checks the stamp.** Every entry carries the user it was queued for as
  `extensions.queuedFor`, and the User rule above refuses it under anyone else. That holds even
  when an app forgets to switch the store.

The receipt covers only what the transaction covers. A side effect outside it
(an email, a payment, a call to another service) needs its own idempotency, keyed by the same value:
pass the key to the payment provider, or record the email in the transaction and send it from an
outbox.

### Implementing the server

Both options run the same rule, `runIdempotent` from `@flamme/local/server`. What you provide is a
`ReceiptStore`: a `transaction(context, scope, key, run)` that opens **one** database transaction,
takes the per-key lock, and hands `run` a transaction-scoped context plus `read()` and `write()` for
the receipt. The mutation's resolvers run with that context, so their writes and the receipt commit
or roll back together.

A store over PostgreSQL, with a receipts table and an advisory lock per `(scope, key)`:

```text
create table mutation_receipts (
  scope text not null,
  key text not null,
  fingerprint text not null,
  result jsonb not null,
  primary key (scope, key)
);
```

```ts:server/receipts.ts
import type { ReceiptStore } from '@flamme/local/server'
import type { Pool, PoolClient } from 'pg'

interface AppContext { readonly db: Pool; readonly userId: string }
interface TransactionContext extends Omit<AppContext, 'db'> { readonly db: PoolClient }

export const receipts: ReceiptStore<AppContext, TransactionContext> = {
  async transaction(context, scope, key, run) {
    const db = await context.db.connect()
    try {
      await db.query('begin')
      await db.query('select pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope, key])
      const result = await run({
        context: { ...context, db },
        read: async () => {
          const { rows } = await db.query(
            'select fingerprint, result from mutation_receipts where scope = $1 and key = $2',
            [scope, key],
          )
          return rows[0]
        },
        write: async (receipt) => {
          await db.query(
            'insert into mutation_receipts (scope, key, fingerprint, result) values ($1, $2, $3, $4)',
            [scope, key, receipt.fingerprint, receipt.result],
          )
        },
      })
      await db.query('commit')
      return result
    } catch (error) {
      await db.query('rollback')
      throw error
    } finally {
      db.release()
    }
  },
}
```

The advisory lock is released when the transaction ends, and it is what serializes two attempts of
one key across processes. Resolvers must write through `context.db`, the transaction's connection,
never through the pool.

**Any server, with `@flamme/local/server`.** Read the extensions, run the attempt, and answer the
outcome:

```ts:server/graphql.ts
import { fingerprintOf, readIdempotency, refusalOf, runIdempotent } from '@flamme/local/server'

export async function handleMutation(body: GraphQLBody, context: AppContext): Promise<Response> {
  const request = readIdempotency(body.extensions)
  if (request === null) return json(200, await execute(body, context))
  const outcome = await runIdempotent({
    store: receipts,
    context,
    scope: context.userId,
    request,
    fingerprint: fingerprintOf(body.query, body.operationName, body.variables),
    execute: (transaction) => execute(body, transaction),
  })
  if (outcome.kind === 'executed' || outcome.kind === 'replayed') return json(200, outcome.result)
  const refusal = refusalOf(outcome.kind)
  return json(refusal.status, {
    errors: [{ message: refusal.message, extensions: { code: refusal.code } }],
  })
}
```

Only mutations go through it: a query that carries a key is executed as usual. The outcomes are
`executed`, `replayed`, and the three refusals `missing` (404), `conflict` (422) and `user` (409);
`IDEMPOTENCY_REFUSALS` holds their statuses and codes. A persisted-query body has no `query` text,
so fingerprint it with the document your manifest resolves the id to. `runIdempotent` rolls a result
that is not a success back (no `data`, an `UNAUTHENTICATED` or `FORBIDDEN` error, or only `null`
root fields with errors) by throwing inside your `transaction` and answering the result itself, so a
store only has to commit when `run` resolves and roll back when it throws. Rethrow the error `run`
threw exactly as it is (the example above does): a store that wraps it in its own error turns that
rollback into a failed request, which a GraphQL server answers with a 500.

Three request shapes defeat the statuses the queue relies on, so a server that serves the queue
avoids them:

- **Batched requests.** A refusal inside a batch comes back as one entry of a `200` array, so the
  client cannot read a 404, 409 or 422 from it. Do not batch the queue's requests.
- **Persisted queries the server does not know.** With `persistedQueries` on, a queued mutation is
  sent without its text first. A server that does not implement persisted queries answers `400`
  (for example "Must provide a query string"), which is not a persisted-query miss, so the entry
  parks. Implement the persisted-query protocol, or leave the mode off for this client.
- **`@defer` in a keyed mutation.** The compiler accepts `@defer` in a mutation, and an incremental
  answer cannot be a receipt. Apply the receipt rule before any incremental path (the fixture
  server answers a keyed mutation in one part, through the rule), or refuse the combination; the
  envelop plugin refuses a streamed result with an error.

**GraphQL Yoga or envelop, with `@flamme/local/envelop`.** The plugin does all of the above:

```ts:server/yoga.ts
import { useIdempotency } from '@flamme/local/envelop'
import { createYoga } from 'graphql-yoga'

export const yoga = createYoga<AppContext>({
  schema,
  context: ({ request }) => authenticate(request),
  plugins: [useIdempotency({ store: receipts, scope: (context) => context.userId })],
})
```

It wraps the execution of a keyed mutation in the store's transaction, with the transaction-scoped
context as the resolvers' `contextValue`, and answers a refusal as a GraphQL error whose
`extensions.http.status` Yoga sends as the response status. The status and the code are also on the
result's own `extensions`, which Yoga reads without checking the error's class: a server that ends
up with two copies of `graphql` (a dev server resolving this package's `module` entry and Yoga's
CommonJS one) masks every error message as "Unexpected error.", but the refusal's status still
reaches the client, which parks or holds instead of retrying. A replayed receipt's errors are
rebuilt as `GraphQLError`s, with their path, extensions and locations, because a receipt read back
from a database holds plain objects that Yoga would otherwise mask. It reads the extensions from Yoga's
`context.params.extensions`; another envelop server passes `extensions: (context) => …`.
`@envelop/core` and `graphql` are optional peers of `@flamme/local`: an app that never imports this
entry installs neither. `packages/local/test/envelop.test.ts` runs it in a real Yoga server against
the real queue.

**The worked example.** The Pokedex fixture server (`apps/pokedex/server/handler.ts`) is the first
option over `createMemoryReceiptStore()`, the in-memory store for tests and single-process servers.
`apps/pokedex/test/durable-delivery.test.ts` drives the real queue against it over HTTP: the server
commits, the answer is dropped, the retry gets the receipt, and the server's write counter moves by
exactly one; a second page load that finds the entry `sent` recovers it with `replayOnly` and the
counter still reads one; and an entry queued for another user is refused without running.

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

"Not signed in" is not a rejected mutation. An HTTP 401, or a GraphQL error whose
`extensions.code` is `UNAUTHENTICATED` (answered with 200 or any other status), keeps the entry
pending: `status.awaitingCredentials` is `true`, `status.error.kind` is `'auth'`, and nothing is
retried on a timer. "Not allowed" is: an HTTP 403, or a GraphQL error with the code `FORBIDDEN`,
parks the entry with `status.error.kind === 'forbidden'`, because signing in again changes nothing;
the app shows it, and decides with `discard()` or `retry()`.

The hold lifts **by itself** once the credentials work again, and the queue picks up where it
stopped, with the same keys:

- **Another request succeeds.** Any request through the client (a query, a refetch, a page, a
  route loader's read, a mutation the queue does not own) that is answered without a 401 or an
  `UNAUTHENTICATED` error proves the user is signed in again, so the store lifts the hold and
  delivers. The store sees these requests through `local.plugin`, which `createFlamme({ local })`
  installs; an app that builds its client itself puts `local.plugin` in the client's `plugins`. The
  queue's own attempts never count, and neither does a request that started before a user switch.
- **The tab comes back.** On `focus`, on a tab that becomes visible and on `online`, the held entry
  itself is tried once. No other request is invented: if that entry is refused again it simply stays
  held, with no timer and no loop, and no second try starts while one is in flight.

`local.resume()` (`useSyncStatus().resume()`) stays as the manual override: call it when the app
knows the user has signed in but nothing else has reached the server yet, for example right after
its own sign-in call when no `local.plugin` sees that call. `retry()` lifts the hold too, along with
any parked entry. The hold and its lifting reach the other tabs on the channel, so a second tab does
not spend its own 401, and only the tab holding the delivery lock delivers.

The hold is not persisted. A reload, or a tab opened later, makes one attempt, and that attempt is
the check that tells a fresh sign-in from an expired one: an app that never calls `resume()` still
delivers once the user is signed in again. It costs one 401 per page load while signed out.
