# @flamme-graphql/nuxt

Nuxt 5 module for [Flamme](https://github.com/Hebilicious/flamme): Vite build wiring, per-request SSR client isolation, streaming SSR `@defer` and `@stream` hydration, payload hydration, browser-only `flamme.local` persistence, `*.page.{gql,graphql,ts}` page loaders, and static `app/layouts/*.layout.{gql,graphql,ts}` query composition.

## Install

```sh
pnpm add @flamme-graphql/nuxt
```

If you enable `flamme.local` for browser-only offline persistence, also install `@flamme-graphql/local`:

```sh
pnpm add @flamme-graphql/local
```

## Usage

```ts
export default defineNuxtConfig({
  modules: ["@flamme-graphql/nuxt"],
  flamme: {
    endpoint: "/graphql",
  },
  experimental: {
    typedPages: true,
  },
});
```

Install `vue-router`'s `DataLoaderPlugin` in your app plugin; `@flamme-graphql/nuxt` registers `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin` (alongside `@vue/content-mapper` when installed) during `prepare:types`, wires `cacheMerge` (`mergeTypes`), multipart `File`/`Blob` uploads, split `ssrEndpoint`/`ssrEndpoints`, the `flamme:config` runtime hook (dynamic per-request headers, `subscribe` transport, and `ClientPlugin`s), `app/pages/**/*.page.{gql,graphql,ts}` page loaders onto `.vue`, `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, and `.mjs` pages and static `app/layouts/**/*.layout.{gql,graphql,ts}` layout composition (ignoring `*.page.ts` and `*.layout.ts` from Nuxt's scanners), auto-imports Flamme composables (`useQuery`, `useFragment`, `useFragments`, `useMutation`, `useSyncStatus`, `usePageQuery`, `useRouteQuery`), supports opt-in browser-only local-first persistence (`flamme: { local: true | { ... } }`, never attached during SSR), serializes the cache into the Nuxt SSR payload during `app:rendered` while keeping the per-request client readable for sibling `app:rendered` plugins and disposing at request end (Node `res` `finish`/`close`, Web `Request.signal`, or Nitro middleware response completion), streams pending `@defer` and `@stream` patches through an H3 v2 / Nitro 3 server middleware with CSP nonce forwarding and disconnect cancellation (`ReadableStream.cancel()`), auto-attaches the browser post-hydration patch buffer on `app:mounted`, and registers the Flamme GraphQL inspector inside Vue/Nuxt DevTools in development (`devtools: false` disables it; production builds tree-shake it to 0 bytes). Runtime-dynamic layouts (`setPageLayout()` or reactive `<NuxtLayout :name>`) cannot be statically composed and should use `await useAwaitedQuery()`.

## License

MIT
