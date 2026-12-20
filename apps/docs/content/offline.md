---
title: "Offline and the service worker"
description: "Combine a versioned precaching service worker with @flamme-graphql/local storage so pages reload offline, hydrate cleanly, and update across deployments."
group: "Operating"
order: 9
slug: "offline"
---

# Offline and the service worker

Reliable offline behavior requires two independent layers working together:

| Layer                         | Responsibility                                                                      | What it enables                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Service worker (`dist/sw.js`) | Precaches the app shell: route HTML, JavaScript bundles, CSS, and the search index. | Reloading or navigating while offline still renders pages without network access.                               |
| `@flamme-graphql/local`       | Persists the normalized GraphQL cache and queues mutations in browser storage.      | Warm reloads paint immediately from device storage, and offline writes replay safely when connectivity returns. |

The service worker uses a network-first strategy for HTML routes and the search index (falling back to cache when offline) and a cache-first strategy for content-hashed static assets.

## Cache generations and updates

Each build writes a version hash into `dist/precache-manifest.json` and stores assets under a generation cache named `flamme-docs-<version>`. The service worker retains both the current generation and the previous one so already-open tabs can finish loading lazy chunks while a new deployment rolls out.

When a page loads, it hydrates from the GraphQL records embedded in its HTML first and fills any remaining gaps from IndexedDB. This prevents an older IndexedDB snapshot from overwriting freshly deployed page content.

Updates activate automatically without requiring a manual "Refresh to update" button:

1. During `install`, the service worker precaches every file in the manifest and calls `skipWaiting()`. If any asset fails to fetch, installation aborts and the previous complete build keeps serving.
2. During `activate`, the worker calls `clients.claim()` and broadcasts its version to open tabs.
3. Any tab running an older build reloads itself once onto the new generation.
4. Because client-side navigations do not trigger browser service-worker checks, each completed route transition calls `registration.update()` so new deployments are picked up on the next navigation.

## Testing offline mode yourself

You can verify offline behavior directly on this documentation site in DevTools:

1. Open any page while online and confirm an `active` service worker appears under **Application -> Service Workers**.
2. Reload once so the active worker controls the page, then toggle **Offline** in the **Network** panel.
3. Reload again or navigate to another page: the HTML, assets, search index, and cached GraphQL data render with zero network requests.

## A queued write runs once

Any offline mutation queue faces a classic distributed-systems failure: if the server commits a mutation and the connection drops before the response reaches the browser, the client still sees the mutation as pending. Replaying it naively executes the mutation a second time. Two open tabs draining the same queue face the same race.

`@flamme-graphql/local` solves both with an idempotency key that the client attaches automatically and the server records in the same database transaction as the write.

### What the client sends

Every queued mutation gets a stable id (`StoredMutation.id`, combining a timestamp, sequence number, operation name, and random UUID). Every delivery attempt sends it in GraphQL `extensions`:

```json
{
  "query": "mutation ToggleFavorite($id: Int!) { … }",
  "variables": { "id": 1 },
  "operationName": "ToggleFavorite",
  "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…" }
}
```

Placing the key inside `extensions` keeps it compatible with [persisted queries](/persisted-queries), where both the hash-only attempt and any document retry carry `{ persistedQuery, idempotencyKey }`.

Before sending a mutation for the first time, the store persists `sent: true` to local storage:

- **If local storage is full or unavailable**, the mutation is still sent while online (protected by its `idempotencyKey`), `status.durable` flips to `false`, `status.error` reports a `storage` error, and persistence retries with exponential backoff (`retry: { initialDelayMs, maxDelayMs, factor }`). Until persisted, the entry remains in memory for the current tab only and is not broadcast to other tabs.
- **After a reload or tab crash**, if the store discovers a persisted entry already marked `sent: true` that this tab did not dispatch, it does not know whether the server committed it. Its first recovery request asks only for the stored receipt:

```json
{ "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…", "replayOnly": true } }
```

If the server returns HTTP 200 with the receipt, the client confirms the mutation as if the original response had arrived. If the server returns HTTP 404, the mutation never committed and the store sends the full mutation with the same `idempotencyKey`. (An HTTP 404 on a normal non-replay request still parks the mutation as an error.)

### The server contract

Without server-side receipt tracking, the queue is at-least-once: the client still sends `idempotencyKey`, and a server that ignores it will execute retries again. To achieve exactly-once execution, implement these five rules (or use `@flamme-graphql/local/server` / `@flamme-graphql/local/envelop` directly):

| Rule        | Required server behavior                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Receipt     | For any mutation with a non-empty string `extensions.idempotencyKey`, save `(scope, key) -> result` **in the same database transaction** as the mutation's writes. `scope` must be the authenticated user's stable id (never a session id). Roll back the transaction and store no receipt if the result has no `data`, carries an `UNAUTHENTICATED` or `FORBIDDEN` error, or has errors with all-null root fields. |
| Repeat      | If a receipt already exists for `(scope, key)` with the same operation and variables, return the stored result with HTTP 200 without running resolvers. If the key is reused with a different operation or variables, reject with HTTP 422.                                                                                                                                                                         |
| Replay only | When `extensions.replayOnly` is `true`, never execute resolvers: return the stored receipt with HTTP 200, or HTTP 404 if no receipt exists.                                                                                                                                                                                                                                                                         |
| Lock        | Serialize concurrent requests sharing `(scope, key)` across all server processes using a row lock or advisory lock before reading the receipt table. A unique index alone is insufficient because two concurrent attempts could both execute resolvers before either commits.                                                                                                                                       |
| User        | If `extensions.queuedFor` names a different user than the authenticated request user, reject with HTTP 409 and `extensions.code: 'QUEUED_FOR_ANOTHER_USER'` without executing. The client parks the mutation with `status.error.kind === 'user'`.                                                                                                                                                                   |

### Receipt retention and scope

Because the client treats a `replayOnly` 404 as proof that a mutation never committed, two invariants must hold on the server:

- **Retention.** Keep receipts at least as long as a mutation can remain queued on an offline or signed-out device. If a receipt expires before the device reconnects, a committed mutation will return 404 on replay and execute again. If queue age is unbounded, do not expire receipts.
- **User-scoped keys.** Always scope receipts by a stable user id, never by a session or token id. When a session expires (`401`) and the user signs back in, the new session must still find receipts committed under the previous session.

To prevent one user's offline queue from draining under a different user's credentials on a shared device, both client and server enforce user isolation:

- **Client:** Pass the authenticated user id to `createLocalFirst({ user })` or `createFlamme({ local: { user } })`, and call `local.setUser(id)` (or `useSyncStatus().setUser(id)`) on sign-in/sign-out. Each user's cache and queue are stored separately under `<key>:user:<id>`. See [Local-first](/local-first#users).
- **Server:** Every queued mutation stamps `extensions.queuedFor`, so the User rule rejects cross-user delivery with HTTP 409 even if the client forgets to switch users.

Database transactions only cover database writes. External side effects (such as payment charges or emails) should either forward the same `idempotencyKey` to the external provider or be dispatched from a transactional outbox table.

### Implementing the server

`@flamme-graphql/local/server` provides `runIdempotent`, which implements all five rules against any database through a `ReceiptStore` adapter. Your `transaction(context, scope, key, run)` method opens one database transaction, acquires a per-key lock, and passes transaction-bound `read()` and `write()` helpers to `run`.

#### 1. Create a PostgreSQL `ReceiptStore`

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
import type { ReceiptStore } from '@flamme-graphql/local/server';
import type { Pool, PoolClient } from 'pg';

interface AppContext {
  readonly db: Pool;
  readonly userId: string;
}

interface TransactionContext extends Omit<AppContext, 'db'> {
  readonly db: PoolClient;
}

export const receipts: ReceiptStore<AppContext, TransactionContext> = {
  async transaction(context, scope, key, run) {
    const db = await context.db.connect();
    try {
      await db.query('begin');
      await db.query('select pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope, key]);
      const result = await run({
        context: { ...context, db },
        read: async () => {
          const { rows } = await db.query(
            'select fingerprint, result from mutation_receipts where scope = $1 and key = $2',
            [scope, key],
          );
          return rows[0];
        },
        write: async (receipt) => {
          await db.query(
            'insert into mutation_receipts (scope, key, fingerprint, result) values ($1, $2, $3, $4)',
            [scope, key, receipt.fingerprint, receipt.result],
          );
        },
      });
      await db.query('commit');
      return result;
    } catch (error) {
      await db.query('rollback');
      throw error;
    } finally {
      db.release();
    }
  },
};
```

Make sure mutation resolvers write through `context.db` (the transaction's `PoolClient`), not the shared `Pool`. Also rethrow errors from `run` unchanged: `runIdempotent` triggers rollback for failed results by throwing an internal rollback sentinel that it catches outside `transaction`.

#### 2. Wire into a custom GraphQL HTTP handler

```ts:server/graphql.ts
import {
  fingerprintOf,
  readIdempotency,
  refusalOf,
  runIdempotent,
} from '@flamme-graphql/local/server';

export async function handleMutation(body: GraphQLBody, context: AppContext): Promise<Response> {
  const request = readIdempotency(body.extensions);
  if (request === null) return json(200, await execute(body, context));
  const outcome = await runIdempotent({
    store: receipts,
    context,
    scope: context.userId,
    request,
    fingerprint: fingerprintOf(body.query, body.operationName, body.variables),
    execute: (transaction) => execute(body, transaction),
  });
  if (outcome.kind === 'executed' || outcome.kind === 'replayed') return json(200, outcome.result);
  const refusal = refusalOf(outcome.kind);
  return json(refusal.status, {
    errors: [{ message: refusal.message, extensions: { code: refusal.code } }],
  });
}
```

Only mutations pass through `runIdempotent`; queries execute normally. The five possible outcomes are `'executed'`, `'replayed'`, `'missing'` (HTTP 404), `'conflict'` (HTTP 422), and `'user'` (HTTP 409), with status codes defined in `IDEMPOTENCY_REFUSALS`. If your server uses persisted queries, pass the resolved query document text to `fingerprintOf`.

Avoid three request patterns with queued mutations:

- **HTTP batching.** Batched responses return HTTP 200 for the whole array, hiding per-mutation 404, 409, and 422 statuses from the queue.
- **Unimplemented persisted queries.** Enabling `persistedQueries` on the client against a server that returns HTTP 400 ("Must provide a query string") will park queued mutations instead of triggering APQ retry.
- **`@defer` inside keyed mutations.** Incremental streams cannot be stored as a single atomic receipt; either return keyed mutations in a single response or reject `@defer` on keyed mutations (the Envelop plugin rejects streamed results).

#### 3. Or use GraphQL Yoga / Envelop

`@flamme-graphql/local/envelop` wraps `runIdempotent` as an Envelop plugin (`@envelop/core` and `graphql` are optional peer dependencies):

```ts:server/yoga.ts
import { useIdempotency } from '@flamme-graphql/local/envelop';
import { createYoga } from 'graphql-yoga';

export const yoga = createYoga<AppContext>({
  schema,
  context: ({ request }) => authenticate(request),
  plugins: [useIdempotency({ store: receipts, scope: (context) => context.userId })],
});
```

`useIdempotency` injects the transaction context into resolvers, attaches HTTP status codes via `extensions.http.status` (and on the result's own `extensions` so status codes survive duplicate `graphql` module instances in dev servers), and reconstructs `GraphQLError` instances when replaying receipts from JSON. Non-Yoga Envelop servers can pass a custom `extensions: (context) => ...` extractor.

For tests and single-process prototypes, `createMemoryReceiptStore()` provides an in-memory `ReceiptStore` implementing the exact same locking, replay, and user-scope rules without a database.

### Multi-tab coordination

Multiple tabs using the same storage key share one queue safely:

- **Web Locks (`navigator.locks`).** Queue delivery acquires `<key>:delivery` so only one tab drains at a time, merging storage state first to avoid resending entries confirmed by another tab. Snapshot writes acquire `<key>:storage` separately so cache persistence never blocks delivery or overwrites newly queued writes.
- **`BroadcastChannel`.** Tabs broadcast queue, confirmation, park, discard, and auth-hold events so every tab updates its sync status and optimistic UI immediately.
- **Confirmation log.** The persisted snapshot stores the last 32 confirmations (ordered by timestamp). If a tab misses broadcast messages, it replays confirmed payloads from that log on its next storage read. If more than 32 confirmations occurred or an entry was discarded while the tab was inactive, the tab drops its stale optimistic layer and marks affected records stale for refetch.

In environments without Web Locks (such as insecure HTTP origins), `status.coordinated` is `false`. Two tabs may attempt the same mutation concurrently, and the server's idempotency receipt ensures it still commits only once.

### Expired credentials and auth holds

An expired session is different from a permission failure:

- **Auth hold (`401` or `extensions.code === 'UNAUTHENTICATED'`).** The mutation stays pending, `status.awaitingCredentials` becomes `true`, `status.error.kind` becomes `'auth'`, and background retry timers pause.
- **Forbidden (`403` or `extensions.code === 'FORBIDDEN'`).** Re-authenticating will not fix a permission error, so the mutation parks with `status.error.kind === 'forbidden'` until your UI calls `retry()` or `discard()`.

Auth holds clear automatically once valid credentials return:

- **Another request succeeds.** Any non-queue request through the client (queries, refetches, route loaders) that succeeds without `401`/`UNAUTHENTICATED` notifies `local.plugin` to lift the hold and resume draining.
- **Tab focus, visibility, or reconnect.** On `focus`, `visibilitychange` (visible), or `online`, the store sends one probe attempt for the held mutation without starting a retry loop.

You can also lift a hold manually after a custom login call using `local.resume()` or `useSyncStatus().resume()` (calling `retry()` also lifts the hold). Hold state is broadcast across tabs via `BroadcastChannel` and is not persisted across full page reloads, so a fresh page load checks credentials once automatically.
