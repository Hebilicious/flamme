# @flamme-graphql/vue

Vue 3 composables and app plugin for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime
```

## Usage

```ts
import { createApp } from "vue";
import { createFlamme } from "@flamme-graphql/vue";
import { cacheKeys, defaultKeys } from "$flamme/runtime";
import App from "./App.vue";

const flamme = createFlamme({
  url: "/graphql",
  keys: cacheKeys,
  defaultKeys,
});

createApp(App).use(flamme).mount("#app");
```

```vue
<script setup lang="ts">
import { useQuery, useFragment, useMutation } from "@flamme-graphql/vue";
import { SpeciesList } from "$flamme";

const { data, fetching, errors } = useQuery(SpeciesList);
</script>
```

## Exports

- App setup: `createFlamme` (accepting `mergeTypes`, `gc`, `staleTime`, `refetchOnFocus`, `refetchOnReconnect`, `persistedQueries`, `scalars`, `fetchMissing`, `local` via `createLocalFirst()` from `@flamme-graphql/local` or a per-client factory so non-local apps bundle 0 bytes of local-first code, and `devtools` options), `FlammePlugin`, `useFlamme`, `useClientFor`, `bindClient`.
- Composables (`useQuery`, `useAwaitedQuery`, `useFragment`, `useFragments`, `useRefetchableFragment`, `usePaginatedFragment`, `useMutation`, and `useSubscription` accept an optional `{ client }` for Pinia stores, route guards, and web components outside `setup()`): `useQuery` (supporting `pollInterval` with visibility pause/resume, `refetchOnFocus`, `refetchOnReconnect`, reactive `enabled` / `fetchOnMount: false` gating that suppresses automatic `cache.clearData()` and `{ refetch: true }` network requests while paused, and per-operation `context`/`headers` forwarding with isolated store keys), `useAwaitedQuery`, `useFragment` (supporting `fetchMissing`, `refetch()`, and `<Suspense>`), `useFragments` (reactive 1:1 list of masked fragment references with deduplicated subscriptions, zero-churn reorder, tick-batched `fetchMissing`, and batched `NetworkOnly` `refetch()`), `useRefetchableFragment`, `usePaginatedFragment`, `useMutation` (supporting `{ local: false }`, hook-level and call-level `context`/`headers` forwarding, per-call `mutateOutcome()`, `discard()`, and preserved `Error` metadata / `GraphQLResponseError[]` rejections consistently with `client.mutate`), `useSubscription` (SSR no-op, deduplicated per client through `subscriptionPlugin` with `context`/`headers` isolation and structural variable equality, reactive `enabled`, `onData`, `start()`, `restart()`, and `close()`), `useDeferred` (exposing `canRetry` and targeted per-label `retry()` for keyed `@defer` fragment spreads), `useSyncStatus`.
- DevTools (`@flamme-graphql/vue/devtools`): `setupFlammeDevtools`, `extractDevtoolsSnapshot`, `buildInspectorTree`, `buildInspectorState`, `createDevtoolsTracker` (automatically registered in dev builds and tree-shaken to 0 bytes in production).
- Streaming SSR (`@flamme-graphql/vue/ssr`): `useAwaitedQuery`, `streamDeferredHtml`, `streamDeferredChunks`, `mergeDeferredStreams`, `iterateHtmlShell`, `escapeJsonForScript`, `renderBootstrapScript`, `renderPatchScriptChunk`, `readDeferredBootstrap`, `attachDeferredStream`.
- Testing (`@flamme-graphql/vue/testing`): `mountWithFlamme`, `createFlammeTestingPlugin`, plus `createMockClient`, `mockFragment`, and `requestLog` re-exported from `@flamme-graphql/runtime/testing` (0 bytes in production bundles).
- Volar plugin (`@flamme-graphql/vue/volar`): zero-extra-dependency `version: 2.1` `VueLanguagePlugin` compatible with `@vue/language-core` v2 (`vue-tsc@2.x`) and v3 (`vue-tsc@3.x`) on TypeScript 5.x/6.x. Register it under `vueCompilerOptions.plugins: ["@flamme-graphql/vue/volar"]` (wired automatically by `flamme init`) to type `<fragment>`, `<fragment lang="graphql">`, and `<fragment lang="gql">` SFC blocks against `$flamme/artifacts/<Name>` emitted by `flamme generate`. On TypeScript 7.1, use `@flamme-graphql/content-mapper/vue-plugin` under `@vue/content-mapper` instead for zero-codegen in-memory typing.
- Components & helpers: `Deferred` (`#fallback="{ pending, failed, canRetry, retry }"`), `Pending`, `PendingValue`, `createFragmentRef`, `isComplete`, `isLoaded`, `isPending`, `fragmentKey`, `isFragmentRef`.

## License

MIT
