# @flamme-graphql/pothos

[Pothos GraphQL](https://pothos-graphql.dev) plugin and deterministic schema sync utilities for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/pothos @pothos/core graphql
```

## Entry points

- `@flamme-graphql/pothos`: `FlammePlugin` (`flamme` type options for cache keys, embedded `merge`, `resolveQuery`, and scalar TS types), `printFlammeSchema`, `writeFlammeSchema`, `writeFlammeSchemaSync`, and `extractFlammeConfig`.
- `@flamme-graphql/pothos/vite`: `flammePothosSchema` Vite dev/build plugin that syncs a Pothos schema to `schema.graphql` atomically only when the SDL changes.

## Documentation

- [Pothos guide](https://flamme.hebilicious.workers.dev/pothos)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/pothos)

## License

MIT
