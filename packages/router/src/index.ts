/**
 * `@houdini-vue/router` — the bridge between a route and a GraphQL query, built on vue-router's
 * experimental data loaders (D9, spec §11).
 *
 * This entry re-exports the adapter and never imports `vue-router/experimental` itself: every
 * experimental import lives in `./loader.js` (spec §2.2 rule 5). `DataLoaderPlugin` is re-exported
 * so an app installs the plugin from this package instead of reaching into the experimental
 * subpath, and `reroute` is re-exported so redirects from a loader keep the single-import invariant.
 */

/** The plugin that registers the loader navigation guards; install it before the router. */
export {
  DataLoaderPlugin,
  /** The typed error a failed query surfaces through the loader's `error` ref and `router.onError`. */
  QueryLoaderError,
  /** Imperatively fetches a query into the cache (hover, idle, a guard), deduplicated by the client. */
  prefetch,
  /** Creates a basic data loader that seeds and follows the client's cache for one query. */
  queryLoader,
  /** Redirects (or cancels) a navigation from inside a loader. */
  reroute,
} from './loader.js';

/** The adapter's public types: the loader result, its options and `prefetch` options. */
export type { PrefetchOptions, QueryLoader, QueryLoaderOptions } from './loader.js';
