/**
 * `@houdini-vue/router` — vue-router data-loader adapter.
 *
 * Scaffolding placeholder: navigation guards and route-level loaders land here.
 */
import { createStore, type RuntimeStore } from '@houdini-vue/runtime';

/** Loader returned by {@link createRouteLoader}. */
export interface RouteLoader {
  /** Route name the loader is bound to. */
  readonly name: string;
  /** Creates the store backing the route. */
  load(): RuntimeStore;
}

/** Creates a data loader for a single route. */
export function createRouteLoader(name: string): RouteLoader {
  return {
    name,
    load: () => createStore(name),
  };
}
