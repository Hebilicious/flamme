# @flamme-graphql/effect

Effect v4 bindings for [Flamme](https://github.com/Hebilicious/flamme): queries, mutations, and subscriptions as `Effect`s, `Stream`s, and `@effect/atom-vue` atoms.

## Install

```sh
pnpm add @flamme-graphql/effect @flamme-graphql/runtime effect
```

## Entry points

- `@flamme-graphql/effect`: `Flamme` `Context.Service`, `flammeLayer`, `query`, `mutate`, `subscribe`, incremental streams, and typed `Data.TaggedError` failures.
- `@flamme-graphql/effect/vue`: reactive `@effect/atom-vue` atoms (`createFlammeAtoms`) over the same client.

## Documentation

- [Effect guide](https://flamme.hebilicious.workers.dev/effect)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/effect)

## License

MIT
