# @flamme-graphql/router

`vue-router` data-loader adapter, filesystem route tables, and `usePageQuery` for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/router @flamme-graphql/vue @flamme-graphql/runtime vue-router
```

## Entry points

- `@flamme-graphql/router`: explicit data-loader API (`DataLoaderPlugin`, `defineFlammeLoader`, `useRouteQuery`, `prefetchRoute`).
- `@flamme-graphql/router/auto`: filesystem route setup (`createFlammeRouter`, `usePageQuery`, `FlammeRoute`).
- `@flamme-graphql/router/codegen`: route scanner and layout/page query composition used by `flammeRoutesPlugin()`.

## Documentation

- [Routing and route loaders](https://flamme.hebilicious.workers.dev/routing)
- [Router integration (explicit API)](https://flamme.hebilicious.workers.dev/router)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/router)

## License

MIT
