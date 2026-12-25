/**
 * `prefetchRoute`: warm exactly what a navigation will read, from a location, outside a navigation
 * (a hover, a viewport entry, idle time).
 *
 * A route record's documents compile into **one composed operation** and the record's loader reads
 * it, so warming a route means running that loader's own read: the artifact the composed loader
 * carries and the variables its own resolver produces for the target location. Anything else warms
 * something the navigation does not read. Warming the participant documents instead (what
 * `prefetch`/`prefetchFragment` would do on their own) warms a *cache* the composed read still finds
 * incomplete, and warming a different artifact is a second request the navigation cannot join.
 *
 * Because the warm goes through `client.query` with the loader's own `(artifact, variables)`, the
 * navigation that follows is either a cache read or a **join** of the request this warm started
 * (§5.6: an identical read already in flight is shared, `@dedupe` defaults to sharing). A route
 * loader settles at the first payload of a `@defer` response, and a read that joins one settles on
 * the same payload, so a warm that is still streaming still makes the navigation free.
 *
 * Three surfaces, three jobs:
 *
 * | call | warms |
 * | --- | --- |
 * | `prefetchRoute` | the document a **navigation** of a location reads, variables included |
 * | `prefetch` | one query artifact you name, with variables you resolve yourself |
 * | `prefetchFragment` | one fragment's data for a known parent reference |
 */
import { marshalInputs, type Client, type QueryResult } from '@flamme-graphql/runtime';
import type { RouteLocation, RouteLocationNormalized, RouteLocationRaw, Router } from 'vue-router';

import { routeCauseDetail } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');
import {
  beginPrefetch,
  clearPrefetchErrors,
  endPrefetch,
  isUsablePageData,
  realResponseErrors,
  recordPrefetchErrors,
} from './error-handoff.js';
import { clientForLoader, type ClientResolverFn, type RouteQueryDefinition } from './loader.js';
import { pageOfRecord } from './page-exports.js';

/** The options {@link prefetchRoute} takes. */
export interface PrefetchRouteOptions {
  /** Cancels the warm (a hover that ended, a viewport entry that left). */
  readonly signal?: AbortSignal;
}

/**
 * Warms what a navigation of `to` will read, without navigating there.
 *
 * ```ts
 * // a row's hover: the navigation that follows is a cache read, or joins this warm
 * prefetchRoute(client, router, router.resolve(speciesPath(id)))
 * ```
 *
 * `client` is the app's client, or the resolver of a multi-client app (each loader's document is
 * warmed through the client it was compiled for).
 *
 * `to` is anything vue-router resolves (a path, a location object, or the result of
 * `router.resolve(href)`), so a call site can warm the same href it renders. The loaders come from
 * the matched records' own meta (`meta.loaders`, else `meta.pageLoaders`), so the warm needs no
 * knowledge of the documents: the record's definitions are the single source of truth.
 *
 * A matched record that **redirects** carries no loader of its own, and `router.resolve` does not
 * follow the redirect, so warming such a location warms nothing: warm the location the record
 * redirects to, which is the read a navigation of it ends up making.
 *
 * Resolves with one result per loader the navigation will run: the reads it warmed, in matched
 * order. The warm is idempotent: a document the cache can answer completely under the loader's own
 * policy costs no request.
 */
export function prefetchRoute(
  client: Client | ClientResolverFn,
  router: Router,
  to: RouteLocationRaw,
  options: PrefetchRouteOptions = {},
): Promise<readonly QueryResult[]> {
  const target = router.resolve(to);
  const loaders = navigationLoaders(target).filter((loader) => loader.enabled?.(target) ?? true);
  return Promise.all(
    loaders.map(async (loader) => {
      const resolvedClient = clientForLoader(client, loader.artifact);
      const rawVariables = loader.variables(target);
      const variables = marshalInputs(loader.artifact, rawVariables);
      const handle = beginPrefetch(resolvedClient, loader.artifact.hash, variables);
      let result: QueryResult;
      const routeDetail = DEV ? routeCauseDetail(target) : undefined;
      try {
        result = await resolvedClient.query(loader.artifact, {
          variables: rawVariables,
          ...(loader.policy === undefined ? {} : { policy: loader.policy }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          ...(DEV
            ? {
                cause: {
                  reason: 'route-prefetch',
                  ...(routeDetail === undefined ? {} : { detail: routeDetail }),
                },
              }
            : {}),
        });
      } catch (error) {
        endPrefetch(resolvedClient, loader.artifact.hash, variables, handle);
        throw error;
      }
      const real = realResponseErrors(result.errors);
      if (real.length > 0 && isUsablePageData(result, loader.artifact.partial === true)) {
        recordPrefetchErrors(resolvedClient, loader.artifact.hash, variables, real, handle);
      } else if (real.length === 0 && result.source === 'network') {
        clearPrefetchErrors(resolvedClient, loader.artifact.hash, variables, handle);
      } else {
        endPrefetch(resolvedClient, loader.artifact.hash, variables, handle);
      }
      return result;
    }),
  );
}

/**
 * Starts every navigation's reads in `beforeEach`, before the matched page components load, and
 * aborts them when the navigation is superseded or fails. Returns the function that removes both
 * guards.
 *
 * `DataLoaderPlugin` runs a navigation's loaders in `beforeResolve`, after vue-router has resolved
 * the lazy page components, because that is when it can read the loaders a page component exports.
 * A page whose loaders are only found there would wait for its chunk before its request could start.
 * This guard warms the same reads earlier (it is {@link prefetchRoute} with the navigation's target),
 * so the request is on the wire while the chunk downloads, and the loader that runs later **joins**
 * it through the client's in-flight table instead of sending a second one.
 *
 * A navigation that a newer one supersedes aborts its warm before the newer one starts, and a
 * navigation that fails (a guard cancelled it, a loader threw) aborts its warm in `afterEach`, so an
 * abandoned page never keeps a request open.
 *
 * ```ts
 * const stop = prefetchOnNavigate(router, client)
 * ```
 */
export function prefetchOnNavigate(router: Router, client: Client | ClientResolverFn): () => void {
  let pending: {
    readonly to: RouteLocationNormalized;
    readonly controller: AbortController;
  } | null = null;
  const removeBefore = router.beforeEach((to) => {
    pending?.controller.abort();
    const controller = new AbortController();
    pending = { to, controller };
    prefetchRoute(client, router, to, { signal: controller.signal }).catch(() => undefined);
  });
  const removeAfter = router.afterEach((to, _from, failure) => {
    if (pending?.to !== to) {
      return;
    }
    if (failure !== undefined) {
      pending.controller.abort();
    }
    pending = null;
  });
  return () => {
    removeBefore();
    removeAfter();
  };
}

/**
 * The loaders a navigation of `location` will run.
 *
 * vue-router starts the union of **every** matched record's loaders, but the composition
 * arbitration hands the request to the longest chain, which is the deepest matched record's
 * (`createComposedPageLoader`): every other record's composed loader returns its own cache view
 * without sending. Warming the deepest record that carries loaders is therefore warming the whole
 * navigation, and warming the others would be requests the navigation never issues.
 *
 * `meta.pageLoaders` is the fallback for a record whose documents are not in the guard's list (the
 * shape a record keeps when it composes nothing, or a caller stripped the guard's list): its own
 * document is then the read the page makes, and a warm of it is still a warm of the navigation.
 *
 * A record whose component exports its loaders (`./page-exports.js`) carries no `meta.loaders`; its
 * exported guards are the loaders the navigation runs, found through the record's resolved component
 * or, before the component has loaded, through the page key its `meta` names.
 */
function navigationLoaders(location: RouteLocation): readonly RouteQueryDefinition<unknown>[] {
  const matched = location.matched;
  const guarded = deepestLoaders(matched, 'loaders');
  if (guarded.length > 0) {
    return guarded;
  }
  const exported = deepestPageGuards(matched);
  if (exported.length > 0) {
    return exported;
  }
  return deepestLoaders(matched, 'pageLoaders');
}

/** The exported guards of the deepest matched record whose component is a Flamme page. */
function deepestPageGuards(
  matched: RouteLocation['matched'],
): readonly RouteQueryDefinition<unknown>[] {
  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const record = matched[index];
    const page = record === undefined ? undefined : pageOfRecord(record);
    if (page !== undefined && page.guards.length > 0) {
      return page.guards;
    }
  }
  return [];
}

/** The loaders of the deepest matched record that holds any under `member`. */
function deepestLoaders(
  matched: readonly { readonly meta?: unknown }[],
  member: 'loaders' | 'pageLoaders',
): readonly RouteQueryDefinition<unknown>[] {
  for (let index = matched.length - 1; index >= 0; index -= 1) {
    const meta = matched[index]?.meta;
    if (typeof meta !== 'object' || meta === null) {
      continue;
    }
    const value: unknown = Reflect.get(meta, member);
    if (!Array.isArray(value)) {
      continue;
    }
    const loaders = value.filter(isRouteLoader);
    if (loaders.length > 0) {
      return loaders;
    }
  }
  return [];
}

/** `true` for a value that is a route query loader (a callable carrying its read's definition). */
function isRouteLoader(value: unknown): value is RouteQueryDefinition<unknown> & (() => unknown) {
  if (typeof value !== 'function') {
    return false;
  }
  const artifact: unknown = Reflect.get(value, 'artifact');
  const variables: unknown = Reflect.get(value, 'variables');
  return typeof artifact === 'object' && artifact !== null && typeof variables === 'function';
}
