# @flamme-graphql/nuxt

Nuxt 4 module for [Flamme](https://github.com/Hebilicious/flamme): Vite build wiring, per-request SSR client isolation, payload hydration, and page loaders.

## Install

```sh
pnpm add @flamme-graphql/nuxt
```

## Usage

```ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  flamme: {
    endpoint: '/graphql',
  },
  experimental: {
    typedPages: true,
  },
});
```

Install `vue-router`'s `DataLoaderPlugin` in your app plugin; `@flamme-graphql/nuxt` registers page loaders, auto-imports Flamme composables (`useQuery`, `useFragment`, `useMutation`, `usePageQuery`, `useRouteQuery`), and serializes the cache into the Nuxt SSR payload.

## License

MIT
