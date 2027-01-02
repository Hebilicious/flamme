# @flamme-graphql/vue

Vue 3 / Vue 3.6 Vapor composables, plugin, DevTools integration, streaming SSR helpers, and Volar `<fragment>` plugin for [Flamme](https://github.com/Hebilicious/flamme).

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
- `@flamme-graphql/vue/volar`: zero-extra-dependency Volar `version: 2.1` plugin for `<fragment lang="graphql">` blocks under `vue-tsc` (v2 & v3) on TypeScript 5.x/6.x (wired automatically by `flamme init`; on TypeScript 7.1, use `@flamme-graphql/content-mapper/vue-plugin` under `@vue/content-mapper` for zero-codegen typing).

## Documentation

- [Fragments](https://flamme.hebilicious.workers.dev/fragments)
- [Editor setup](https://flamme.hebilicious.workers.dev/editor-setup)
- [Server rendering](https://flamme.hebilicious.workers.dev/ssr)
- [Testing](https://flamme.hebilicious.workers.dev/testing)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/vue)

## License

MIT
