# @flamme-graphql/content-mapper

TypeScript 7.1 content mapper, Vue `<fragment>` plugin, and Node ESM loader for [Flamme](https://github.com/Hebilicious/flamme) GraphQL documents and schemas.

## Install

```sh
pnpm add -D @flamme-graphql/content-mapper @vue/content-mapper typescript
```

## Entry points

- `@flamme-graphql/content-mapper`: TypeScript 7.1 content mapper for `.gql` and `.graphql` files.
- `@flamme-graphql/content-mapper/vue-plugin`: `@vue/content-mapper` plugin typing `<fragment lang="graphql">` SFC blocks.
- `@flamme-graphql/content-mapper/node-loader`: Node ESM loader hooks for `.gql` and `.graphql` imports.
- `@flamme-graphql/content-mapper/register`: one-line `node --import` registration for the Node loader.

## Documentation

- [Types](https://flamme.hebilicious.workers.dev/types)
- [Editor setup and LSP](https://flamme.hebilicious.workers.dev/editor-setup)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/content-mapper)

## License

MIT
