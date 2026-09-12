# Router integration

`@houdini-vue/router` is one thin adapter package over `vue-router`'s experimental data loaders. It
uses level 1 integration (`defineBasicLoader`), whose only contract is "return the data", rather than
reimplementing the loader internals (`LOADER_ENTRIES_KEY`, `STAGED_NO_VALUE`, `entry.commit`,
`IS_USE_DATA_LOADER_KEY`), none of which are public API.

`packages/router/src/loader.ts` is the only file in the repository that imports
`vue-router/experimental`; the package index re-exports from it, so an app installs the plugin and
defines a loader from `@houdini-vue/router` and never touches the experimental subpath.

## API

```ts
// packages/router/src/loader.ts: the only file that imports `vue-router/experimental`.
import { defineBasicLoader, reroute } from 'vue-router/experimental';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

export interface QueryLoaderOptions<A extends Artifact<'query'>> {
  readonly client: Client;
  readonly artifact: A;
  /** Static variables, or a function of the resolved route. */
  readonly variables?: ArtifactInput<A> | ((route: RouteLocationNormalizedLoaded) => ArtifactInput<A>);
  /** Overrides the artifact's and the client's cache policy for this loader's request. */
  readonly policy?: CachePolicy;
  /** Skip the request for routes that cannot satisfy a precondition. */
  readonly enabled?: (route: RouteLocationNormalizedLoaded) => boolean;
}

export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[];
}

export type QueryLoader<TData> = UseDataLoaderBasic_DefinedData<TData | null>;

export function queryLoader<A extends Artifact<'query'>>(
  options: QueryLoaderOptions<A>,
): QueryLoader<ArtifactData<A>>;

export function prefetch<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
): Promise<QueryResult<ArtifactData<A>>>;

export { DataLoaderPlugin, reroute };
```

`queryLoader` takes an options object rather than `(artifact, variables)` because a loader runs during
navigation, outside any component, so it has no injection context and the client must be passed
explicitly (spec §11.1's caveat, resolved by D9's options-object shape).

## Usage

The route lists the loader in `meta.loaders` and the app installs `DataLoaderPlugin` before the
router, which is the order vue-router documents:

```ts
// src/router.ts
const info = queryLoader({
  client,
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
});

export const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: '/:id?', component: SpeciesPage, meta: { loaders: [info] } }],
});
```

```ts
// main.ts
app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
app.use(router);
```

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Info } from '$houdini-vue';

const props = defineProps<{ id: number }>();

// The loader already seeded the cache during navigation; this is a cache hit, not a request.
const { data } = useQuery(Info, () => ({ id: props.id }));
</script>
```

A loader can also be exported from a lazily-imported page module instead of listed in `meta.loaders`;
the guard reads both.

## Semantics

| Concern | Behavior |
| --- | --- |
| Install order | `app.use(DataLoaderPlugin, { router })` before the router is installed; the plugin registers the navigation guards. |
| Loader context | Only `{ signal }`. No `from`, no `onCollected`, no deferred keys. |
| Variables | Resolved from the resolved route, so an optional param default such as `Number(route.params.id ?? 1)` is the loader's job. |
| Request | `client.query(artifact, { variables, policy, signal })`, with `context.signal` bridged into the request's `AbortController` so a canceled navigation aborts the fetch. |
| Returned data | The cache read result the client just wrote, kept live by a cache subscription. The loader's `data` ref is a seed, not the source of truth. |
| Commit mode | The loader default, `after-load`; the adapter never touches `entry.commit`. |
| Live updates | The component's `useQuery` subscribes to the cache, so a later mutation updates the component even though the loader's ref was frozen at navigation time. |
| Dedupe | A component `useQuery` for the same `(hash, variables)` joins the store that the loader's request started, so the page renders the loader's request and issues none of its own. |
| Errors | A transport rejection, or a settled result carrying any non-`CacheOnly`-miss error, throws `QueryLoaderError` (a `partial` artifact accepts errors next to the data it resolved). The router puts it on the loader's `error` ref and reports it through `router.onError`; there is no `onDataLoaderError` hook. |
| Expected errors | The loader passes `errors: true` to `defineBasicLoader`, which is what makes `DataLoaderPlugin({ errors: [...] })` apply: vue-router consults that list only when the loader opted in. With no list configured, a failed query still fails the navigation, as an unopted-in loader does. |
| Redirects | Throw `reroute({ name, params })` to cancel the navigation and redirect. |
| Abort | An aborted navigation's rejection is rethrown unchanged so the loader machinery swallows it; it is not wrapped in `QueryLoaderError`. |
| Caching | The router's loader cache is irrelevant: the basic loader has no cache of its own and its `key` is only an SSR hydration slot. |
| SSR | Loaders run during the server navigation. The experimental package never assigns `SERVER_INITIAL_DATA_KEY`, so payload serialization is ours: `client.serialize()` after render. See [ssr.md](ssr.md). |

## Preloading

`prefetch(client, artifact, variables, { policy?, signal? })` is the imperative preload surface, for
hover, idle or a guard. It shares the client's §5.6 in-flight table with every other request, so a
prefetch that races a component's `useQuery` is one wire request. `QueryLoaderOptions.enabled` is the
flag for skipping the request on routes that cannot satisfy a precondition.

## Related pages

- [getting-started.md](getting-started.md) for the client module the loader is constructed with.
- [ssr.md](ssr.md) for the per-request client and the serialize/hydrate contract.
- [api-reference.md](api-reference.md) for the exports that exist today.
