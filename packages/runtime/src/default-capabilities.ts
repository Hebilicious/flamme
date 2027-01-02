/**
 * Default full capability resolvers for direct `new Cache()`, `new Client()`, and `createClient()`
 * construction.
 */
import type { CacheConfig } from './cache.js';
import { deferReadCapability } from './cache/read-defer.js';
import { loadingCapability } from './cache/read-loading.js';
import { requiredReadCapability } from './cache/read-required.js';
import { scalarsCapability } from './cache/scalars-capability.js';
import { snapshotCapability } from './cache/snapshot.js';
import { embeddedMergeCapability } from './cache/write-merge.js';
import type { CacheCapabilities, RuntimeCapabilities } from './capabilities.js';
import type { ClientConfig } from './client.js';
import { clientSubscriptionsCapability } from './client-subscriptions.js';
import {
  lazyClientDeferCapability,
  lazyClientPagesCapability,
  lazyClientRefetchCapability,
  lazyListsCapability,
  lazyOptimisticCapability,
  lazyPagesCapability,
  lazyWindowRefetchCapability,
} from './default-lazy.js';
import {
  syncClientDeferCapability,
  syncClientPagesCapability,
  syncClientRefetchCapability,
  syncListsCapability,
  syncOptimisticCapability,
  syncPagesCapability,
  syncWindowRefetchCapability,
} from './sync-fallbacks.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;
declare const FLAMME_CAP_EMBEDDED_MERGE: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_SUBSCRIPTIONS: boolean | undefined;
declare const FLAMME_CAP_WINDOW_REFETCH: boolean | undefined;

function baseCacheDefaults(): CacheCapabilities {
  const capSnapshot = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
  const capLoading = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
  const capDefer = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
  const capRequired = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
  const capLists = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
  const capPaginate = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
  const capOptimistic = typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;
  const capScalars = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;
  const capEmbeddedMerge =
    typeof FLAMME_CAP_EMBEDDED_MERGE === 'undefined' || FLAMME_CAP_EMBEDDED_MERGE;
  if (
    !capSnapshot &&
    !capLoading &&
    !capDefer &&
    !capRequired &&
    !capLists &&
    !capPaginate &&
    !capOptimistic &&
    !capScalars &&
    !capEmbeddedMerge
  ) {
    return {};
  }
  return {
    ...(capSnapshot ? { snapshot: snapshotCapability } : {}),
    ...(capLoading ? { loading: loadingCapability } : {}),
    ...(capDefer ? { defer: deferReadCapability } : {}),
    ...(capRequired ? { required: requiredReadCapability } : {}),
    ...(capLists ? { lists: BROWSER_PROD ? lazyListsCapability : syncListsCapability() } : {}),
    ...(capPaginate ? { pages: BROWSER_PROD ? lazyPagesCapability : syncPagesCapability() } : {}),
    ...(capOptimistic
      ? { optimistic: BROWSER_PROD ? lazyOptimisticCapability : syncOptimisticCapability() }
      : {}),
    ...(capScalars ? { scalars: scalarsCapability } : {}),
    ...(capEmbeddedMerge ? { embeddedMerge: embeddedMergeCapability } : {}),
  };
}

/** Copies `config` with resolved default cache capabilities attached. */
export function withDefaultCacheCapabilities(config: CacheConfig): CacheConfig {
  const defaults = baseCacheDefaults();
  return {
    ...config,
    capabilities:
      config.capabilities === undefined ? defaults : { ...defaults, ...config.capabilities },
  };
}

/** Copies `config` with resolved default runtime capabilities attached. */
export function withDefaultRuntimeCapabilities(config: ClientConfig): ClientConfig {
  const input: RuntimeCapabilities | undefined = config.capabilities;
  const capDefer = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
  const capPaginate = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
  const capRefetch = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
  const capSubscriptions =
    typeof FLAMME_CAP_SUBSCRIPTIONS === 'undefined' || FLAMME_CAP_SUBSCRIPTIONS;
  const capWindowRefetch =
    typeof FLAMME_CAP_WINDOW_REFETCH === 'undefined' || FLAMME_CAP_WINDOW_REFETCH;
  const cacheCaps = baseCacheDefaults();
  if (!capDefer && !capPaginate && !capRefetch && !capSubscriptions && !capWindowRefetch) {
    return {
      ...config,
      capabilities: input === undefined ? cacheCaps : { ...cacheCaps, ...input },
    };
  }
  return {
    ...config,
    capabilities: {
      ...cacheCaps,
      ...(capDefer
        ? { clientDefer: BROWSER_PROD ? lazyClientDeferCapability : syncClientDeferCapability() }
        : {}),
      ...(capPaginate
        ? { clientPages: BROWSER_PROD ? lazyClientPagesCapability : syncClientPagesCapability() }
        : {}),
      ...(capRefetch
        ? { refetch: BROWSER_PROD ? lazyClientRefetchCapability : syncClientRefetchCapability() }
        : {}),
      ...(capSubscriptions ? { subscriptions: clientSubscriptionsCapability } : {}),
      ...(capWindowRefetch
        ? {
            windowRefetch: BROWSER_PROD
              ? lazyWindowRefetchCapability
              : syncWindowRefetchCapability(),
          }
        : {}),
      ...input,
    },
  };
}
