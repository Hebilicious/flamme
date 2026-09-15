/**
 * The app's router: `createFlammeRouter` over the generated route table plus the one hand-written
 * route the file tree cannot express.
 *
 * `src/pages/**` is the route table and `flamme()` writes it to `$flamme/routes`, so this module is
 * the one place a caller names the generated module - and it only re-exports the generated-router
 * factory, so `src/main.ts` and the test helpers mount the same wiring.
 *
 * There is no route table to build and no loader list to write: the generator owns both.
 * {@link handwrittenRoutes} is the exception, and it is deliberately one record with no component
 * and no document. `stripLoaders` is the test-only seam that reproduces the page-owned read
 * (behaviour 6's pending first paint); the app never uses it.
 */
import { createFlammeRouter, type FlammeRoute, type FlammeRouter } from '@flamme/router/auto';
import type { Client } from '@flamme/runtime';
import type { RouteLocation, RouteLocationRaw, RouterHistory } from 'vue-router';

import { records } from '$flamme/routes';

export { createFlammeRouter };
export type { FlammeRoute, FlammeRouter };

/**
 * The routes `src/pages/**` cannot express: one record, the app's legacy species URL.
 *
 * `/pokemon/:id` was this app's URL before the pages tree existed. It is a **redirect** to the
 * generated page: it renders nothing, declares no document and owns no loader, so the generated
 * `[[id]]` record loads the species after the redirect (one `Info` request, and the same page
 * component). It is the composition rule set in one record: it **nests under the generated
 * `+layout` record** by `parent`, and its `path` is one no generated record owns, so it is
 * reachable rather than colliding (`FLM4017` would say so).
 *
 * A project with no `src/pages` passes records like this alone; this app passes them *beside* the
 * generated table, which is the case that needs the name/parent/path rules.
 */
export const handwrittenRoutes: readonly FlammeRoute[] = [
  {
    name: 'legacy-species',
    path: '/pokemon/:id',
    parent: '+layout',
    meta: { flamme: 'page' },
    redirect: (to: RouteLocation): RouteLocationRaw => ({
      name: '[[id]]',
      params: { id: String(to.params['id']) },
    }),
  },
];

/** Options for {@link createAppRouter}: the client the generated loaders bind to, and the history. */
export interface AppRouterOptions {
  /** The app's client; every generated loader is bound to it here, once. */
  readonly client: Client;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /**
   * Run the generated loaders during navigation. Default `true`.
   *
   * `false` is the test-only pending-paint variant: the navigation guard runs none of them, so the
   * page mounts on an empty cache and its own read (through the same generated loader, which the
   * record still carries) is what fills it in. That is behaviour 6's shimmer, and the app never uses
   * it.
   */
  readonly loaders?: boolean;
}

/** The app's router, as `main.ts` and the test helpers build it. */
export async function createAppRouter(
  options: AppRouterOptions,
): Promise<FlammeRouter & { readonly routes: readonly FlammeRoute[] }> {
  // `$flamme/routes` exports `records`, the flat generated table (`defineFlammeRoutes` is what
  // nests it), so `createAppRouter` can reshape a record for a test and still hand vue-router a
  // single, well-formed table.
  const routes = options.loaders === false ? stripLoaders(records) : records;
  const created = await createFlammeRouter({
    client: options.client,
    ...(options.history === undefined ? {} : { history: options.history }),
    routes,
    handwritten: handwrittenRoutes,
  });
  // `created.routes` is the composed flat table (`routes` option + `handwritten`), which is what a
  // test asserting the composition reads
  return { ...created };
}

/**
 * The generated records with their loaders moved out of the navigation guard's list, for the
 * pending-paint case: the page still renders the same generated read through `usePageQuery()`, but
 * the request is the page's own, so the first paint is the loading state.
 *
 * A **composed** record already carries its own document loaders in `unattachedLoaders` (what
 * `defineFlammeRoutes` materialises into `meta.pageLoaders`, the list `usePageQuery()` reads
 * first): clearing `loaders` is enough, and moving the composed loader in instead would replace the
 * page's own read with the whole chain, so one record would read another record's document.
 */
export function stripLoaders(generated: readonly FlammeRoute[]): readonly FlammeRoute[] {
  return generated.map((route) => ({
    ...route,
    loaders: [],
    ...(route.loaders === undefined || route.unattachedLoaders !== undefined
      ? {}
      : { unattachedLoaders: route.loaders }),
  }));
}
