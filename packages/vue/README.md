# @flamme-graphql/vue

Vue 3 / Vue 3.6 Vapor composables, plugin, DevTools integration, and streaming SSR helpers for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime vue
```

## Entry points

- `@flamme-graphql/vue`: `createFlamme`, `fragmentProp`, `useQuery`, `useFragment`, `useFragments`, `useMutation`, `useSubscription`, `useDeferred`, `Deferred`, and `Pending`.
- `@flamme-graphql/vue/document`: thin document-cache engine (`createFlamme`, `createDocumentClient`, `useQuery`, `useMutation`) wired into `$flamme/vue` when `cacheMode: 'document'` is set in `flamme.config.ts`.
- `@flamme-graphql/vue/devtools`: Vue DevTools inspector and operations timeline (0 bytes in production builds).
- `@flamme-graphql/vue/ssr`: streaming SSR and `@defer` / `@stream` HTML patch helpers (`streamDeferredHtml`, `attachDeferredStream`).
- `@flamme-graphql/vue/testing`: component test helpers (`mountWithFlamme`, `createFlammeTestingPlugin`, plus runtime mock re-exports).

## Documentation

- [Fragments](https://flamme.hebilicious.workers.dev/fragments)
- [Server rendering](https://flamme.hebilicious.workers.dev/ssr)
- [Testing](https://flamme.hebilicious.workers.dev/testing)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/vue)

## License

MIT
