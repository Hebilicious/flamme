# @flamme-graphql/vue

Vue 3 / Vue 3.6 Vapor composables, plugin, DevTools integration, and streaming SSR helpers for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime vue
```

## Entry points

- `@flamme-graphql/vue`: `createFlamme`, `fragmentProp`, `useQuery`, `useFragment`, `useFragments`, `useMutation`, `useSubscription`, `useDeferred`, `Deferred`, and `Pending`.
- `@flamme-graphql/vue/lite`: thin document-cache preset (`createFlamme`, `createLiteClient`, `useQuery`, `useMutation`) for small query and mutation SPAs with a one-line upgrade path to `@flamme-graphql/vue`.
- `@flamme-graphql/vue/devtools`: Vue DevTools inspector and operations timeline (0 bytes in production builds).
- `@flamme-graphql/vue/ssr`: streaming SSR and `@defer` / `@stream` HTML patch helpers (`streamDeferredHtml`, `attachDeferredStream`).
- `@flamme-graphql/vue/testing`: component test helpers (`mountWithFlamme`, `createFlammeTestingPlugin`, plus runtime mock re-exports).

## Documentation

- [Cache](https://flamme.hebilicious.workers.dev/cache)
- [Fragments](https://flamme.hebilicious.workers.dev/fragments)
- [Server rendering](https://flamme.hebilicious.workers.dev/ssr)
- [Testing](https://flamme.hebilicious.workers.dev/testing)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/vue)

## License

MIT
