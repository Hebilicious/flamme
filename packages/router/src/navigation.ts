/**
 * Query-only replace loader skipping and reactive in-flight navigation tracking (FLM-3).
 *
 * When `router.replace()` stays on the exact same matched route record chain with unchanged
 * `params` and `path` (for example `/dex?q=a` -> `/dex?q=ab`), vue-router's `DataLoaderPlugin`
 * would otherwise invoke every attached loader again on every keystroke. Wrapping the router's
 * navigation methods and attached loaders skips redundant loader executions for records whose
 * params and loader variables did not change, while still running navigation guards once and
 * exposing the in-flight target synchronously through {@link usePendingNavigation}.
 */
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';
import { stableStringify } from '@flamme-graphql/runtime';
import type {
  RouteLocation,
  RouteLocationNormalizedLoaded,
  RouteLocationRaw,
  Router,
} from 'vue-router';

import { useRouter } from './vue-router.js';

interface LoaderInternals {
  load: (
    to: RouteLocationNormalizedLoaded,
    router: Router,
    from?: RouteLocationNormalizedLoaded,
    parent?: unknown,
  ) => Promise<void>;
  getEntry: (router: Router) => unknown;
}

interface WrappableLoader {
  readonly _?: LoaderInternals;
  readonly variables?: (route: RouteLocation) => Readonly<Record<string, unknown>>;
}

interface NavigationState {
  readonly pending: ShallowRef<RouteLocation | null>;
  token: symbol | null;
  skipLoaders: boolean;
}

const navigationStates = new WeakMap<Router, NavigationState>();
const wrappedLoaders = new WeakSet<object>();

/** `true` when two route locations match the exact same record chain, path, and params. */
export function isQueryOnlySameRecord(from: RouteLocation, to: RouteLocation): boolean {
  if (from.matched.length === 0 || from.matched.length !== to.matched.length) {
    return false;
  }
  if (from.path !== to.path) {
    return false;
  }
  for (let index = 0; index < from.matched.length; index += 1) {
    if (from.matched[index] !== to.matched[index]) {
      return false;
    }
  }
  return sameParams(from.params, to.params);
}

function sameParams(
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) {
      return false;
    }
    const a = left[key];
    const b = right[key];
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
        return false;
      }
      for (let index = 0; index < a.length; index += 1) {
        if (!Object.is(a[index], b[index])) {
          return false;
        }
      }
      continue;
    }
    if (!Object.is(a, b)) {
      return false;
    }
  }
  return true;
}

function isWrappableLoader(value: unknown): value is WrappableLoader {
  if (typeof value !== 'function' && (typeof value !== 'object' || value === null)) {
    return false;
  }
  const internal: unknown = Reflect.get(value, '_');
  return (
    typeof internal === 'object' &&
    internal !== null &&
    typeof Reflect.get(internal, 'load') === 'function' &&
    typeof Reflect.get(internal, 'getEntry') === 'function'
  );
}

function shouldSkipLoader(
  router: Router,
  loader: WrappableLoader,
  to: RouteLocationNormalizedLoaded,
  from: RouteLocationNormalizedLoaded | undefined,
): boolean {
  const state = navigationStates.get(router);
  if (state === undefined || !state.skipLoaders || from === undefined) {
    return false;
  }
  if (!isQueryOnlySameRecord(from, to)) {
    return false;
  }
  if (loader._?.getEntry(router) === undefined) {
    return false;
  }
  if (typeof loader.variables === 'function') {
    const previousVars = stableStringify(loader.variables(from));
    const nextVars = stableStringify(loader.variables(to));
    if (previousVars !== nextVars) {
      return false;
    }
  }
  return true;
}

function wrapLoader(loader: unknown): void {
  if (!isWrappableLoader(loader) || wrappedLoaders.has(loader)) {
    return;
  }
  const internals = loader._;
  if (internals === undefined) {
    return;
  }
  wrappedLoaders.add(loader);
  const originalLoad = internals.load;
  internals.load = (to, router, from, parent): Promise<void> => {
    if (shouldSkipLoader(router, loader, to, from)) {
      return Promise.resolve();
    }
    return originalLoad(to, router, from, parent);
  };
}

function wrapRouteLoaders(router: Router): void {
  for (const record of router.getRoutes()) {
    const loaders: unknown = Reflect.get(record.meta, 'loaders');
    if (!Array.isArray(loaders)) {
      continue;
    }
    for (const loader of loaders) {
      wrapLoader(loader);
    }
  }
}

function resolveTarget(router: Router, location: RouteLocationRaw): RouteLocation | null {
  try {
    return router.resolve(location);
  } catch {
    return null;
  }
}

/**
 * Installs query-only `router.replace` loader skipping and synchronous in-flight navigation
 * tracking on `router`. Idempotent: safe to call repeatedly on the same router instance.
 */
export function installFlammeNavigation(router: Router): ComputedRef<RouteLocation | null> {
  const existing = navigationStates.get(router);
  if (existing !== undefined) {
    wrapRouteLoaders(router);
    return computed(() => existing.pending.value);
  }

  const state: NavigationState = {
    pending: shallowRef<RouteLocation | null>(null),
    token: null,
    skipLoaders: false,
  };
  navigationStates.set(router, state);
  wrapRouteLoaders(router);

  const originalPush = router.push.bind(router);
  const originalReplace = router.replace.bind(router);

  function startNavigation(
    location: RouteLocationRaw,
    isReplace: boolean,
  ): ReturnType<Router['push']> {
    wrapRouteLoaders(router);
    const from = router.currentRoute.value;
    const resolved = resolveTarget(router, location);
    const token = Symbol('flamme.navigation');
    state.token = token;
    state.skipLoaders = isReplace && resolved !== null && isQueryOnlySameRecord(from, resolved);
    if (resolved !== null) {
      state.pending.value = resolved;
    }
    const navigation = isReplace ? originalReplace(location) : originalPush(location);
    return navigation.finally(() => {
      if (state.token === token) {
        state.token = null;
        state.skipLoaders = false;
        state.pending.value = null;
      }
    });
  }

  router.push = (to: RouteLocationRaw) => startNavigation(to, false);
  router.replace = (to: RouteLocationRaw) => startNavigation(to, true);

  router.beforeEach((to) => {
    wrapRouteLoaders(router);
    state.pending.value = to;
  });

  router.afterEach((to) => {
    if (state.pending.value === to || state.pending.value?.fullPath === to.fullPath) {
      state.pending.value = null;
      state.skipLoaders = false;
    }
  });

  router.onError((_error, to) => {
    if (state.pending.value === to || state.pending.value?.fullPath === to.fullPath) {
      state.pending.value = null;
      state.skipLoaders = false;
    }
  });

  return computed(() => state.pending.value);
}

/**
 * Reactive accessor for the router's currently in-flight navigation target, or `null` when idle.
 *
 * Updates synchronously when `router.push()` or `router.replace()` is called so URL-driven inputs
 * (such as search filters) can read the pending target without maintaining a transient shadow ref.
 */
export function usePendingNavigation(router?: Router): ComputedRef<RouteLocation | null> {
  return installFlammeNavigation(router ?? useRouter());
}
