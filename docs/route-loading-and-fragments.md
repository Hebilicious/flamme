# Route loading and fragments

This guide is the reason `@flamme/router` exists: a navigation should cost one request per document,
and every fragment a component reads on that page should already be in the cache by the time the
component mounts. No waterfall, no spinner on the page you asked for.

It is written against the shipped API in `packages/router/src/` and the measurements in
`research/loader-fragments-report.md`, which name the test that proves each claim.

## The problem: a page that fetches after it is shown

The naive wiring puts the query in the page component:

```vue
<script setup lang="ts">
const { data, fetching } = useQuery(Info, () => ({ id: props.id }));
</script>
```

Three things are wrong with it, and they get worse as the page grows.

**The request starts after navigation is committed.** The URL changes, the component mounts, and
only then does `setup()` run and the request go out. The user sees the new route with a spinner.

**Every component starts its own.** A page with a header query, a body query and a sidebar query
issues them in sequence, because each component mounts and fetches on its own.

**Fragment children cannot contribute.** A child that declares its own fragment has no request of
its own to make; it depends on a parent's selection reaching its record. If nothing issued that
request before the child mounted, the child renders empty.

## The model: the loader owns the read, the page renders it

Move the query to a route loader and give the page a handle on it:

- **The loader** is built once per app, bound to the client, and listed on the route. The navigation
  guard runs it, so the request is in flight while the router resolves the navigation.
- **The page** calls `useRouteQuery(loader)` instead of `useQuery`. It names the loader, never the
  document, the variables or the client, and it gets `useQuery`'s whole handle back.
- **Fragment children** call `useFragment` as they always did. Their data is already in the cache
  because the loader's document spread their fragment, so they issue nothing.

::: diagram The route-loading sequence
  click a link            router                loader (meta.loaders)        cache
  ------------            ------                ---------------------        -----
  push('/2')  --------->  resolve route
                          guard runs  -------->  resolve variables from the
                                                 resolved route: { id: 2 }
                                                        |
                                                 subscribe to the document's
                                                 cache read (live updates)
                                                        |
                                                 client.query(Info, { id: 2 })  --> 1 request
                                                        |
                                                 write the response  --------->  records:
                                                 data = cache read                 Species:2
                                                        |                          _ROOT_
                          navigation            <------+
                          commits
                                |
                                v
  SpeciesPage mounts ----> useRouteQuery(loader) ---> render from the cache
                                                          (no request)
        |
        +-- Sprite.vue           useFragment(SpriteInfo)      -> cache hit
        +-- SpeciesPreview.vue   useFragment(SpeciesPreview)  -> cache hit
        +-- MoveBrowser.vue      reads Info's own fields      -> cache hit

  A second navigation to /1 while /2 is in flight aborts the /2 request
  (context.signal), and back/forward re-renders from the cache with 0 requests.
:::

## The API you need

```ts:@flamme/router
/** Binds the client once. Every loader from the factory needs no client argument. */
export function createRouteLoaders(client: Client): RouteLoaders;

export interface RouteLoaders {
  readonly client: Client;
  query<A extends Artifact<'query'>>(options: QueryDefinitionOptions<A>): RouteQueryLoader<ArtifactData<A>>;
  prefetch<A extends Artifact<'query'>>(artifact: A, variables: ArtifactInput<A>, options?: PrefetchOptions):
    Promise<QueryResult<ArtifactData<A>>>;
  prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
    fragment: F,
    reference: FragmentReference | null | undefined,
    options: PrefetchFragmentOptions<P>,
  ): Promise<QueryResult<ArtifactData<F>>>;
}

/** The app's own declaration of its loader map, and the key it is provided under. */
export function routeLoadersKey<TMap extends object>(): InjectionKey<TMap>;
export function useRouteLoaders<TMap extends object>(key: InjectionKey<TMap>): TMap;

/** The page's handle: `useQuery`'s, with the loader's failure merged into `errors`. */
export function useRouteQuery<TData>(
  loader: RouteQueryLoader<TData>,
  options?: { readonly fetchOnMount?: boolean; readonly keepPreviousData?: boolean },
): RouteQueryHandle<TData>;

export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[];
}

export { DataLoaderPlugin, reroute };
```

`useRouteQuery` returns every `useQuery` member with the same meaning (`data`, `errors`, `fetching`,
`partial`, `stale`, `source`, `variables`, `pageInfo`, `hasNextPage`, `loadNextPage`, `refetch`, and
so on) plus `loaderError`, the loader's own `QueryLoaderError` or `null`. `errors` is a `ComputedRef`
rather than a `ShallowRef` because it is the union of the read's errors and the loader's,
deduplicated by message: the page's read of the same document reports the same GraphQL errors, so a
plain concatenation would render every message twice.

## Step 1: bind the client to a loader map

```ts:src/loaders.ts
import { createRouteLoaders, routeLoadersKey, useRouteLoaders } from '@flamme/router';
import type { RouteLoaders, RouteQueryLoader } from '@flamme/router';
import type { Client } from '@flamme/runtime';
import { Info, SpeciesPreview, type Info$result } from '$flamme';
import { speciesIdOf } from './species-id.js';

export interface AppLoaders extends RouteLoaders {
  readonly info: RouteQueryLoader<Info$result>;
}

export const LOADERS_KEY = routeLoadersKey<AppLoaders>();

export function createAppLoaders(client: Client): AppLoaders {
  const loaders = createRouteLoaders(client);
  return {
    ...loaders, // client, prefetch, prefetchFragment
    info: loaders.query({
      artifact: Info,
      // The same mapping the route's `props` function uses, so the id the loader
      // fetches and the id the page renders cannot disagree.
      variables: (route) => ({ id: speciesIdOf(route.params['id']) }),
    }),
  };
}

export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY);
}
```

`createRouteLoaders` exists because a loader runs during navigation, outside any component: it has no
injection context, so `useFlamme()` is not available and the client has to be bound somewhere. The
factory is that somewhere, once.

The injection key rather than a module-scope export is deliberate: a loader belongs to the client of
one app (one client per page load, one per request on the server), so a module-scope loader could not
exist before its client does.

## Step 2: list the loader on the route

```ts:src/router.ts
import { QueryLoaderError } from '@flamme/router';
import { createRouter, createWebHistory, type Router, type RouterHistory } from 'vue-router';
import type { Client } from '@flamme/runtime';
import SpeciesPage from './pages/SpeciesPage.vue';
import { createAppLoaders, type AppLoaders } from './loaders.js';
import { speciesIdOf } from './species-id.js';

export function createAppRouter(options: { readonly client: Client; readonly history?: RouterHistory }) {
  const loaders = createAppLoaders(options.client);
  const router = createRouter({
    history: options.history ?? createWebHistory(),
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: SpeciesPage,
        meta: { loaders: [loaders.info] },
        props: (route) => ({ id: speciesIdOf(route.params['id']) }),
      },
    ],
  });
  return { router, loaders };
}

/** A failed read is the page's business: the error view renders it, the navigation continues. */
export function dataLoaderOptions(router: Router) {
  return { router, errors: [QueryLoaderError] };
}
```

```ts:src/main.ts
const flamme = createAppClient();
const { router, loaders } = createAppRouter({ client: flamme.client });
const app = createApp(App);

app.use(flamme.plugin);
app.provide(LOADERS_KEY, loaders);
app.use(DataLoaderPlugin, dataLoaderOptions(router));   // before the router
app.use(router);
app.mount('#app');
```

The install order is not stylistic. `DataLoaderPlugin` registers the navigation guards that run
`meta.loaders`, and it creates the per-router entry a loader's refs live in; installed after the
router, the loader never runs. Without the plugin at all, `useRouteQuery` throws with a message
naming the install order rather than failing deep inside vue-router.

## Step 3: render the loader's read

```vue:src/pages/SpeciesPage.vue
<script setup lang="ts">
import { computed } from 'vue';
import { useRouteQuery } from '@flamme/router';
import { isLoaded } from '@flamme/vue';
import { useAppLoaders } from '../loaders.js';

const {
  data, errors, fetching, refetch,
  hasNextPage, hasPreviousPage, loadingNextPage, loadingPreviousPage,
  loadNextPage, loadPreviousPage,
} = useRouteQuery(useAppLoaders().info);

/** `isLoaded` removes the loading frame, so the panels only ever see readable fields. */
const species = computed(() => {
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});
</script>
```

The page now declares the query **zero** times. The document, the variables and the policy live in
`loaders.ts`, and the handle is `useQuery`'s, so paging, `refetch` and the result flags behave
exactly as they do without a router.

## What it costs: the request counts

These are the assertions in `apps/pokedex/test/route-query.test.ts`, mounted through the app's real
router with a real client and a counting transport, so the numbers are wire requests rather than
cache reads. `mountRoute` mounts `SpeciesPage` with no layout, so the count is the page's.

| Scenario | Requests | Test |
| --- | --- | --- |
| Navigate to `/1`: the loader runs, the page mounts with all its fragment children | `['Info']` — 1 | `REQ-1: renders the loader's query from the cache with exactly one request for the navigation` |
| Mount an extra `SpeciesPreview` from a real `$fragments` reference | still 1 | `mounts fragment children after the loader and issues no further request` |
| Whole app (layout plus page): `Favorites` and `Info`, with both the bar's and the page's fragments rendered | `['Favorites', 'Info']` — 2 | `resolves a layout fragment and a page fragment from their own two requests` |
| Mount an extra `FavoritePreview` from the layout's list | still 2 | same |
| Hover an evolution-chain entry that is already in the cache | 0 new | `is a cache read, not a request, when the fragment is already warm` |
| Hover `next` onto a record the page never loaded | 1 new: the fragment prefetch's parent `Info` | `warms a species the page never loaded, and the click that follows costs no request` |
| Click `next` after that hover | 0 new | same |
| `router.back()` from `/2` to `/1` | 0 new | the back/forward cache hit |

The shape behind those numbers: one navigation issues the requests of the **documents it renders**,
and nothing else. Fragments never add a request, because a fragment has no request of its own; it
reaches the cache through the document that spreads it. That is why a page with five fragment
children is still one `Info` request.

## Prefetching a fragment

A fragment with no warm data is warmed by running the document that reaches it, which is why
`prefetchFragment` takes a parent document and its variables as well as the fragment reference:

```ts:src/loaders.ts
/**
 * Hovering a species link warms that species' page through the fragment that page renders first
 * (`SpeciesPreview`).
 */
export function useSpeciesPrefetch(): (id: number) => void {
  const loaders = useAppLoaders();
  return (id: number): void => {
    void loaders
      .prefetchFragment(
        SpeciesPreview,
        { parent: `${SpeciesPreview.rootType}:${String(id)}`, variables: {} },
        { parent: Info, variables: { id } },
      )
      .catch(() => undefined);   // a hover that fails is not an error the page renders
  };
}
```

```vue:src/components/NavLink.vue
<script setup lang="ts">
import { RouterLink, type RouteLocationRaw } from 'vue-router';

const props = withDefaults(
  defineProps<{ readonly to: RouteLocationRaw; readonly disabled?: boolean; readonly prefetch?: () => void }>(),
  { disabled: false },
);
</script>

<template>
  <span v-if="props.disabled" aria-disabled="true"><slot /></span>
  <RouterLink v-else :to="props.to" @mouseenter="props.prefetch?.()"><slot /></RouterLink>
</template>
```

Four behaviours, all covered by `packages/router/test/prefetch-fragment.test.ts` and the `REQ-4`
cases in `apps/pokedex/test/route-query.test.ts`:

- **Already warm is a cache read.** `prefetchFragment` reads the fragment first and returns without a
  request when the data is complete and fresh.
- **It shares the client's one in-flight table.** Two concurrent `prefetchFragment` calls for the
  same `(parent hash, variables)` produce one transport request and both resolve with the data. A
  prefetch racing a component's own `useQuery` joins it too.
- **A partial failure still returns what resolved.** If the parent request fails but the fragment
  read produced data, the promise resolves with that partial read; it rejects only when the read has
  nothing.
- **A reference that is not a `{ parent, variables }` payload addresses no record,** so the read is
  the whole answer and no request is attempted.

`prefetch(client, artifact, variables)` is the whole-query form for a hover, an idle callback or a
navigation guard. It goes through `client.query`, so it dedupes the same way.

## Edge cases

| Situation | Behaviour |
| --- | --- |
| The route param changes without leaving the route (`/1` to `/2`) | The loader re-resolves its variables and refetches: one request per id, and the page keeps the **same component instance** (no remount). Covered by `packages/router/test/loader.test.ts` and `REQ-5`. |
| A second navigation supersedes an in-flight one | The superseded request's `context.signal` is aborted, it never reaches the network, and the loader settles with no error and no loading state. |
| `router.back()` to a page already visited | Zero requests: the cache answers and the loader's `data` is re-read from it. |
| A loader's query fails (an out-of-range id) | With `errors: [QueryLoaderError]` on the plugin, the navigation completes and the failure lives on the handle: `loaderError` is the `QueryLoaderError`, and `errors` is the read's errors plus the loader's, deduplicated. The navigation is not cancelled. |
| A redirect from a loader | Throw `reroute({ path })`, for example from inside `enabled`. The navigation lands on the target, no request is issued for the original route, and the loader's refs settle empty. |
| `enabled: () => false` | The loader skips the request and returns the current cache view, so a route that cannot satisfy a precondition costs nothing. |
| A loader is not listed in `meta.loaders` | The navigation does not run it, and the page's `useRouteQuery` triggers the read at mount instead: the loading-state path. This is what the app's `loaders: false` test mode exercises. |
| A mutation lands while the page is open | The page's own `useRouteQuery` subscribes to the cache, so the component updates even though the loader's ref is a navigation-time seed. |

::: warning One dedupe consequence worth knowing
`refetch()` issued while the handle's initial cache-served send is still in flight joins that
in-flight request and resolves from the cache without a network call. That is the client's
`(hash, variables)` dedupe working as designed, not a loader defect; it is recorded in
`research/loader-fragments-report.md` §7 and would be fixed in `@flamme/runtime` if it ever matters.
:::

## Verified in a browser

`moon run pokedex:build` and then `vite preview` on the production bundle, driven with a browser:

| Action | Result |
| --- | --- |
| Open `/` | Dex 1, flavour text, sprite, chain `/1 /2 /3`, no favourites. |
| Navigate to `/2` | Dex 2, chain names, one move. Two POSTs: `Favorites` and `Info`. |
| Hover `/3` | No new request: species 3 is already in the loaded chain, so its fragment is warm. |
| Click `next` | Dex 5, exactly one new POST (`Info`). |
| Go back | Dex 4 with zero new requests. |

The cold-fragment hover (a hover that has to issue a request) is not reachable in the browser with
this dataset, because every species' evolution chain contains its neighbours and the hovered record
is therefore always warm. The test suite covers that path with a fixture whose chain excludes the
next species.

## Related pages

- [router.md](router.md) for the API reference and the full semantics table.
- [fragments.md](fragments.md) for masking, `$key` and the ` $fragments` marker.
- [cache.md](cache.md) for record ids, subscription granularity and the in-flight table.
- [tutorial-pokedex.md](tutorial-pokedex.md) for the app these numbers come from.
