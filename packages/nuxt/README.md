# @flamme-graphql/nuxt

Nuxt 5 module for [Flamme](https://github.com/Hebilicious/flamme): Vite build wiring, per-request SSR client isolation, streaming `@defer`/`@stream` hydration, payload hydration, and page loaders.

## Install

```sh
pnpm add @flamme-graphql/nuxt
```

## Entry points

- `@flamme-graphql/nuxt`: Nuxt 5 module entry point (`modules: ["@flamme-graphql/nuxt"]`).
- `@flamme-graphql/nuxt/runtime/plugin`: Nuxt runtime plugin registered automatically by the module.
- `@flamme-graphql/nuxt/runtime/nitro-middleware`: Nitro streaming SSR middleware registered automatically by the module.
- `@flamme-graphql/nuxt/runtime/transport`: default request-scoped transport helper for Nuxt SSR and client fetches.

## Documentation

- [Nuxt guide](https://flamme.hebilicious.workers.dev/nuxt)
- [Server rendering](https://flamme.hebilicious.workers.dev/ssr)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/nuxt)

## License

MIT
