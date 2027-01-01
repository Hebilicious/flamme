# @flamme-graphql/local

Local-first persistence, offline mutation queue, replay, and server idempotency helpers for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/local @flamme-graphql/runtime
```

## Entry points

- `@flamme-graphql/local`: durable cache, offline queue, and storage adapters (`createLocalFirst`, `browserAdapter`, `indexedDBAdapter`, `localStorageAdapter`, `memoryAdapter`).
- `@flamme-graphql/local/vue`: Vue plugin and composables (`localFirstPlugin`, `useLocalFirst`, `useLocalMutation`).
- `@flamme-graphql/local/server`: framework-agnostic server idempotency receipt contract.
- `@flamme-graphql/local/envelop`: Envelop plugin for GraphQL Yoga (optional peers: `@envelop/core`, `graphql`).

## Documentation

- [Local-first](https://flamme.hebilicious.workers.dev/local-first)
- [Offline and the service worker](https://flamme.hebilicious.workers.dev/offline)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/local)

## License

MIT
