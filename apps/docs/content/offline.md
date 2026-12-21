---
title: "Offline and the service worker"
description: "Combine a versioned precaching service worker with @flamme-graphql/local storage so pages reload offline, hydrate cleanly, and update across deployments."
group: "Operating"
order: 9
slug: "offline"
---

# Offline and the service worker

Full offline support combines two independent layers:

| Layer                         | Owns                                                       | Result                                                           |
| ----------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| Service worker (`dist/sw.js`) | Precached route HTML, JS/CSS bundles, and search index     | Pages reload and navigate without network access                 |
| `@flamme-graphql/local`       | Persisted normalized GraphQL cache and FIFO mutation queue | Warm reloads paint from disk; offline writes replay on reconnect |

HTML routes and the search index use network-first (falling back to cache offline); content-hashed assets use cache-first.

## Cache generations and updates

Each build writes a version hash into `dist/precache-manifest.json` and stores assets under `flamme-docs-<version>`, retaining the previous generation so open tabs finish lazy chunk loads during rollouts. Pages hydrate embedded HTML records first and fill gaps from IndexedDB so stale storage never overwrites fresh deploys.

Updates activate automatically: `install` precaches all manifest entries and calls `skipWaiting()` (aborting cleanly if any asset fails), `activate` calls `clients.claim()` and notifies tabs of the new version, older tabs reload once, and client-side navigations call `registration.update()`.

To verify on this site: open DevTools **Application -> Service Workers**, confirm an active worker, reload once, toggle **Offline** in **Network**, and navigate across pages with zero requests.

## A queued write runs once

If the server commits a mutation and the connection drops before the response returns, naive retries execute the mutation twice. `@flamme-graphql/local` prevents duplicate execution by attaching a stable `extensions.idempotencyKey` (`StoredMutation.id`) to every attempt:

```json
{
  "query": "mutation ToggleFavorite($id: Int!) { … }",
  "variables": { "id": 1 },
  "operationName": "ToggleFavorite",
  "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…" }
}
```

Placing the key inside `extensions` stays compatible with [persisted queries](/persisted-queries). Before the first dispatch, the store persists `sent: true` (if storage is full, online delivery still runs with `status.durable: false` and retries persistence with backoff). After a reload or crash, any persisted `sent: true` entry probes for its receipt first:

```json
{ "extensions": { "idempotencyKey": "1760697600000-0-ToggleFavorite-7c1e…", "replayOnly": true } }
```

HTTP 200 confirms the mutation from the stored receipt; HTTP 404 proves it never committed, so the client sends the full mutation with the same `idempotencyKey`.

### The server contract

Without server receipts, delivery is at-least-once. For **exactly-once** execution, enforce these five rules (implemented ready-to-use by `@flamme-graphql/local/server` and `@flamme-graphql/local/envelop`):

| Rule        | Server requirement                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------- |
| Receipt     | Save `(userScope, key) -> result` in the same DB transaction; roll back on errors or empty data |
| Repeat      | Return stored receipt (200) on matching operation/variables; reject mismatch with 422           |
| Replay only | When `replayOnly: true`, never run resolvers: return receipt (200) or 404                       |
| Lock        | Acquire a row or advisory lock on `(userScope, key)` before reading receipts                    |
| User        | Reject mismatched `extensions.queuedFor` with 409 (`QUEUED_FOR_ANOTHER_USER`)                   |

Scope receipts by stable user ID (never session/token ID) and retain them at least as long as offline queues can remain pending. Forward the same `idempotencyKey` (or use a transactional outbox) for external side effects like payments or email. See [Local-first: Users](/local-first#users).

### Implementing the server

#### 1. PostgreSQL `ReceiptStore`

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

Ensure mutation resolvers write through `context.db` (the transaction `PoolClient`) and rethrow errors from `run` unchanged so `runIdempotent` can trigger rollbacks.

#### 2. Custom HTTP handler or GraphQL Yoga / Envelop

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

Or drop `@flamme-graphql/local/envelop` straight into GraphQL Yoga / Envelop (use `createMemoryReceiptStore()` for tests):

```ts:server/yoga.ts
import { useIdempotency } from '@flamme-graphql/local/envelop';
import { createYoga } from 'graphql-yoga';

export const yoga = createYoga<AppContext>({
  schema,
  context: ({ request }) => authenticate(request),
  plugins: [useIdempotency({ store: receipts, scope: (context) => context.userId })],
});
```

Avoid HTTP batching (masks per-mutation 404/409/422 statuses), unimplemented APQ endpoints returning HTTP 400, and `@defer` inside keyed mutations (streams cannot commit as one atomic receipt).

### Multi-tab coordination

Tabs sharing a storage key coordinate automatically:

- **Web Locks (`navigator.locks`):** `<key>:delivery` ensures only one tab drains the queue at a time; `<key>:storage` serializes snapshot writes without blocking delivery. (On insecure origins without Web Locks, `status.coordinated` is `false` and server receipts prevent duplicates.)
- **`BroadcastChannel` + confirmation log:** Tabs broadcast queue events immediately and keep a 32-entry confirmation log in storage so inactive tabs catch up or mark affected records stale on wake.

### Expired credentials and auth holds

HTTP `401` or `extensions.code === 'UNAUTHENTICATED'` pauses queue timers and sets `status.awaitingCredentials = true` (`error.kind === 'auth'`) without parking the mutation. HTTP `403` / `FORBIDDEN` parks the mutation (`error.kind === 'forbidden'`) because re-signing in will not fix permissions.

Auth holds clear automatically when any non-queue client request succeeds, probe once on tab `focus` / `visibilitychange` / `online`, or resume explicitly via `local.resume()` / `useSyncStatus().resume()`. Hold state broadcasts across tabs and resets on full page reload.
