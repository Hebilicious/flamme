/**
 * The app's router.
 *
 * One route, the example's `/[[id]]` (`research/pokedex-example-spec.md` B): an optional `id` segment
 * that defaults to `1` in the route's `props` function. The species panel and the favourites bar both
 * live under this route, so the bar outlives navigation between species (spec §14.1 row 8).
 *
 * The route carries the `Info` document's data loader in `meta.loaders` (REQ-4.1): `queryLoader`
 * runs during navigation, so the request is issued before the page renders and the component's
 * `useQuery` reads the warm cache instead of issuing it. `DataLoaderPlugin` is installed with the
 * same router instance in `main.ts`; without it the loader is ignored, which is why the page keeps
 * `useQuery` as its render source rather than the loader's own `data`.
 */
import { QueryLoaderError, queryLoader } from '@houdini-vue/router';
import type { DataLoaderPlugin } from '@houdini-vue/router';
import type { Client } from '@houdini-vue/runtime';
import { Info } from '$houdini-vue';
import { createRouter, createWebHistory, type Router, type RouterHistory } from 'vue-router';

import SpeciesPage from './pages/SpeciesPage.vue';

/** The `id` the route resolves to when the segment is absent. */
export const DEFAULT_SPECIES_ID = 1;

/**
 * Reads a route param as an integer. A missing or non-numeric segment falls back to the default
 * (spec §11.2 resolves `[[id]]` with `Number(route.params.id ?? 1)`); an out-of-range id is passed
 * through so the fixture answers with its `No Pokémon found with id N` error and the page renders
 * the error view (PoC behaviour 1).
 */
export function speciesIdOf(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) ? parsed : DEFAULT_SPECIES_ID;
}

/** Options for {@link createAppRouter}: the client the loader queries through, and the history. */
export interface AppRouterOptions {
  /** The app's client; a loader runs outside any component, so it is passed explicitly. */
  readonly client: Client;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /**
   * Install the route's `Info` loader. Default `true` (REQ-4.1). `false` builds the route without
   * one, which is what exercises the page's own `useQuery` as the only read (behaviour 6's pending
   * paint); it is not a production configuration.
   */
  readonly loaders?: boolean;
}

/** The options `app.use(DataLoaderPlugin, …)` takes, without reaching into `vue-router/experimental`. */
export type DataLoaderOptions = Parameters<typeof DataLoaderPlugin>[1];

/**
 * The `DataLoaderPlugin` install the app uses.
 *
 * A failed `Info` is the page's own business: the error view is rendered from `useQuery`'s errors
 * (behaviour 1's out-of-range id), so a `QueryLoaderError` must not abort the navigation. Without
 * this, `router.push('/152')` rejects and the application never reaches the error view.
 */
export function dataLoaderOptions(router: Router): DataLoaderOptions {
  return { router, errors: [QueryLoaderError] };
}

/**
 * Builds the app's router. A factory (not a module singleton) so every page load and every test gets
 * its own client, history and loader. The loader's variables resolve through the same
 * {@link speciesIdOf} the route's `props` function uses, so the loader's request and the component's
 * `useQuery` share one `(hash, variables)` entry in the client's in-flight table.
 */
export function createAppRouter(options: AppRouterOptions): Router {
  const withLoader = options.loaders ?? true;
  const info = withLoader
    ? queryLoader({
        client: options.client,
        artifact: Info,
        variables: (route) => ({ id: speciesIdOf(route.params['id']) }),
      })
    : undefined;

  return createRouter({
    history: options.history ?? createWebHistory(),
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: SpeciesPage,
        meta: info === undefined ? {} : { loaders: [info] },
        props: (route) => ({ id: speciesIdOf(route.params['id']) }),
      },
    ],
  });
}
