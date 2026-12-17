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
import { createLocalFirst, browserAdapter } from '@flamme-graphql/local';
import { localFirstPlugin } from '@flamme-graphql/local/vue';

const local = createLocalFirst({ client, adapter: browserAdapter() });
await local.restore();
app.use(localFirstPlugin(local));
```

## License

MIT
