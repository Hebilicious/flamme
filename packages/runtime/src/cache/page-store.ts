/**
 * Modular `@paginate` page table and record-pinning capability for `Cache` (§6.8, §6.10).
 *
 * Extracted from `cache/index.ts` so SPAs without `@paginate` ship 0 bytes of page entry tracking,
 * page snapshot conversion, and dynamic `./pages.js` imports.
 */
import type { Artifact, RecordId, Variables } from '../artifact.js';
import type { Cache, CacheLayer, ConnectionSnapshot } from '../cache.js';
import type { CacheCapabilityHost, PagesCapability } from '../capabilities.js';
import type { PageKey, SerializedPage } from '../serialize.js';
import { ensureCachePages, getPagesSync } from './page-handlers.js';
import { fromSerializedPage, toSerializedPage } from './page-lite.js';
import type { KnownPage, PageEntry } from './pages.js';

interface PageStoreState {
  readonly pages: Map<PageKey, PageEntry>;
  readonly dirtyPages: Set<PageKey>;
  readonly recordsByPage: Map<PageKey, Set<RecordId>>;
  readonly pagesByRecord: Map<RecordId, Set<PageKey>>;
}

const pageStoreByCache = new WeakMap<Cache, PageStoreState>();

function storeFor(cache: Cache): PageStoreState {
  let state = pageStoreByCache.get(cache);
  if (state === undefined) {
    state = {
      pages: new Map(),
      dirtyPages: new Set(),
      recordsByPage: new Map(),
      pagesByRecord: new Map(),
    };
    pageStoreByCache.set(cache, state);
  }
  return state;
}

function createPageEntry(
  current: ConnectionSnapshot | null,
  mode: 'SinglePage' | 'Infinite',
): PageEntry {
  return { current, after: null, before: null, mode, known: new Map<string, KnownPage>() };
}

function pageSignature(after: string | null, before: string | null): string {
  return `${after ?? ''}|${before ?? ''}`;
}

function cursorsOf(pageVariables: Variables): { after: string | null; before: string | null } {
  return {
    after: typeof pageVariables['after'] === 'string' ? pageVariables['after'] : null,
    before: typeof pageVariables['before'] === 'string' ? pageVariables['before'] : null,
  };
}

function pageEntryOf(
  store: PageStoreState,
  key: PageKey,
  mode: 'SinglePage' | 'Infinite',
): PageEntry {
  let entry = store.pages.get(key);
  if (entry === undefined) {
    entry = createPageEntry(null, mode);
    store.pages.set(key, entry);
  }
  return entry;
}

function trackPage(store: PageStoreState, key: PageKey): void {
  store.dirtyPages.add(key);
  const previous = store.recordsByPage.get(key);
  if (previous !== undefined) {
    store.recordsByPage.delete(key);
    for (const recordId of previous) {
      const keys = store.pagesByRecord.get(recordId);
      keys?.delete(key);
      if (keys !== undefined && keys.size === 0) {
        store.pagesByRecord.delete(recordId);
      }
    }
  }
  const current = store.pages.get(key)?.current ?? null;
  if (current === null) {
    return;
  }
  const records = new Set<RecordId>();
  for (const id of current.ids) {
    records.add(id);
  }
  for (const edge of current.edges) {
    records.add(edge.id);
  }
  if (records.size === 0) {
    return;
  }
  store.recordsByPage.set(key, records);
  for (const recordId of records) {
    let keys = store.pagesByRecord.get(recordId);
    if (keys === undefined) {
      keys = new Set();
      store.pagesByRecord.set(recordId, keys);
    }
    keys.add(key);
  }
}

function clearPageTracking(store: PageStoreState): void {
  store.dirtyPages.clear();
  store.recordsByPage.clear();
  store.pagesByRecord.clear();
}

function pageIsBaseOnly(cache: Cache, page: ConnectionSnapshot, base: CacheLayer): boolean {
  for (const id of page.ids) {
    if (!cache.storage.hasRecord(id, base)) {
      return false;
    }
  }
  for (const edge of page.edges) {
    if (!cache.storage.hasRecord(edge.id, base)) {
      return false;
    }
  }
  return true;
}

function serializePageEntry(
  cache: Cache,
  store: PageStoreState,
  key: PageKey,
  base: CacheLayer,
): SerializedPage | null {
  const entry = store.pages.get(key);
  if (entry === undefined || entry.current === null) {
    return null;
  }
  if (!pageIsBaseOnly(cache, entry.current, base)) {
    return null;
  }
  return toSerializedPage(entry.current, entry.mode);
}

/** Standard `@paginate` cache capability hook wired into `Cache` when pagination is enabled. */
export const pagesCapability: PagesCapability = /* @__PURE__ */ Object.freeze({
  ensureLoaded: async (cache: Cache): Promise<void> => {
    await ensureCachePages(cache);
  },
  pageKey: (
    _host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ): PageKey | null => {
    if (artifact.refetch === undefined) {
      return null;
    }
    return getPagesSync()?.pageKeyFor(artifact, variables) ?? null;
  },
  page: (host: CacheCapabilityHost, key: PageKey): ConnectionSnapshot | null =>
    pageStoreByCache.get(host.cache)?.pages.get(key)?.current ?? null,
  pageMode: (host: CacheCapabilityHost, key: PageKey): 'SinglePage' | 'Infinite' | null =>
    pageStoreByCache.get(host.cache)?.pages.get(key)?.mode ?? null,
  knownPages: (host: CacheCapabilityHost, key: PageKey): readonly ConnectionSnapshot[] => {
    const entry = pageStoreByCache.get(host.cache)?.pages.get(key);
    return entry === undefined ? [] : [...entry.known.values()].map((page) => page.snapshot);
  },
  setPage: (
    host: CacheCapabilityHost,
    key: PageKey,
    page: ConnectionSnapshot,
    mode: 'SinglePage' | 'Infinite',
    pageVariables?: Variables,
  ): void => {
    const store = storeFor(host.cache);
    const entry = pageEntryOf(store, key, mode);
    const cursors = cursorsOf(pageVariables ?? {});
    entry.current = page;
    entry.after = cursors.after;
    entry.before = cursors.before;
    entry.known.set(pageSignature(cursors.after, cursors.before), {
      snapshot: page,
      after: cursors.after,
      before: cursors.before,
    });
    trackPage(store, key);
  },
  connection: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ): ConnectionSnapshot | null => {
    if (artifact.refetch === undefined) {
      return null;
    }
    return getPagesSync()?.buildConnection(host.cache, artifact, variables) ?? null;
  },
  capturePage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    pageVariables: Variables = variables,
  ): ConnectionSnapshot | null => {
    if (artifact.refetch === undefined) {
      return null;
    }
    const pages = getPagesSync();
    if (pages === null) {
      return null;
    }
    const connection = pages.buildConnection(host.cache, artifact, variables);
    const key = pages.pageKeyFor(artifact, variables);
    if (connection === null || key === null) {
      return null;
    }
    pagesCapability.setPage(host, key, connection, artifact.refetch.mode, pageVariables);
    return connection;
  },
  adoptPage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    options: { readonly direction: 'forward' | 'backward'; readonly pageVariables?: Variables },
  ): boolean => {
    if (artifact.refetch === undefined) {
      return false;
    }
    const pages = getPagesSync();
    if (pages === null) {
      return false;
    }
    const store = storeFor(host.cache);
    return pages.adoptPageEntry({
      cache: host.cache,
      artifact,
      variables,
      options,
      pageEntry: (key, mode) => pageEntryOf(store, key, mode),
      trackPage: (key) => trackPage(store, key),
      markRecordsDirty: host.markRecordsDirty,
    });
  },
  pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>): void => {
    const store = pageStoreByCache.get(host.cache);
    if (store === undefined) {
      return;
    }
    for (const entry of store.pages.values()) {
      for (const page of entry.known.values()) {
        for (const id of page.snapshot.ids) {
          into.add(id);
        }
        for (const edge of page.snapshot.edges) {
          into.add(edge.id);
        }
      }
    }
  },
  serializePages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
  ): Record<PageKey, SerializedPage> => {
    const store = pageStoreByCache.get(host.cache);
    if (store === undefined) {
      return {};
    }
    const pages: Record<PageKey, SerializedPage> = {};
    for (const key of [...store.pages.keys()].toSorted()) {
      const entry = serializePageEntry(host.cache, store, key, base);
      if (entry !== null) {
        pages[key] = entry;
      }
    }
    return pages;
  },
  drainDirtyPages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
    existence: ReadonlySet<RecordId>,
  ): Map<PageKey, SerializedPage | null> => {
    const pages = new Map<PageKey, SerializedPage | null>();
    const store = pageStoreByCache.get(host.cache);
    if (store === undefined) {
      return pages;
    }
    const dirtyPages = new Set(store.dirtyPages);
    store.dirtyPages.clear();
    for (const recordId of existence) {
      for (const key of store.pagesByRecord.get(recordId) ?? []) {
        dirtyPages.add(key);
      }
    }
    for (const key of dirtyPages) {
      pages.set(key, serializePageEntry(host.cache, store, key, base));
    }
    return pages;
  },
  hasDirtyPages: (host: CacheCapabilityHost): boolean =>
    (pageStoreByCache.get(host.cache)?.dirtyPages.size ?? 0) > 0,
  restorePages: (
    host: CacheCapabilityHost,
    mode: 'replace' | 'preserve',
    entries: Readonly<Record<PageKey, SerializedPage>>,
  ): void => {
    const store = storeFor(host.cache);
    if (mode === 'replace') {
      store.pages.clear();
      clearPageTracking(store);
    }
    for (const [key, page] of Object.entries(entries)) {
      if (mode === 'preserve' && store.pages.has(key)) {
        continue;
      }
      const hydrated = fromSerializedPage(page);
      const entry = createPageEntry(hydrated, page.mode);
      entry.known.set(pageSignature(null, null), {
        snapshot: hydrated,
        after: null,
        before: null,
      });
      store.pages.set(key, entry);
      trackPage(store, key);
    }
  },
  clear: (host: CacheCapabilityHost): void => {
    const store = pageStoreByCache.get(host.cache);
    if (store === undefined) {
      return;
    }
    store.pages.clear();
    clearPageTracking(store);
  },
});
