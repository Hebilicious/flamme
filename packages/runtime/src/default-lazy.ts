/**
 * Lightweight lazy capability facades used by `default-capabilities.ts` in Vite browser production
 * builds (`import.meta.env.PROD && !SSR`) when `FLAMME_CAP_*` compile-time defines are not set.
 */
import {
  hasOptimisticKeys,
  type DeferredStatus,
  type FieldSpec,
  type RecordId,
} from './artifact.js';
import type { Cache, CacheLayer } from './cache.js';
import { isRecord } from './cache/keys.js';
import {
  artifactHasLists,
  LIST_IDS_FIELD,
  listNameOf,
  listRecordId,
  opaqueListID,
} from './cache/list-keys.js';
import { NULL_PAGE_INFO } from './cache/page-lite.js';
import { mergePendingListLinks } from './cache/storage.js';
import type {
  CacheCapabilityHost,
  ClientDeferCapability,
  ClientPagesCapability,
  ClientRefetchCapability,
  ListsCapability,
  ListsReadHelpers,
  OptimisticCapability,
  PagesCapability,
  WindowRefetchCapability,
  WindowRefetchCoordinator,
} from './capabilities.js';
import { isClientDisposed, type Client } from './client.js';
import type * as LazyBundle from './default-lazy-bundle.js';
import { activeClientDeferredSpecs, initialDeferredState } from './deferred-lite.js';
import type { FragmentDeferredSnapshot } from './deferred-tracker.js';
import { evaluateValue } from './directives.js';
import { NO_DEFERRED } from './result.js';
import type { PageKey, SerializedList, SerializedPage } from './serialize.js';

declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_WINDOW_REFETCH: boolean | undefined;

const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_OPTIMISTIC: boolean =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
const CAP_WINDOW_REFETCH: boolean =
  typeof FLAMME_CAP_WINDOW_REFETCH === 'undefined' || FLAMME_CAP_WINDOW_REFETCH;

let loaded: typeof LazyBundle | null = null;
let pendingLoad: Promise<typeof LazyBundle> | null = null;

async function loadBundle(enabled: boolean, name: string): Promise<typeof LazyBundle> {
  if (!enabled) {
    throw new Error(`${name} capability is disabled on this build.`);
  }
  if (loaded !== null) {
    return loaded;
  }
  pendingLoad ??= import('./default-lazy-bundle.js').then(
    (mod) => {
      loaded = mod;
      pendingLoad = null;
      drainAllPendingDefer(mod.clientDeferCapability);
      return mod;
    },
    (error: unknown) => {
      pendingLoad = null;
      throw error;
    },
  );
  return pendingLoad;
}

const MISSING = { missing: true, value: undefined } as const;
const LIST_UNLOADED_MSG =
  'ListManager has not been loaded yet. Lists load automatically on the first @list query or mutation.';
const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = /* @__PURE__ */ Object.freeze({
  deferred: NO_DEFERRED,
  hasNext: false,
  errors: null,
});

interface PendingBatch<T> {
  readonly mode: 'replace' | 'preserve';
  readonly entries: Readonly<Record<string, T>>;
}

function mergePending<T>(batches: readonly PendingBatch<T>[] | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  if (batches !== undefined) {
    for (const batch of batches) {
      for (const [key, entry] of Object.entries(batch.entries)) {
        if (batch.mode === 'replace' || !(key in out)) {
          out[key] = entry;
        }
      }
    }
  }
  return out;
}

const pendingLists = new WeakMap<Cache, PendingBatch<SerializedList>[]>();

function loadedLists(): ListsCapability | null {
  return loaded?.listsCapability ?? null;
}

function loadedPages(): PagesCapability | null {
  return loaded?.pagesCapability ?? null;
}

function loadedOptimistic(): OptimisticCapability | null {
  return loaded?.optimisticCapability ?? null;
}

function loadedClientDefer(): ClientDeferCapability | null {
  return loaded?.clientDeferCapability ?? null;
}

function loadedClientPages(): ClientPagesCapability | null {
  return loaded?.clientPagesCapability ?? null;
}

function loadedClientRefetch(): ClientRefetchCapability | null {
  return loaded?.clientRefetchCapability ?? null;
}

function loadedWindowRefetch(): WindowRefetchCapability | null {
  return loaded?.windowRefetchCapability ?? null;
}

function listsCap(host: CacheCapabilityHost): ListsCapability | null {
  const cap = loadedLists();
  if (cap === null) {
    return null;
  }
  const batches = pendingLists.get(host.cache);
  if (batches !== undefined) {
    pendingLists.delete(host.cache);
    for (const b of batches) {
      cap.restoreLists(host, b.mode, b.entries);
    }
  }
  return cap;
}

function storedIds(
  storage: {
    resolve: (
      id: RecordId,
      field: string,
      top?: CacheLayer,
    ) => { readonly found: boolean; readonly value: unknown };
  },
  name: string,
  top?: CacheLayer,
): readonly RecordId[] | null {
  const res = storage.resolve(listRecordId(name), LIST_IDS_FIELD, top);
  return res.found && Array.isArray(res.value)
    ? res.value.filter((entry): entry is RecordId => typeof entry === 'string')
    : null;
}

function listIDOf(spec: FieldSpec, parentId: RecordId): string | undefined {
  return spec.list?.includeListID === true ? opaqueListID(parentId, spec.list.name) : undefined;
}

function stampID(value: unknown, id: string | undefined): unknown {
  if (id === undefined || !Array.isArray(value) || Reflect.get(value, '__id') === id) {
    return value;
  }
  return Object.freeze(Object.assign([...value], { ['__id']: id }));
}

function readFallbackList(
  helpers: ListsReadHelpers,
  spec: FieldSpec,
  recordId: RecordId,
  previous: unknown,
) {
  const list = spec.list;
  if (list === undefined) {
    return MISSING;
  }
  const id = listRecordId(list.name);
  helpers.track(id, LIST_IDS_FIELD);
  if (
    helpers.baseLayer === undefined &&
    helpers.context.storage.hasOptimisticOverlay(id, helpers.top)
  ) {
    helpers.markOptimisticTouched();
  }
  const ids = storedIds(helpers.context.storage, list.name, helpers.top);
  if (ids === null) {
    return MISSING;
  }
  const out = helpers.readElementArray(spec, ids, recordId, previous);
  return out.cascaded === true
    ? out
    : { ...out, value: stampID(out.value, listIDOf(spec, recordId)) };
}

function requireLists(host: CacheCapabilityHost): ListsCapability {
  const cap = listsCap(host);
  if (cap === null) {
    throw new Error(LIST_UNLOADED_MSG);
  }
  return cap;
}

/** Lazy `@list` capability facade for browser production builds without compile-time pruning. */
export const lazyListsCapability: ListsCapability = /* @__PURE__ */ Object.freeze<ListsCapability>({
  mergeListLinks: mergePendingListLinks,
  getManager: (h) => requireLists(h).getManager(h),
  getManagerIfLoaded: (h) => listsCap(h)?.getManagerIfLoaded(h) ?? null,
  listHandle: (h, n) => requireLists(h).listHandle(h, n),
  ensureLoaded: async (cache, artifact) => {
    if (artifact !== undefined && !artifactHasLists(artifact)) {
      return;
    }
    await (await loadBundle(CAP_LISTS, 'Lists')).listsCapability?.ensureLoaded(cache, artifact);
  },
  artifactHasLists,
  applyOperations: (cache, artifact, data, variables, layer) => {
    if (!artifactHasLists(artifact)) {
      return;
    }
    const cap = loadedLists();
    if (cap === null) {
      throw new Error(LIST_UNLOADED_MSG);
    }
    cap.applyOperations(cache, artifact, data, variables, layer);
  },
  listRecordId,
  listIdsField: LIST_IDS_FIELD,
  listNameOf,
  listIDOf,
  readKnownListIds: (ctx, name, top) => {
    const cap = loadedLists();
    return cap !== null ? cap.readKnownListIds(ctx, name, top) : storedIds(ctx.storage, name, top);
  },
  readListField: (...a) => {
    const cap = loadedLists();
    return cap !== null ? cap.readListField(...a) : readFallbackList(...a);
  },
  readInlineListField: (helpers, spec, value, ownerId, prev) => {
    const cap = loadedLists();
    if (cap !== null) {
      return cap.readInlineListField(helpers, spec, value, ownerId, prev);
    }
    if (spec.list === undefined) {
      return MISSING;
    }
    const id = listRecordId(spec.list.name);
    if (value === null) {
      helpers.track(id, LIST_IDS_FIELD);
      return { missing: false, value: null };
    }
    if (Array.isArray(value) && value.some((e) => e === null || isRecord(e))) {
      helpers.track(id, LIST_IDS_FIELD);
      const ids = storedIds(helpers.context.storage, spec.list.name, helpers.top);
      if (ids === null) {
        return MISSING;
      }
      const live = new Set(ids);
      const inline = helpers.readElementArray(
        spec,
        value.filter((e) => typeof e !== 'string' || live.has(e)),
        ownerId,
        prev,
      );
      return { ...inline, value: stampID(inline.value, listIDOf(spec, ownerId)) };
    }
    return readFallbackList(helpers, spec, ownerId, prev);
  },
  recordConnectionList: (...a) => {
    loadedLists()?.recordConnectionList(...a);
  },
  seedMembership: (...a) => {
    loadedLists()?.seedMembership(...a);
  },
  reconcileOffsetPage: (...a) => {
    loadedLists()?.reconcileOffsetPage(...a);
  },
  forgetSite: (...a) => {
    loadedLists()?.forgetSite(...a);
  },
  forgetEmbeddedLists: (...a) => {
    loadedLists()?.forgetEmbeddedLists(...a);
  },
  mergeDirection: (...a) => loadedLists()?.mergeDirection(...a) ?? null,
  mergeScalar: (h, s, b, v) => loadedLists()?.mergeScalar(h, s, b, v) ?? v,
  mergeLinkArray: (h, s, b, t) => loadedLists()?.mergeLinkArray(h, s, b, t) ?? [...t],
  removeRecord: (h, ...r) => {
    listsCap(h)?.removeRecord(h, ...r);
  },
  forgetParent: (h, id) => {
    listsCap(h)?.forgetParent(h, id);
  },
  pinnedRecords: (h, into) => {
    listsCap(h)?.pinnedRecords(h, into);
  },
  serializeLists: (h, base) =>
    listsCap(h)?.serializeLists(h, base) ?? mergePending(pendingLists.get(h.cache)),
  serializeList: (h, ...r) => listsCap(h)?.serializeList(h, ...r) ?? null,
  drainDirtyListNames: (h) => listsCap(h)?.drainDirtyListNames(h) ?? [],
  hasDirtyLists: (h) => listsCap(h)?.hasDirtyLists(h) ?? false,
  restoreLists: (host, mode, entries, touched) => {
    const cap = listsCap(host);
    if (cap !== null) {
      cap.restoreLists(host, mode, entries, touched);
      return;
    }
    if (mode === 'replace') {
      pendingLists.delete(host.cache);
    }
    const items = Object.entries(entries);
    if (items.length === 0) {
      return;
    }
    const base = host.cache.storage.baseLayer();
    for (const [name, entry] of items) {
      const id = listRecordId(name);
      if (mode === 'replace' || !host.cache.storage.has(id, LIST_IDS_FIELD, base)) {
        host.cache.storage.setLink(id, LIST_IDS_FIELD, [...entry.ids], base);
        touched?.add(id);
      }
    }
    const q = pendingLists.get(host.cache) ?? [];
    q.push({ mode, entries });
    pendingLists.set(host.cache, q);
    void loadBundle(CAP_LISTS, 'Lists')
      .then((bundle) => {
        listsCap(host);
        return bundle.listsCapability?.ensureLoaded(host.cache);
      })
      .catch(() => undefined);
  },
  clear: (host) => {
    pendingLists.delete(host.cache);
    loadedLists()?.clear(host);
  },
});

const pendingPages = new WeakMap<Cache, PendingBatch<SerializedPage>[]>();

function pagesCap(host: CacheCapabilityHost): PagesCapability | null {
  const cap = loadedPages();
  if (cap === null) {
    return null;
  }
  const batches = pendingPages.get(host.cache);
  if (batches !== undefined) {
    pendingPages.delete(host.cache);
    for (const b of batches) {
      cap.restorePages(host, b.mode, b.entries);
    }
  }
  return cap;
}

/** Lazy `@paginate` cache page capability facade for browser production builds. */
export const lazyPagesCapability: PagesCapability = /* @__PURE__ */ Object.freeze<PagesCapability>({
  ensureLoaded: async (cache) => {
    await (await loadBundle(CAP_PAGINATE, 'Pagination')).pagesCapability?.ensureLoaded(cache);
  },
  pageKey: (h, ...r) => pagesCap(h)?.pageKey(h, ...r) ?? null,
  page: (h, k) => pagesCap(h)?.page(h, k) ?? null,
  pageMode: (h, k) => pagesCap(h)?.pageMode(h, k) ?? null,
  knownPages: (h, k) => pagesCap(h)?.knownPages(h, k) ?? [],
  setPage: (h, ...r) => {
    pagesCap(h)?.setPage(h, ...r);
  },
  connection: (h, ...r) => pagesCap(h)?.connection(h, ...r) ?? null,
  capturePage: (h, ...r) => pagesCap(h)?.capturePage(h, ...r) ?? null,
  adoptPage: (h, ...r) => pagesCap(h)?.adoptPage(h, ...r) ?? false,
  pinnedRecords: (h, into) => {
    pagesCap(h)?.pinnedRecords(h, into);
  },
  serializePages: (h, base) =>
    pagesCap(h)?.serializePages(h, base) ?? mergePending(pendingPages.get(h.cache)),
  drainDirtyPages: (h, ...r) =>
    pagesCap(h)?.drainDirtyPages(h, ...r) ?? new Map<PageKey, SerializedPage | null>(),
  hasDirtyPages: (h) => pagesCap(h)?.hasDirtyPages(h) ?? false,
  restorePages: (host, mode, entries) => {
    const cap = pagesCap(host);
    if (cap !== null) {
      cap.restorePages(host, mode, entries);
      return;
    }
    if (mode === 'replace') {
      pendingPages.delete(host.cache);
    }
    if (Object.keys(entries).length === 0) {
      return;
    }
    const q = pendingPages.get(host.cache) ?? [];
    q.push({ mode, entries });
    pendingPages.set(host.cache, q);
    void loadBundle(CAP_PAGINATE, 'Pagination')
      .then(() => {
        pagesCap(host);
        return undefined;
      })
      .catch(() => undefined);
  },
  clear: (host) => {
    pendingPages.delete(host.cache);
    loadedPages()?.clear(host);
  },
});

/** Lazy `@optimisticKey` capability facade for browser production builds. */
export const lazyOptimisticCapability: OptimisticCapability =
  /* @__PURE__ */ Object.freeze<OptimisticCapability>({
    remapOptimistic: (...a) => loadedOptimistic()?.remapOptimistic(...a) ?? false,
    prepareAndStamp: (artifact, optimistic, apply, waitBeforeApply) => {
      if (!hasOptimisticKeys(artifact)) {
        if (waitBeforeApply !== undefined) {
          return waitBeforeApply.then(() => {
            apply({ data: optimistic, sites: [] });
            return undefined;
          });
        }
        apply({ data: optimistic, sites: [] });
        return undefined;
      }
      const existing = loadedOptimistic();
      if (existing !== null) {
        return existing.prepareAndStamp(artifact, optimistic, apply, waitBeforeApply);
      }
      return Promise.all([
        waitBeforeApply ?? Promise.resolve(),
        loadBundle(CAP_OPTIMISTIC, 'Optimistic'),
      ]).then(([, bundle]) =>
        bundle.optimisticCapability?.prepareAndStamp(artifact, optimistic, apply),
      );
    },
    remapKeys: (...a) => {
      loadedOptimistic()?.remapKeys(...a);
    },
  });

const pendingDefer = new WeakMap<Client, Array<(cap: ClientDeferCapability) => void>>();
const pendingDeferClients = new Set<Client>();

function enqueueDefer(client: Client, op: (cap: ClientDeferCapability) => void): void {
  const ops = pendingDefer.get(client) ?? [];
  ops.push(op);
  pendingDefer.set(client, ops);
  pendingDeferClients.add(client);
}

function flushDeferFor(client: Client, cap: ClientDeferCapability): void {
  pendingDeferClients.delete(client);
  const ops = pendingDefer.get(client);
  if (ops === undefined) {
    return;
  }
  pendingDefer.delete(client);
  if (isClientDisposed(client)) {
    return;
  }
  for (const op of ops) {
    op(cap);
  }
}

function drainAllPendingDefer(cap: ClientDeferCapability | null): void {
  if (cap === null || pendingDeferClients.size === 0) {
    return;
  }
  const clients = [...pendingDeferClients];
  pendingDeferClients.clear();
  for (const client of clients) {
    flushDeferFor(client, cap);
  }
}

function deferCap(client: Client): ClientDeferCapability | null {
  const cap = loadedClientDefer();
  if (cap === null) {
    return null;
  }
  flushDeferFor(client, cap);
  return cap;
}

async function loadDefer(client: Client): Promise<ClientDeferCapability> {
  const cap = (await loadBundle(CAP_DEFER, 'Deferred')).clientDeferCapability;
  if (cap === null) {
    throw new Error('Deferred capability is disabled on this build.');
  }
  flushDeferFor(client, cap);
  return cap;
}

function deferSub(client: Client, attach: (cap: ClientDeferCapability) => () => void): () => void {
  const existing = deferCap(client);
  if (existing !== null) {
    return attach(existing);
  }
  let active = true;
  let unsub: (() => void) | null = null;
  const op = (cap: ClientDeferCapability): void => {
    if (active) {
      unsub = attach(cap);
    }
  };
  enqueueDefer(client, op);
  return () => {
    if (!active) {
      return;
    }
    active = false;
    unsub?.();
    unsub = null;
    const ops = pendingDefer.get(client);
    if (ops !== undefined) {
      const idx = ops.indexOf(op);
      if (idx !== -1) {
        ops.splice(idx, 1);
      }
      if (ops.length === 0) {
        pendingDefer.delete(client);
        pendingDeferClients.delete(client);
      }
    }
  };
}

/** Lazy client `@defer` / `@stream` capability facade for browser production builds. */
export const lazyClientDeferCapability: ClientDeferCapability =
  /* @__PURE__ */ Object.freeze<ClientDeferCapability>({
    trackerIfActive: (c) => deferCap(c)?.trackerIfActive(c) ?? null,
    getTrackerSync: (c) => deferCap(c)?.getTrackerSync(c) ?? null,
    ensureTracker: async (c) => (await loadDefer(c)).ensureTracker(c),
    subscribeStreamed: (c, l) => deferSub(c, (cap) => cap.subscribeStreamed(c, l)),
    initialState: initialDeferredState,
    cacheInitialState: () => NO_DEFERRED,
    activeClientSpecs: activeClientDeferredSpecs,
    fragmentDeferredState: (client, artifact, ref) => {
      const existing = deferCap(client);
      if (existing !== null) {
        return existing.fragmentDeferredState(client, artifact, ref);
      }
      const specs = artifact.deferred;
      if (specs === undefined || specs.length === 0 || ref === null || ref === undefined) {
        return IDLE_FRAGMENT_DEFERRED;
      }
      const deferred: Record<string, DeferredStatus> = {};
      let hasNext = false;
      for (const spec of specs) {
        if (
          spec.client === true &&
          (spec.if === undefined || evaluateValue(spec.if, ref.variables) !== false)
        ) {
          deferred[spec.label] = 'pending';
          hasNext = true;
        } else {
          deferred[spec.label] = 'ready';
        }
      }
      return Object.freeze({ deferred: Object.freeze(deferred), hasNext, errors: null });
    },
    subscribeFragmentDeferred: (c, a, r, l) =>
      deferSub(c, (cap) => cap.subscribeFragmentDeferred(c, a, r, l)),
    fetchFragmentDeferred: async (c, ...r) => {
      const cap = await loadDefer(c);
      if (!isClientDisposed(c)) {
        await cap.fetchFragmentDeferred(c, ...r);
      }
    },
    canRetryFragmentDeferred: (c, ...r) => deferCap(c)?.canRetryFragmentDeferred(c, ...r) ?? false,
    retryFragmentDeferred: async (c, a, r, l, opts) => {
      if (opts?.signal?.aborted === true) {
        return;
      }
      const cap = await loadDefer(c);
      if (!isClientDisposed(c)) {
        await cap.retryFragmentDeferred(c, a, r, l, opts);
      }
    },
    canRetryQueryDeferred: (c, ...r) => deferCap(c)?.canRetryQueryDeferred(c, ...r) ?? false,
    retryQueryDeferred: async (c, s, a, v, l, opts) => {
      if (opts?.signal?.aborted === true) {
        return;
      }
      const cap = await loadDefer(c);
      if (!isClientDisposed(c)) {
        await cap.retryQueryDeferred(c, s, a, v, l, opts);
      }
    },
    serializePendingDeferred: (c) => deferCap(c)?.serializePendingDeferred(c) ?? [],
    hydratePendingDeferred: (client, entries) => {
      if (entries === undefined || entries.length === 0) {
        return;
      }
      const existing = deferCap(client);
      if (existing !== null) {
        existing.hydratePendingDeferred(client, entries);
        return;
      }
      for (const e of entries) {
        if (
          typeof e === 'object' &&
          e !== null &&
          e.kind === 'list' &&
          typeof e.recordId === 'string' &&
          typeof e.fieldKey === 'string'
        ) {
          client.cache.trackSsrStreamList(e.recordId, e.fieldKey);
        }
      }
      enqueueDefer(client, (cap) => {
        cap.hydratePendingDeferred(client, entries);
      });
      void loadDefer(client).catch(() => undefined);
    },
    createSsrStream: () => {
      throw new Error('Client.createSsrStream() is only available during server-side rendering.');
    },
    applyStreamPatch: (client, patch, options) => {
      if (typeof patch !== 'object' || patch === null || patch.v !== 2) {
        return;
      }
      const existing = deferCap(client);
      if (existing !== null) {
        existing.applyStreamPatch(client, patch, options);
        return;
      }
      enqueueDefer(client, (cap) => {
        cap.applyStreamPatch(client, patch, options);
      });
      void loadDefer(client).catch(() => undefined);
    },
    runIncremental: async (params) => {
      await (await loadDefer(params.ctx.client)).runIncremental(params);
    },
    clear: (c) => {
      pendingDefer.delete(c);
      pendingDeferClients.delete(c);
      loadedClientDefer()?.clear(c);
    },
    dispose: (c) => {
      pendingDefer.delete(c);
      pendingDeferClients.delete(c);
      loadedClientDefer()?.dispose(c);
    },
  });

/** Lazy client `@paginate` capability facade for browser production builds. */
export const lazyClientPagesCapability: ClientPagesCapability =
  /* @__PURE__ */ Object.freeze<ClientPagesCapability>({
    readConnection: (c, a, v) => {
      const existing = loadedClientPages();
      return existing !== null
        ? existing.readConnection(c, a, v)
        : {
            path: a.refetch?.path ?? [],
            ids: [],
            edges: [],
            pageInfo: { ...NULL_PAGE_INFO },
            complete: false,
          };
    },
    fetchPage: async (c, ...r) => {
      const b = await loadBundle(CAP_PAGINATE, 'Pagination');
      if (!isClientDisposed(c)) {
        await b.clientPagesCapability?.fetchPage(c, ...r);
      }
    },
    fetchFragmentPage: async (c, ...r) => {
      const b = await loadBundle(CAP_PAGINATE, 'Pagination');
      if (!isClientDisposed(c)) {
        await b.clientPagesCapability?.fetchFragmentPage(c, ...r);
      }
    },
  });

/** Lazy client refetch and missing-field recovery capability facade for browser production builds. */
export const lazyClientRefetchCapability: ClientRefetchCapability =
  /* @__PURE__ */ Object.freeze<ClientRefetchCapability>({
    fetchMissingFields: async (c, ...r) => {
      const cap = (await loadBundle(CAP_REFETCH, 'Refetch')).clientRefetchCapability;
      return isClientDisposed(c) || cap === null ? [] : cap.fetchMissingFields(c, ...r);
    },
    refetchFragment: async (c, ...r) => {
      const cap = (await loadBundle(CAP_REFETCH, 'Refetch')).clientRefetchCapability;
      if (cap === null) {
        throw new Error('Refetch capability is disabled on this build.');
      }
      return cap.refetchFragment(c, ...r);
    },
    reset: (c) => {
      loadedClientRefetch()?.reset(c);
    },
    dispose: (c) => {
      loadedClientRefetch()?.dispose(c);
    },
  });

/** Lazy window `focus` / `online` refetch capability facade for browser production builds. */
export const lazyWindowRefetchCapability: WindowRefetchCapability =
  /* @__PURE__ */ Object.freeze<WindowRefetchCapability>({
    create: (options): WindowRefetchCoordinator => {
      let delegate: WindowRefetchCoordinator | null = null;
      let disposed = false;
      let loading = false;
      const wants = (): boolean => {
        if (options.client.config.refetchOnFocus || options.client.config.refetchOnReconnect) {
          return true;
        }
        for (const s of options.stores) {
          const p = options.storePolicies.get(s);
          if (p?.refetchOnFocus || p?.refetchOnReconnect) {
            return true;
          }
        }
        return false;
      };
      return {
        sync(): void {
          if (disposed || typeof window === 'undefined') {
            return;
          }
          if (delegate !== null) {
            delegate.sync();
            return;
          }
          if (!wants()) {
            return;
          }
          const existing = loadedWindowRefetch();
          if (existing !== null) {
            delegate = existing.create(options);
            delegate.sync();
            return;
          }
          if (loading) {
            return;
          }
          loading = true;
          void loadBundle(CAP_WINDOW_REFETCH, 'Window refetch')
            .then((b) => {
              loading = false;
              if (!disposed && b.windowRefetchCapability !== null) {
                delegate = b.windowRefetchCapability.create(options);
                delegate.sync();
              }
              return undefined;
            })
            .catch(() => {
              loading = false;
              return undefined;
            });
        },
        dispose(): void {
          disposed = true;
          delegate?.dispose();
          delegate = null;
        },
      };
    },
  });
