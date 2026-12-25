# @flamme-graphql/local

Local-first persistence, offline mutation queue, replay, and server idempotency helpers for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/local @flamme-graphql/runtime
```

## Entry points

- `@flamme-graphql/local`: framework-agnostic durable cache, offline queue, and storage adapters (`createLocalFirst`, `browserAdapter`, `indexedDBAdapter`, `localStorageAdapter`, `memoryAdapter`).
- `@flamme-graphql/local/vue`: Vue plugin and composables (`localFirstPlugin`, `useLocalFirst`, `useLocalMutation`, `useSyncStatus`).
- `@flamme-graphql/local/server`: framework-agnostic server idempotency receipt contract.
- `@flamme-graphql/local/envelop`: Envelop plugin for GraphQL Yoga (optional peers: `@envelop/core`, `graphql`).

## Usage

```ts
import { createLocalFirst, browserAdapter } from "@flamme-graphql/local";
import { localFirstPlugin } from "@flamme-graphql/local/vue";

const local = createLocalFirst({
  client,
  adapter: browserAdapter(),
  user: session.userId,
  maxAge: 24 * 60 * 60 * 1000,
  queryMaxAge: { Info: 60 * 60 * 1000 },
  maxBytes: 2 * 1024 * 1024,
});
await local.restore();
app.use(localFirstPlugin(local));
```

## Persistence budgets & account switching

- **`maxAge` / `queryMaxAge`**: expire persisted documents by time since fetch (not last read), keeping each normalized field alive under its longest-lived document. Override per call via `sendOptions.persistMaxAge`.
- **`maxBytes`**: bound the persisted UTF-8 envelope by dropping expired documents first, skipping oversized single responses without evicting smaller entries, and then evicting least-recently-used documents while preserving pending mutations (and rejecting `mutate()` before optimistic writes if a new mutation cannot fit).
- **`user` / `setUser(id | null)`**: isolate snapshots, queues, locks, and BroadcastChannels per user and clear in-memory data across account switches.
- **DevTools & causal tracing (DEV-only)**: in development and tests, outbox mutation replays emit causal trace events with `{ reason: 'offline-replay', detail: entry.id }` for `requestLog(client)` and Vue DevTools. Production Vite builds eliminate this tracing to 0 bytes.

## License

MIT
