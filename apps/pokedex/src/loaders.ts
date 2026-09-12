/**
 * The app's route loaders: the one place the `Info` query is declared, client included.
 *
 * `createAppLoaders(client)` binds the app's client once and returns the loaders. From here on the
 * call sites name neither the client nor the variables:
 *
 * - the router lists `loaders.info` in the route's `meta.loaders`, so the navigation guard runs it;
 * - `SpeciesPage` renders it with `useRouteQuery(useAppLoaders().info)`, so the page declares the
 *   query exactly zero times.
 *
 * The map is provided (`app.provide(LOADERS_KEY, loaders)`) rather than exported as a module value,
 * because a loader belongs to the client of one app (one client per page load, `spec §8.11`) and a
 * module-scope loader could not exist before that client does.
 */
import {
  createRouteLoaders,
  routeLoadersKey,
  useRouteLoaders,
  type RouteLoaders,
  type RouteQueryLoader,
} from '@flamme/router';
import type { Client } from '@flamme/runtime';
import { Info, SpeciesPreview, type Info$result } from '$flamme';

import { speciesIdOf } from './species-id.js';

/**
 * The loaders this app installs, as a page sees them through {@link useAppLoaders}: the client-bound
 * factory (so `prefetch`/`prefetchFragment` are available without a client argument) plus the named
 * route loaders.
 */
export interface AppLoaders extends RouteLoaders {
  readonly info: RouteQueryLoader<Info$result>;
}

/** The injection key {@link AppLoaders} is provided under. */
export const LOADERS_KEY = routeLoadersKey<AppLoaders>();

/**
 * Builds the app's loaders for one client.
 *
 * `Info`'s variables come from the route's `[[id]]` segment through the same {@link speciesIdOf} the
 * route's `props` function uses, so the loader's request and the id the page renders always agree —
 * including when the id changes while staying on the same route, which re-runs the loader for the
 * new id and re-points the page's handle at it.
 */
export function createAppLoaders(client: Client): AppLoaders {
  const loaders = createRouteLoaders(client);
  return {
    ...loaders,
    info: loaders.query({
      artifact: Info,
      variables: (route) => ({ id: speciesIdOf(route.params['id']) }),
    }),
  };
}

/** The loaders the app provided. Throws when `app.provide(LOADERS_KEY, …)` is missing. */
export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY);
}

/**
 * The hover prefetch this app uses: warming another species' page through the fragment that page
 * renders first (`SpeciesPreview`).
 *
 * The call site is `NavLink`'s `mouseenter`. `prefetchFragment` runs the parent document (`Info`)
 * for the target record, so the fragment a child component is about to read through `useFragment`
 * is already in the cache; and because that request is the client's own in-flight entry for
 * `(Info, { id })`, the navigation's loader joins it. A hover followed by a click is therefore one
 * request in total, and the click itself issues none.
 *
 * The fragment reference is the cache's own `Type:key` record id (§6.3) for the target species.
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
      // a hover that fails is not an error the page renders: the navigation will fetch it itself
      .catch(() => undefined);
  };
}
