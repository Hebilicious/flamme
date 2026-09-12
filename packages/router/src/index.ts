/**
 * `@houdini-vue/router` — vue-router data-loader adapter.
 *
 * Scaffolding placeholder: navigation guards and route-level loaders land with
 * `slice/router-loaders`. This module deliberately imports no workspace package,
 * so another slice replacing a contract cannot break it.
 */

/**
 * The store a route loader hands back.
 *
 * Scaffolding placeholder for the runtime store contract; `slice/router-loaders`
 * replaces it with the real store type.
 */
export interface PlaceholderRouteStore {
  /** Store identifier, matching the route name. */
  readonly name: string;
  /** Keys currently held by the store, empty until the real loader lands. */
  keys(): readonly string[];
}

/** Loader returned by {@link createRouteLoader}. */
export interface RouteLoader {
  /** Route name the loader is bound to. */
  readonly name: string;
  /** Creates the store backing the route. */
  load(): PlaceholderRouteStore;
}

/**
 * Creates a data loader for a single route.
 *
 * Scaffolding placeholder replaced by `slice/router-loaders`: the store it
 * creates is empty, so no route data is loaded yet.
 */
export function createRouteLoader(name: string): RouteLoader {
  return {
    name,
    load: () => ({ name, keys: () => [] }),
  };
}
