/**
 * The app's router.
 *
 * One route, the example's `/[[id]]` (`research/pokedex-example-spec.md` B): an optional `id` segment
 * that defaults to `1` in the route's `props` function. The species panel and the favourites bar both
 * live under this route, so the bar outlives navigation between species (spec §14.1 row 8).
 *
 * The route carries the `Info` data loader in `meta.loaders` (REQ-4.1): `queryLoader` runs during
 * navigation, so the request is issued before the page renders. `DataLoaderPlugin` is installed with
 * the same router instance in `main.ts`; without it the loader is ignored by the navigation guard and
 * the page's own read (`useRouteQuery`) is what sends the request.
 *
 * `createAppRouter` returns the loaders alongside the router because a loader is bound to the app's
 * client: `main.ts` provides them so `SpeciesPage` can render the loader's query without naming the
 * document, the variables or the client.
 */
import { QueryLoaderError, type DataLoaderPlugin } from '@flamme/router';
import type { Client } from '@flamme/runtime';
import { createRouter, createWebHistory, type Router, type RouterHistory } from 'vue-router';

import { createAppLoaders, type AppLoaders } from './loaders.js';
import SpeciesPage from './pages/SpeciesPage.vue';
import { DEFAULT_SPECIES_ID, speciesIdOf } from './species-id.js';

export { DEFAULT_SPECIES_ID, speciesIdOf };

/**
 * Options for {@link createAppRouter}: the client the loaders query through, and the history.
 *
 * The client is passed once, here. Every loader, prefetch and page read after it comes from
 * `createRouteLoaders`, so no call site repeats it (REQ-2).
 */
export interface AppRouterOptions {
  /** The app's client; the loaders are bound to it once, at router-creation time. */
  readonly client: Client;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /**
   * List the `Info` loader on the route. Default `true` (REQ-4.1). `false` leaves the loader off
   * `meta.loaders`, so the page's own read (`useRouteQuery(loader)`) is what triggers it at mount:
   * that is what behaviour 6's pending paint needs, and it is not a production configuration.
   */
  readonly loaders?: boolean;
}

/** The app's router and the loaders bound to its client. */
export interface AppRouter {
  /** The router, with `DataLoaderPlugin` installed against it by the caller. */
  readonly router: Router;
  /** The `Info` loader, ready for `meta.loaders` and for `useRouteQuery`. */
  readonly loaders: AppLoaders;
}

/** The options `app.use(DataLoaderPlugin, …)` takes, without reaching into `vue-router/experimental`. */
export type DataLoaderOptions = Parameters<typeof DataLoaderPlugin>[1];

/**
 * The `DataLoaderPlugin` install the app uses.
 *
 * A failed `Info` is the page's own business: the error view is rendered from the handle's errors
 * (behaviour 1's out-of-range id), so a `QueryLoaderError` must not abort the navigation. Without
 * this, `router.push('/152')` rejects and the application never reaches the error view.
 */
export function dataLoaderOptions(router: Router): DataLoaderOptions {
  return { router, errors: [QueryLoaderError] };
}

/**
 * Builds the app's router and its loaders. A factory (not a module singleton) so every page load and
 * every test gets its own client, history and loader. The loader's variables resolve through the same
 * {@link speciesIdOf} the route's `props` function uses, so the loader's request and the page's read
 * share one `(hash, variables)` entry in the client's in-flight table.
 */
export function createAppRouter(options: AppRouterOptions): AppRouter {
  const withLoader = options.loaders ?? true;
  const loaders = createAppLoaders(options.client);

  const router = createRouter({
    history: options.history ?? createWebHistory(),
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: SpeciesPage,
        meta: withLoader ? { loaders: [loaders.info] } : {},
        props: (route) => ({ id: speciesIdOf(route.params['id']) }),
      },
    ],
  });

  return { router, loaders };
}
