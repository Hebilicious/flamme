# Router integration

> **Not yet implemented. Design only.**
>
> `@houdini-vue/router` on branch `slice/contracts` is a placeholder. Its entire public surface is:
>
> - `interface PlaceholderRouteStore { readonly name: string; keys(): readonly string[] }`
> - `interface RouteLoader { readonly name: string; load(): PlaceholderRouteStore }`
> - `function createRouteLoader(name: string): RouteLoader`, which returns an empty store
>
> The module doc says "navigation guards and route-level loaders land with `slice/router-loaders`".
> There is no `src/loader.ts`, `queryLoader`, `prefetch`, `QueryLoaderError` or `reroute`, and
> `packages/router/package.json` does not depend on `vue-router`.
>
> Everything below is the design from `spec/spec.md` §11 and `spec/decisions.md` D9. It is written so the
> page can be checked against the slice when it lands. Do not treat it as a description of working code.

## What it will be

One thin adapter package that wraps `vue-router`'s experimental data loaders. It uses level 1
integration (`defineBasicLoader`), whose only contract is "return the data", rather than reimplementing
the loader internals (`LOADER_ENTRIES_KEY`, `STAGED_NO_VALUE`, `entry.commit`,
`IS_USE_DATA_LOADER_KEY`), none of which are public API.

The package will pin `vue-router >= 5.0.0` and import `vue-router/experimental` in exactly one file
(`src/loader.ts`), so the rest of the package and any consumer stays off the experimental subpath.

## Planned API

```ts
// packages/router/src/loader.ts: the only file that imports `vue-router/experimental`.
import { defineBasicLoader, reroute } from 'vue-router/experimental';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

export interface QueryLoaderOptions<A extends Artifact<'query', unknown, unknown>> {
  readonly client: Client;
  readonly artifact: A;
  /** Static variables, or a function of the resolved route. */
  readonly variables?: ArtifactInput<A> | ((route: RouteLocationNormalizedLoaded) => ArtifactInput<A>);
  readonly policy?: CachePolicy;
  /** Skip the request for routes that cannot satisfy a precondition. */
  readonly enabled?: (route: RouteLocationNormalizedLoaded) => boolean;
}

export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[];
}

export { reroute };

export function queryLoader<A extends Artifact<'query', unknown, unknown>>(
  options: QueryLoaderOptions<A>,
): ReturnType<typeof defineBasicLoader<ArtifactData<A>>>;

export function prefetch<A extends Artifact<'query', unknown, unknown>>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
): Promise<QueryResult<ArtifactData<A>>>;
```

The package index will re-export `queryLoader`, `prefetch`, `QueryLoaderError`, `reroute` and the type
`QueryLoaderOptions`, and will not import `vue-router/experimental` itself.

`queryLoader` takes an options object rather than `(artifact, variables)` because a loader runs during
navigation, outside any component, so it has no injection context and the client must be passed
explicitly. The spec's §11.1 text calls this "a deviation from a binding decision that needs the D9
amendment"; `spec/decisions.md` D9 already documents the options-object shape, so that caveat is stale.

## Planned usage

```ts
// src/routes/[[id]]/+page.ts
import { queryLoader } from '@houdini-vue/router';
import { Info } from '$houdini-vue';
import { client } from '../client';

export const useInfo = queryLoader({
  client,
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
});
```

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Info } from '$houdini-vue';
import { useInfo } from './+page';

const props = defineProps<{ id: number }>();

// The loader already seeded the cache during navigation; this is a cache hit, not a request.
const { data } = useQuery(Info, () => ({ id: props.id }));
</script>
```

## Planned semantics

| Concern | Behavior |
| --- | --- |
| Install order | `app.use(DataLoaderPlugin, { router })` before the router is installed; the plugin registers the navigation guards. |
| Loader context | Only `{ signal }`. No `from`, no `onCollected`, no deferred keys. |
| Variables | Resolved from the resolved route, so an optional param default such as `Number(route.params.id ?? 1)` is the loader's job. |
| Request | `client.query(artifact, { variables, policy, signal })`, with `context.signal` bridged into the request's `AbortController` so a canceled navigation aborts the fetch. |
| Returned data | The cache read result the client just wrote. The loader's `data` ref is a seed, not the source of truth. |
| Commit mode | The loader default, `after-load`; the adapter never touches `entry.commit`. |
| Live updates | The component's `useQuery` subscribes to the cache, so a later mutation updates the component even though the loader's ref was frozen at navigation time. |
| Dedupe | A component `useQuery` for the same `(hash, variables)` joins the in-flight request or hits the complete, non-stale cache entry; the loader does not coordinate. |
| Errors | A response with errors and no data throws `QueryLoaderError`; the router puts it on the loader's `error` ref and reports it through `router.onError`. There is no `onDataLoaderError` hook and no `errors` option. |
| Redirects | Throw `reroute({ name, params })` to cancel the navigation and redirect. |
| Abort | An aborted navigation's rejection is rethrown unchanged so the loader machinery swallows it; it must not be wrapped in `QueryLoaderError`. |
| Caching | The router's loader cache is irrelevant: the basic loader has no cache of its own and its `key` is only an SSR hydration slot. |
| SSR | Loaders run during the server navigation. The experimental package never assigns `SERVER_INITIAL_DATA_KEY`, so payload serialization is ours: `client.serialize()` after render. See [ssr.md](ssr.md). |

## Preloading

The only planned preload surface is the imperative `prefetch(client, artifact, variables, { policy?, signal? })`,
intended for hover, idle or a guard. `QueryLoaderOptions.enabled` is the flag for skipping the request
on routes that cannot satisfy a precondition.

## Related pages

- [getting-started.md](getting-started.md) for the client module the loader is constructed with.
- [ssr.md](ssr.md) for the per-request client and the serialize/hydrate contract.
- [api-reference.md](api-reference.md) for the exports that exist today.
