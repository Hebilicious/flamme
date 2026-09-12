/**
 * `@flamme/router/auto` — the invisible call site (REQ-3).
 *
 * This is the entry point the generated `$flamme/routes` shim and the app's `main.ts` import, so
 * neither of them names a document, a loader, a client or a variables getter:
 *
 * ```ts
 * // main.ts — the client is named once, and that is all
 * import { createFlammeRouter } from '@flamme/router/auto'
 * const { router, dataLoader } = createFlammeRouter({ client, history: createWebHistory() })
 * ```
 * ```vue
 * <!-- src/pages/[[id]].vue — no loader import, no client, no variables getter -->
 * <script setup lang="ts">
 * const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery()
 * </script>
 * ```
 *
 * The generated route module carries `meta.loaders` (so the navigation guard runs the loaders) and
 * `meta.flamme` (`'page'` or `'layout'`), which is what {@link usePageQuery} reads to find the
 * loader of the page that is rendering. The explicit API in the package's main entry
 * (`createRouteLoaders`, `queryLoader`, `useRouteQuery`, `prefetchFragment`) is unchanged and stays
 * the escape hatch for routes that do not follow the convention.
 *
 * The route *generator* is deliberately **not** part of this entry: it is Node-side code (it reads
 * the page tree and imports `@flamme/core`), and a browser bundle that pulled it in would drag the
 * compiler and its parser into the app. `@flamme/router/codegen` is where `@flamme/vite` imports it
 * from.
 */

import type { Artifact, ArtifactData, Client } from '@flamme/runtime';
import type { Router, RouterHistory } from 'vue-router';

import { defineFlammeRoutes, type FlammeRoute } from './define.js';
import { QueryLoaderError, type RouteQueryLoader } from './loader.js';
import { useRouteQuery, type RouteQueryHandle, type UseRouteQueryOptions } from './query.js';
import { createMemoryHistory, createRouter, createWebHistory, useRoute } from './vue-router.js';

export { DataLoaderPlugin, QueryLoaderError, reroute } from './loader.js';
export type { RouteQueryDefinition, RouteQueryLoader } from './loader.js';
export { createPageLoader, defineFlammeRoutes } from './define.js';
export type { FlammeLoaderDefinition, FlammeRoute, PageLoader } from './define.js';
export type { RouteQueryHandle, UseRouteQueryOptions } from './query.js';

/**
 * The build-time registry of the pages a **specific app** declares, which is what makes
 * `usePageQuery()` typed without an argument.
 *
 * The generated `$flamme/routes` module augments this interface, one entry per page, with the loader
 * that page's query produces:
 *
 * ```ts
 * declare global {
 *   interface FlammeGeneratedRoutes {
 *     readonly '[id]': typeof pageLoader
 *   }
 * }
 * ```
 *
 * `usePageQuery()` is typed against `FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes]`, so a page
 * with a query gets that query's exact `data`/`errors`/pagination surface and nothing else. The
 * registry is empty until the generated module augments it, so an app that never runs the generator
 * has no page query to type (`never`) - and `usePageQuery()` would report `FLM4010` at runtime.
 */
export interface FlammeGeneratedRoutes {}

/**
 * The data type of the page the generated registry declares. An app that never ran the generator
 * leaves the registry empty, so this is `never`: `usePageQuery()` has nothing to return there, which
 * is exactly what the runtime reports (`FLM4010`).
 */
type GeneratedData = FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes];

/**
 * The data type one page's query produces. The generated module types each entry of its page
 * registry with this, which is what makes `usePageQuery()`'s return type exact without either side
 * naming a document:
 *
 * ```ts
 * export const pageQueries = { '[id]': null as unknown as PageData<typeof Species> } as const
 * ```
 */
export type PageData<A extends Artifact<'query'>> = ArtifactData<A>;

/** What `usePageQuery()` accepts: the `useQuery` switches, exactly as `useRouteQuery` takes them. */
export type UsePageQueryOptions = UseRouteQueryOptions;

/**
 * The current page's own query, with no argument (REQ-3).
 *
 * ```vue
 * <script setup lang="ts">
 * const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery()
 * </script>
 * ```
 *
 * The loader comes from the route the component is rendering under: the deepest matched record whose
 * `meta.flamme` is `'page'`. Layout records are skipped deliberately, so a page and its layout may
 * each declare a query and neither call site has to say which one it means. A page whose query the
 * generator never saw throws a message that says so, because there is nothing sensible to return.
 */
export function usePageQuery(options?: UsePageQueryOptions): RouteQueryHandle<GeneratedData> {
  // vue-router's `meta` is untyped, so the loader is re-typed once here: the generated registry
  // above is the assertion that this page's loader carries this page's data (the same narrow the
  // generated `pageQueries` map performs at its own boundary).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generated registry is the type of this route's loader
  const loader = pageLoader() as RouteQueryLoader<GeneratedData>;
  return useRouteQuery(loader, options ?? {});
}

/** The page loader of the route currently rendering, from vue-router's own route records. */
function pageLoader(): RouteQueryLoader<unknown> {
  const route = useRoute();
  const matched = [...route.matched].toReversed();
  for (const record of matched) {
    const meta: unknown = record.meta;
    if (typeof meta !== 'object' || meta === null || Reflect.get(meta, 'flamme') !== 'page') {
      continue;
    }
    // `meta.loaders` is the navigation guard's list; `meta.pageLoaders` holds a loader the record
    // keeps out of that list (a test's pending-paint mount), which the page still renders through
    for (const member of ['pageLoaders', 'loaders'] as const) {
      const list: unknown = Reflect.get(meta, member);
      const first = Array.isArray(list) ? list[0] : undefined;
      if (isRouteLoader(first)) {
        return first;
      }
    }
    throw new Error(
      `The route "${record.path}" is a page but carries no loader (FLM4010). A page ` +
        'declares a query with a colocated document, a graphql() tag or a <gql> block; a page ' +
        'with no query renders without usePageQuery().',
    );
  }
  throw new Error(
    `usePageQuery() found no page record for "${route.path}" (FLM4010). Call it from a ` +
      'component rendered by a generated route, and install the router with ' +
      '`createFlammeRouter()` from `@flamme/router/auto`.',
  );
}

/** `true` for a value that is a route query loader (a callable carrying its artifact). */
function isRouteLoader(value: unknown): value is RouteQueryLoader<unknown> {
  if (typeof value !== 'function') {
    return false;
  }
  const artifact: unknown = Reflect.get(value, 'artifact');
  return typeof artifact === 'object' && artifact !== null;
}

/** The options {@link createFlammeRouter} takes. */
export interface FlammeRouterOptions {
  /** The app's client; every generated loader is bound to it here, once. */
  readonly client: Client;
  /** Defaults to `createWebHistory()`; tests pass a memory history. */
  readonly history?: RouterHistory;
  /**
   * The generated route table. Defaults to `$flamme/routes`, which the Flamme Vite plugin (or the
   * CLI) generates and the `$flamme` alias resolves. Pass it explicitly in a test or in a bundle
   * that has no `$flamme` alias.
   */
  readonly routes?: readonly FlammeRoute[] | undefined;
}

/** What {@link createFlammeRouter} returns. */
export interface FlammeRouter {
  /** The vue-router instance, with every generated loader in its records' `meta.loaders`. */
  readonly router: Router;
  /**
   * Builds the `DataLoaderPlugin` options for this router. The plugin has to be installed on the app
   * **before** the router and it takes the router as an argument, which is why this is a function:
   *
   * ```ts
   * app.use(DataLoaderPlugin, dataLoader())
   * app.use(router)
   * ```
   *
   * `QueryLoaderError` is listed as an expected error, so a failed page read renders the page's own
   * error state instead of cancelling the navigation (the Pokédex's out-of-range id).
   */
  readonly dataLoader: () => {
    readonly router: Router;
    readonly errors: (typeof QueryLoaderError)[];
  };
}

/**
 * Builds the app's router from the generated route table: the one call `main.ts` makes.
 *
 * ```ts
 * const { router, dataLoader } = await createFlammeRouter({ client, history: createWebHistory() })
 * ```
 *
 * Asynchronous because reading the generated route table is a module import. A factory rather than a
 * module singleton, because a router belongs to one app and one client (one client per page load,
 * spec §8.11).
 */
export async function createFlammeRouter(options: FlammeRouterOptions): Promise<FlammeRouter> {
  const routes = options.routes ?? (await generatedRoutes());
  const router = createRouter({
    history: options.history ?? createWebHistory(),
    routes: defineFlammeRoutes(routes, options.client),
  });
  // a plain closure rather than a method: `const { dataLoader } = createFlammeRouter(…)` is the
  // documented call shape, and a method would lose its receiver there
  const dataLoader = (): {
    readonly router: Router;
    readonly errors: (typeof QueryLoaderError)[];
  } => ({ router, errors: [QueryLoaderError] });
  return { router, dataLoader };
}

/**
 * The generated route table, installed by the `$flamme/auto-routes` shim.
 *
 * `@flamme/router` cannot statically import a file that does not exist when the package is
 * compiled, so {@link createFlammeRouter} imports the shim dynamically and the shim calls this once
 * at import time. The Flamme Vite plugin rewrites that dynamic import into a static one, so the
 * generated tree is part of the bundle; without the plugin, the dynamic import fails and the error
 * below is what the app sees.
 */
let generated: readonly FlammeRoute[] | undefined;

/**
 * Installs the generated route table. Called by the generated `$flamme/auto-routes` shim:
 *
 * ```ts
 * import { setGeneratedRoutes } from '@flamme/router/auto'
 * import routes from '$flamme/routes'
 * setGeneratedRoutes(routes)
 * ```
 */
export function setGeneratedRoutes(routes: readonly FlammeRoute[]): void {
  generated = routes;
}

/** The `$flamme/auto-routes` specifier the Vite plugin generates and this module imports. */
const GENERATED_SHIM_ID = '$flamme/auto-routes';

/** The generated routes the alias serves, or `undefined` when no shim ran. */
async function generatedRoutes(): Promise<readonly FlammeRoute[]> {
  if (generated === undefined) {
    try {
      // the generated shim's only job is to call `setGeneratedRoutes`; its namespace is not read
      await import(/* @vite-ignore */ GENERATED_SHIM_ID);
    } catch (error) {
      throw new Error(
        'No generated routes were found (FLM4011). `createFlammeRouter()` without an explicit ' +
          '`routes` option reads the `$flamme/auto-routes` shim, which exists only after ' +
          '`flamme generate` ran with the Flamme Vite plugin (or the CLI) and only resolves inside ' +
          'a bundle that carries the `$flamme` alias. Pass `routes` explicitly outside that setup.',
        { cause: error },
      );
    }
  }
  if (generated === undefined) {
    throw new Error(
      'The generated `$flamme/auto-routes` shim loaded without a route table (FLM4011). Re-run ' +
        '`flamme generate`; the generated tree is stale or hand-edited.',
    );
  }
  return generated;
}

export { createMemoryHistory, createRouter, createWebHistory };
