# @flamme-graphql/core

Framework-agnostic GraphQL compiler, IR, and artifact pipeline backed by Flamme's native Rust binding for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/core
```

Platform-native binaries install automatically via optional dependencies, with a `wasm32-wasi` fallback.

## Entry points

- `@flamme-graphql/core`: configuration (`defineConfig`, `definePlugin`), schema loading, compilation (`generate`), and native binding loaders.
- `@flamme-graphql/core/sfc`: Vue SFC `<fragment>` and `<script>` extraction helpers (`analyzeVueSfc`).
- `@flamme-graphql/core/persisted`: server-side `.flamme/persisted.json` manifest loader, SHA-256 validator, and GraphQL Yoga / Envelop / APQ adapter (`createPersistedOperations`, `loadPersistedManifest`).

## Documentation

- [Architecture](https://flamme.hebilicious.workers.dev/architecture)
- [Plugins](https://flamme.hebilicious.workers.dev/plugins)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/core)

## License

MIT
