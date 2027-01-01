# @flamme-graphql/runtime

Normalized GraphQL cache, transports (HTTP, SSE, WebSocket), plugin pipeline, and reactive stores for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/runtime
```

## Entry points

- `@flamme-graphql/runtime`: full client (`createClient`), normalized cache, transports (`createFetchTransport`, `createSseTransport`, `createWebSocketTransport`), plugins, and reactive stores.
- `@flamme-graphql/runtime/core`: compact request-scoped client (`createClient`, `createSSRClient`) with normalized cache and SSR snapshots without reactive store overhead.
- `@flamme-graphql/runtime/testing`: zero-server mock helpers (`createMockClient`, `mockFragment`, `requestLog`), excluded from production bundles.

## Documentation

- [Cache](https://flamme.hebilicious.workers.dev/cache)
- [Testing](https://flamme.hebilicious.workers.dev/testing)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/runtime)

## License

MIT
