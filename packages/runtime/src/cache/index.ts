/**
 * The lean `CoreCache` facade (§6): storage, subscriptions, staleness, GC, and capability hooks.
 *
 * Optional subsystems (SSR snapshots & streaming deltas, `@loading` frames, `@defer` read hooks,
 * `@required` bubbling, `@list` management, `@paginate` page tracking, and `@optimisticKey`
 * remapping) are attached via `CacheConfig.capabilities` so modular SPAs ship 0 bytes of unused
 * capability code. Direct `new Cache(config)` construction wraps `CoreCache` with full default
 * capabilities (`./full.js`) so all existing callers keep 100% identical behavior.
 */
import type {
  Artifact,
  FragmentKey,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type {
  CacheConfig,
  CacheFieldModifier,
  CacheLayer,
  ConnectionSnapshot,
  InvalidateOptions,
  ListHandle,
  ReadOptions,
  ReadResult,
  SubscriptionSpec,
  WriteOptions,
  WriteResult,
} from '../cache.js';
import {
  cacheCapabilitiesOf,
  missingCapabilityError,
  resolveModularCacheCapabilities,
  setCacheCapabilities,
  type CacheCapabilityHost,
  type ResolvedCacheCapabilities,
  type SsrStreamDeltaInput,
} from '../capabilities.js';
import type { GraphQLResponseError } from '../client.js';
import { detectPayloadOmissions, type DetectPayloadOmissionsOptions } from '../omissions.js';
import type { HydrateOptions, PageKey, SerializedCache, SerializedChanges } from '../serialize.js';
import { GarbageCollector } from './gc.js';
import type { ReadContext, WriteContext } from './internal.js';
import { fieldNameOf } from './keys.js';
import type { ListManager } from './lists.js';
import { collectFieldRefs, readForSubscription, readSelection } from './read.js';
import { StaleManager } from './stale.js';
import { CoreStorage, isLinkTarget } from './core-storage.js';
import { CacheSubscriptions } from './subscriptions.js';
import { writeSelection } from './write.js';

declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;
declare const FLAMME_CAP_EMBEDDED_MERGE: boolean | undefined;

const CAP_SNAPSHOT: boolean = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_OPTIMISTIC: boolean =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
const CAP_EMBEDDED_MERGE: boolean =
  typeof FLAMME_CAP_EMBEDDED_MERGE === 'undefined' || FLAMME_CAP_EMBEDDED_MERGE;
const ANY_HOST_CAP: boolean = CAP_SNAPSHOT || CAP_LISTS || CAP_PAGINATE || CAP_OPTIMISTIC;
const EMPTY_FRAGMENTS: ReadonlyMap<string, SubscriptionSelection> = new Map();
const EMPTY_MERGE_TYPES: ReadonlySet<string> = new Set();

function systemClock(): number {
  return Date.now();
}

/**
 * The core normalized cache without eager imports of optional subsystems.
 *
 * Use `createModularCache(config)` for capability-trimmed bundles, or `new Cache(config)` for
 * backward-compatible full defaults.
 */
export class CoreCache {
  readonly config: CacheConfig;
  /** The layered record store; exposed so a caller can build a layer and read it back (§6.2). */
  readonly storage: CoreStorage;
  /** The refcounted subscription registry behind `subscribe` (§6.6). */
  readonly subscriptions: CacheSubscriptions;
  /** The stale manager behind `markRecordStale`/`refresh`/`getFieldTime` (§6.9). */
  readonly stale: StaleManager;
  /** The garbage collector behind the record budget (§6.11). */
  readonly gc: GarbageCollector;

  #dataEpoch = 0;
  readonly #clearListeners = new Set<() => void>();
  readonly #fragments: Map<string, SubscriptionSelection> | null;
  #fragmentsVersion = 0;
  readonly #mergeTypes: ReadonlySet<string>;
  readonly #capabilities: ResolvedCacheCapabilities;
  readonly #host: CacheCapabilityHost | null;
  readonly #context: WriteContext;
  #scope: string | undefined;

  constructor(config: CacheConfig = {}, clock: () => number = systemClock) {
    this.config = config;
    this.#mergeTypes = CAP_EMBEDDED_MERGE ? new Set(config.mergeTypes) : EMPTY_MERGE_TYPES;
    this.#fragments = CAP_FRAGMENTS ? new Map<string, SubscriptionSelection>() : null;
    this.#capabilities = resolveModularCacheCapabilities(config.capabilities);
    const mergeListLinks = CAP_LISTS ? this.#capabilities.lists?.mergeListLinks : undefined;
    this.storage =
      (CAP_SNAPSHOT ? this.#capabilities.snapshot?.createStorage(mergeListLinks) : undefined) ??
      new CoreStorage(mergeListLinks);
    this.#scope = config.scope;
    setCacheCapabilities(this, this.#capabilities);
    this.#host = ANY_HOST_CAP
      ? {
          cache: this,
          markRecordsDirty: (records) => {
            this.#markRecordsDirty(records);
          },
          markDirty: (keys) => this.#markDirty(keys),
        }
      : null;
    if (ANY_HOST_CAP && this.#host !== null) {
      cacheHosts.set(this, this.#host);
    }
    this.stale = new StaleManager({
      clock,
      typeIndex: () => this.storage.typeIndex,
      onRefresh: (records) => {
        this.#markRecordsDirty(records);
      },
    });
    this.gc = new GarbageCollector({
      maxRecords: config.gc?.maxRecords ?? 10_000,
      records: () => this.storage.knownRecords(),
      pins: () => this.#pins(),
      onEvict: (records) => {
        this.#evict(records);
        config.gc?.onEvict?.(records);
      },
    });
    const getLists = (): ListManager => this.lists;
    const getListsIfLoaded = (): ListManager | null =>
      CAP_LISTS && this.#host !== null
        ? (this.#capabilities.lists?.getManagerIfLoaded(this.#host) ?? null)
        : null;
    const getFragmentsVersion = (): number => this.#fragmentsVersion;
    const getStaleTime = (): number | 'infinite' => this.config.staleTime ?? 'infinite';
    this.#context = {
      config: this.config,
      storage: this.storage,
      get lists(): ListManager {
        return getLists();
      },
      get listsIfLoaded(): ListManager | null {
        return getListsIfLoaded();
      },
      stale: this.stale,
      fragments: this.#fragments ?? EMPTY_FRAGMENTS,
      get fragmentsVersion(): number {
        return getFragmentsVersion();
      },
      get staleTime(): number | 'infinite' {
        return getStaleTime();
      },
      capabilities: this.#capabilities,
      gc: this.gc,
      mergeTypes: this.#mergeTypes,
    };
    if (CAP_REFETCH) {
      cacheReadContexts.set(this, this.#context);
    }
    this.subscriptions = subscriptionsFor(this.#context);
  }

  /** Compatibility scope stamped into serialized snapshots and checked by `hydrate`. */
  get scope(): string {
    if (this.#scope === undefined) {
      this.#scope = CAP_SNAPSHOT
        ? (this.#capabilities.snapshot?.computeScope(this.config) ?? '')
        : '';
    }
    return this.#scope;
  }

  /** The named-list manager behind `list(name)` (§6.7), instantiated lazily on first `@list` use. */
  declare readonly lists: ListManager;

  /** Optional sink for a listener that threw during a flush (§6.6). */
  get onListenerError(): ((error: unknown, key: FragmentKey) => void) | undefined {
    return this.subscriptions.onListenerError;
  }

  set onListenerError(hook: ((error: unknown, key: FragmentKey) => void) | undefined) {
    this.subscriptions.onListenerError = hook;
  }

  /** Monotonic; bumped once per notification flush (§6.6). */
  get epoch(): number {
    return this.subscriptions.flushes;
  }

  /** Reads a selection, masked by default, with structural sharing when `previous` is supplied. */
  read<TData>(options: ReadOptions): ReadResult<TData> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- generated $result types are asserted, never checked, at the read boundary
    return readSelection(this.#context, options) as ReadResult<TData>;
  }

  /**
   * Checks a raw incoming server payload against `selection` before cache normalization and
   * returns errors for requested fields omitted by the server.
   */
  detectPayloadOmissions(
    selection: SubscriptionSelection,
    data: unknown,
    variables: Variables,
    existingErrors?: readonly GraphQLResponseError[] | null,
    options?: DetectPayloadOmissionsOptions,
  ): readonly GraphQLResponseError[] {
    return detectPayloadOmissions(
      selection,
      data,
      variables,
      existingErrors,
      this.#fragments ?? undefined,
      options,
    );
  }

  /**
   * Resolves every `(recordId, fieldKey)` pair referenced by reading a selection against the
   * current cache, including fields selected through spread fragments.
   */
  declare fieldRefs: (options: {
    readonly selection: SubscriptionSelection;
    readonly parent?: RecordId;
    readonly variables?: Variables;
  }) => readonly (readonly [RecordId, string])[];

  /** Writes a payload into a layer, then marks the exact keys whose fields changed dirty. */
  write(options: WriteOptions): WriteResult {
    const outcome = writeSelection(this.#context, options);
    if (
      CAP_SNAPSHOT &&
      this.#host !== null &&
      (options.layer === undefined || options.layer === this.storage.baseLayer())
    ) {
      this.#capabilities.snapshot?.syncSsrStreamOwnership(this.#host);
    }
    const dirty = this.#markDirty(this.subscriptions.keysForChanges(outcome.changes));
    if (this.storage.knownRecords().size > this.gc.maxRecords) {
      this.gc.collect();
    }
    return { records: outcome.records, fields: outcome.fields, dirty };
  }

  /** Registers a listener at fragment granularity; the returned function unreferences it. */
  subscribe(spec: SubscriptionSpec): () => void {
    return this.subscriptions.subscribe(spec);
  }

  /** The imperative handle for a registered list; an unknown name is FLM4003. */
  declare list: (name: string) => ListHandle;

  /**
   * Marks the records and every key that reads them dirty, bypassing the field test (rule 7).
   * Pass `{ refetch: true }` to emit `{ kind: 'refetch' }` so active subscribed queries refetch.
   */
  refresh(recordId: RecordId | readonly RecordId[], options?: InvalidateOptions): void {
    if (options?.refetch === true) {
      const records = typeof recordId === 'string' ? [recordId] : recordId;
      for (const id of records) {
        this.stale.markRecordStale(id);
      }
      this.#markRecordsRefetch(records);
      return;
    }
    this.stale.refresh(recordId);
  }

  /** Marks every field of a record stale (§6.9). */
  markRecordStale(recordId: RecordId): void {
    this.stale.markRecordStale(recordId);
  }

  /**
   * Marks every record of `type` stale and dirties the keys that read them (rule 8).
   * Pass `{ refetch: true }` to emit `{ kind: 'refetch' }` so active subscribed queries refetch.
   */
  markTypeStale(type: string, options?: InvalidateOptions): void {
    this.stale.markTypeStale(type);
    const records = this.storage.typeIndex.get(type) ?? [];
    if (options?.refetch === true) {
      this.#markRecordsRefetch(records);
    } else {
      this.#markRecordsDirty(records);
    }
  }

  /**
   * Modifies fields on one normalized record directly or via `(currentValue) => nextValue`
   * updaters, marking modified fields fresh and notifying affected subscribers.
   */
  modify(
    recordId: RecordId,
    fields: Readonly<Record<string, CacheFieldModifier>>,
    options: { readonly layer?: CacheLayer } = {},
  ): void {
    const layer = options.layer ?? this.storage.baseLayer();
    const pending: { readonly field: string; readonly link: boolean; readonly next: unknown }[] =
      [];
    for (const [field, entry] of Object.entries(fields)) {
      const resolved = this.storage.resolve(recordId, field, layer);
      const next: unknown =
        typeof entry === 'function'
          ? Reflect.apply(entry, undefined, [resolved.found ? resolved.value : undefined])
          : entry;
      if (next === undefined) {
        continue;
      }
      pending.push({ field, link: resolved.link, next });
    }
    if (pending.length === 0) {
      return;
    }
    const changes: [RecordId, string][] = [];
    for (const { field, link, next } of pending) {
      if (link && isLinkTarget(next)) {
        this.storage.setLink(recordId, field, next, layer);
      } else {
        this.storage.set(recordId, field, next, layer);
      }
      this.stale.markFresh(recordId, field, layer.id);
      changes.push([recordId, field]);
    }
    if (CAP_SNAPSHOT && this.#host !== null && layer === this.storage.baseLayer()) {
      this.#capabilities.snapshot?.syncSsrStreamOwnership(this.#host);
    }
    this.#markDirty(this.subscriptions.keysForChanges(changes));
  }

  /**
   * Evicts every stored field key on `recordId` whose GraphQL field name matches `fieldName`
   * (optionally filtered by `predicate(fieldKey)`), marking evicted fields stale and notifying
   * subscribers. Returns `true` when at least one field key was removed.
   */
  evictField(
    recordId: RecordId,
    fieldName: string,
    predicate?: (fieldKey: string) => boolean,
    options: { readonly layer?: CacheLayer } = {},
  ): boolean {
    const layer = options.layer ?? this.storage.baseLayer();
    const keys = new Set<string>();
    for (const key of layer.fields.get(recordId)?.keys() ?? []) {
      if ((key === fieldName || fieldNameOf(key) === fieldName) && predicate?.(key) !== false) {
        keys.add(key);
      }
    }
    for (const key of layer.links.get(recordId)?.keys() ?? []) {
      if ((key === fieldName || fieldNameOf(key) === fieldName) && predicate?.(key) !== false) {
        keys.add(key);
      }
    }
    const changes: [RecordId, string][] = [];
    for (const key of keys) {
      if (this.storage.deleteField(recordId, key, layer)) {
        this.stale.markFieldStale(recordId, key);
        changes.push([recordId, key]);
      }
    }
    if (changes.length === 0) {
      return false;
    }
    if (CAP_SNAPSHOT && this.#host !== null && layer === this.storage.baseLayer()) {
      this.#capabilities.snapshot?.syncSsrStreamOwnership(this.#host);
    }
    this.#markDirty(this.subscriptions.keysForChanges(changes));
    return true;
  }

  /** The write time of a field, or `null` when the field was never written or hydrated. */
  getFieldTime(recordId: RecordId, field: string): number | null {
    return this.stale.getFieldTime(recordId, field);
  }

  /** Deletes a record and marks every key touching it dirty. */
  delete(recordId: RecordId, options: { layer?: CacheLayer } = {}): void {
    const layer = options.layer ?? this.storage.baseLayer();
    this.storage.deleteRecord(recordId, layer);
    if (CAP_LISTS && this.#host !== null) {
      this.#capabilities.lists?.removeRecord(this.#host, recordId, layer);
    }
    if (CAP_SNAPSHOT && this.#host !== null && layer === this.storage.baseLayer()) {
      this.#capabilities.snapshot?.syncSsrStreamOwnership(this.#host);
    }
    this.stale.markRecordStale(recordId);
    this.#markRecordsDirty([recordId]);
  }

  /** Pushes an optimistic layer; reads resolve from the top of the stack down (§6.2). */
  createLayer(optimistic: boolean): CacheLayer {
    return this.storage.createLayer(optimistic);
  }

  /** Merges a layer down (`resolve: true`) or drops it (`resolve: false`, the default). */
  clearLayer(layer: CacheLayer, options: { resolve?: boolean } = {}): void {
    if (!CAP_OPTIMISTIC_LAYERS || this.storage.isDetached(layer)) {
      return;
    }
    if (options.resolve === true) {
      this.storage.resolveLayer(layer);
      if (CAP_SNAPSHOT && this.#host !== null) {
        this.#capabilities.snapshot?.syncSsrStreamOwnership(this.#host);
      }
      this.#markRecordsDirty(recordsOf(layer));
      return;
    }
    for (const [recordId, fields] of layer.fields) {
      for (const field of fields.keys()) {
        this.stale.markFieldStale(recordId, field);
      }
    }
    for (const recordId of layer.deleted) {
      this.stale.markRecordStale(recordId);
    }
    const affected = recordsOf(layer);
    this.storage.removeLayer(layer);
    this.stale.dropLayer(layer.id);
    this.#markRecordsDirty(affected);
  }

  /** Renames one record to another inside an open layer, rewriting every reference (§7.14). */
  declare remapOptimistic: (from: RecordId, to: RecordId, layer: CacheLayer) => boolean;

  /** The one wire format: the base layer's tables plus lists, pages and `fetchedAt` (§6.10). */
  declare serialize: () => SerializedCache;

  /** Encodes a base snapshot for SSR, sharing field names across uniform scalar rows. */
  declare serializeJSON: () => string;

  /** Restores a `serializeJSON` payload or an ordinary JSON snapshot after full validation. */
  declare hydrateJSON: (text: string, options?: HydrateOptions) => void;

  /** The changes since the previous drain, in `Cache.serialize()`'s shape (§6.10). */
  declare serializeChanges: () => SerializedChanges;

  /** `true` when `Cache.serializeChanges` would report anything. */
  declare hasSerializedChanges: () => boolean;

  /** Restores a validated snapshot into the base layer (§6.10). */
  declare hydrate: (snapshot: SerializedCache, options?: HydrateOptions) => void;

  /** Fills the cache from a snapshot without replacing records it already holds (§6.10). */
  declare hydrateMissing: (
    snapshot: SerializedCache,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;

  /** Records initial SSR base-layer list state for incoming `@stream` list chunks. */
  declare trackSsrStreamList: (
    recordId: RecordId,
    fieldKey: string,
    options?: { readonly browserOwned?: boolean },
  ) => void;

  /** Releases SSR stream ownership for one settled `(recordId, fieldKey)` list. */
  declare releaseSsrStreamList: (recordId: RecordId, fieldKey: string) => void;

  /** Releases SSR stream ownership for every tracked list once the SSR stream ends. */
  declare clearSsrStreamLists: () => void;

  /** Merges a validated streaming SSR delta into the base layer without overwriting browser writes. */
  declare applyStreamDelta: (
    delta: SsrStreamDeltaInput,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;

  /** Delivers pending notifications now instead of on the next microtask (§6.6). */
  flush(): void {
    this.subscriptions.flush();
  }

  /** Registers a fragment selection so a spread's fields are written by `write` (§6.4). */
  registerFragment(name: string, selection: SubscriptionSelection): void {
    if (!CAP_FRAGMENTS || this.#fragments === null) {
      return;
    }
    if (this.#fragments.get(name) !== selection) {
      this.#fragments.set(name, selection);
      this.#fragmentsVersion += 1;
    }
  }

  /** Returns a registered fragment's selection, or `undefined` if not yet registered. */
  fragmentSelection(name: string): SubscriptionSelection | undefined {
    return CAP_FRAGMENTS ? this.#fragments?.get(name) : undefined;
  }

  /** `<artifact name>.<path>|<root key raw>` for an artifact's paginated field, or `null` (§6.10). */
  declare pageKey: (artifact: Artifact, variables: Variables) => PageKey | null;

  /** The current page snapshot for a page key, or `null`. */
  declare page: (key: PageKey) => ConnectionSnapshot | null;

  /** The pagination mode recorded for a page key, or `null`. */
  declare pageMode: (key: PageKey) => 'SinglePage' | 'Infinite' | null;

  /** Every page seen for a page key, in visit order (the SinglePage navigation cache). */
  declare knownPages: (key: PageKey) => readonly ConnectionSnapshot[];

  /** Records a page snapshot explicitly (the client's write path calls `capturePage` instead). */
  declare setPage: (
    key: PageKey,
    page: ConnectionSnapshot,
    mode: 'SinglePage' | 'Infinite',
    pageVariables?: Variables,
  ) => void;

  /** The current connection snapshot of an artifact's paginated field, read unmasked (§6.8). */
  declare connection: (artifact: Artifact, variables: Variables) => ConnectionSnapshot | null;

  /** Rebuilds and stores the current page snapshot for an artifact's paginated field (§6.10). */
  declare capturePage: (
    artifact: Artifact,
    variables: Variables,
    pageVariables?: Variables,
  ) => ConnectionSnapshot | null;

  /** Makes the page addressed by `pageVariables` the current page when it is already cached. */
  declare adoptPage: (
    artifact: Artifact,
    variables: Variables,
    options: { readonly direction: 'forward' | 'backward'; readonly pageVariables?: Variables },
  ) => boolean;

  /** Drops every record, listener, list, page and fragment registration. */
  reset(): void {
    this.storage.reset();
    if (CAP_LISTS && this.#host !== null) {
      this.#capabilities.lists?.clear(this.#host);
    }
    this.subscriptions.clear();
    this.stale.clear();
    this.gc.clear();
    if (CAP_PAGINATE && this.#host !== null) {
      this.#capabilities.pages?.clear(this.#host);
    }
    if (CAP_SNAPSHOT && this.#host !== null) {
      this.#capabilities.snapshot?.clear(this.#host);
    }
    if (CAP_FRAGMENTS) {
      this.#fragments?.clear();
    }
  }

  /** Forgets every record, list, page and freshness mark while keeping live listeners subscribed. */
  clearData(): void {
    this.#dataEpoch += 1;
    this.storage.reset();
    if (CAP_LISTS && this.#host !== null) {
      this.#capabilities.lists?.clear(this.#host);
    }
    this.stale.clear();
    this.gc.clear();
    if (CAP_PAGINATE && this.#host !== null) {
      this.#capabilities.pages?.clear(this.#host);
    }
    if (CAP_SNAPSHOT && this.#host !== null) {
      this.#capabilities.snapshot?.clear(this.#host);
    }
    this.subscriptions.markAllDirty();
    this.flush();
    for (const listener of Array.from(this.#clearListeners)) {
      listener();
    }
  }

  /** The data epoch: how many times `Cache.clearData` has run. */
  get dataEpoch(): number {
    return this.#dataEpoch;
  }

  /** Runs `listener` after every `Cache.clearData`. The returned function unregisters it. */
  onDataCleared(listener: () => void): () => void {
    this.#clearListeners.add(listener);
    return () => {
      this.#clearListeners.delete(listener);
    };
  }

  /** The SSR teardown: `reset()`, leaving the instance empty and reusable (§6.10, D6). */
  dispose(): void {
    this.reset();
  }

  #markDirty(keys: Iterable<string>): string[] {
    const list = [...keys];
    this.subscriptions.markDirty(list);
    return list;
  }

  #markRecordsDirty(records: Iterable<RecordId>): void {
    this.#markDirty(this.subscriptions.keysForRecords(records));
  }

  #markRecordsRefetch(records: Iterable<RecordId>): void {
    this.subscriptions.markRefetch(this.subscriptions.keysForRecords(records));
  }

  #pins(): ReadonlySet<RecordId> {
    const pins = new Set<RecordId>(['_ROOT_']);
    for (const recordId of this.subscriptions.pinnedRecords()) {
      pins.add(recordId);
    }
    if (CAP_LISTS && this.#host !== null) {
      this.#capabilities.lists?.pinnedRecords(this.#host, pins);
    }
    if (CAP_PAGINATE && this.#host !== null) {
      this.#capabilities.pages?.pinnedRecords(this.#host, pins);
    }
    return pins;
  }

  #evict(records: readonly RecordId[]): void {
    for (const recordId of records) {
      for (const layer of this.storage.layers) {
        this.storage.deleteRecord(recordId, layer);
      }
      this.storage.forget(recordId);
      if (CAP_LISTS && this.#host !== null) {
        this.#capabilities.lists?.removeRecord(this.#host, recordId, this.storage.baseLayer());
        this.#capabilities.lists?.forgetParent(this.#host, recordId);
      }
      this.stale.forget(recordId);
    }
    this.#markRecordsDirty(records);
  }
}

const cacheHosts = new WeakMap<CoreCache, CacheCapabilityHost>();
const cacheReadContexts = new WeakMap<CoreCache, ReadContext>();

function hostOf(cache: CoreCache): CacheCapabilityHost {
  return cacheHosts.get(cache)!;
}

if (CAP_LISTS) {
  Object.defineProperty(CoreCache.prototype, 'lists', {
    get(this: CoreCache): ListManager {
      const cap = cacheCapabilitiesOf(this).lists;
      if (cap === null) {
        throw missingCapabilityError('lists', 'Cache.lists');
      }
      return cap.getManager(hostOf(this));
    },
    configurable: true,
  });
  CoreCache.prototype.list = function (this: CoreCache, name: string): ListHandle {
    const cap = cacheCapabilitiesOf(this).lists;
    if (cap === null) {
      throw missingCapabilityError('lists', 'Cache.list');
    }
    return cap.listHandle(hostOf(this), name);
  };
}

if (CAP_REFETCH) {
  CoreCache.prototype.fieldRefs = function (
    this: CoreCache,
    options: {
      readonly selection: SubscriptionSelection;
      readonly parent?: RecordId;
      readonly variables?: Variables;
    },
  ): readonly (readonly [RecordId, string])[] {
    return collectFieldRefs(cacheReadContexts.get(this)!, {
      selection: options.selection,
      parent: options.parent ?? '_ROOT_',
      variables: options.variables ?? {},
    });
  };
}

if (CAP_OPTIMISTIC) {
  CoreCache.prototype.remapOptimistic = function (
    this: CoreCache,
    from: RecordId,
    to: RecordId,
    layer: CacheLayer,
  ): boolean {
    const cap = cacheCapabilitiesOf(this).optimistic;
    if (cap === null) {
      throw missingCapabilityError('optimistic', 'Cache.remapOptimistic');
    }
    return cap.remapOptimistic(hostOf(this), from, to, layer);
  };
}

if (CAP_SNAPSHOT) {
  Object.assign(CoreCache.prototype, {
    serialize(this: CoreCache): SerializedCache {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.serialize');
      }
      return cap.serialize(hostOf(this));
    },
    serializeJSON(this: CoreCache): string {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.serializeJSON');
      }
      return cap.serializeJSON(hostOf(this));
    },
    hydrateJSON(this: CoreCache, text: string, options?: HydrateOptions): void {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.hydrateJSON');
      }
      cap.hydrateJSON(hostOf(this), text, options);
    },
    serializeChanges(this: CoreCache): SerializedChanges {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.serializeChanges');
      }
      return cap.serializeChanges(hostOf(this));
    },
    hasSerializedChanges(this: CoreCache): boolean {
      return cacheCapabilitiesOf(this).snapshot?.hasSerializedChanges(hostOf(this)) ?? false;
    },
    hydrate(this: CoreCache, snapshot: SerializedCache, options?: HydrateOptions): void {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.hydrate');
      }
      cap.hydrate(hostOf(this), snapshot, options);
    },
    hydrateMissing(
      this: CoreCache,
      snapshot: SerializedCache,
      options?: Omit<HydrateOptions, 'merge'>,
    ): void {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.hydrateMissing');
      }
      cap.hydrateMissing(hostOf(this), snapshot, options);
    },
    trackSsrStreamList(
      this: CoreCache,
      recordId: RecordId,
      fieldKey: string,
      options?: { readonly browserOwned?: boolean },
    ): void {
      cacheCapabilitiesOf(this).snapshot?.trackSsrStreamList(
        hostOf(this),
        recordId,
        fieldKey,
        options,
      );
    },
    releaseSsrStreamList(this: CoreCache, recordId: RecordId, fieldKey: string): void {
      cacheCapabilitiesOf(this).snapshot?.releaseSsrStreamList(hostOf(this), recordId, fieldKey);
    },
    clearSsrStreamLists(this: CoreCache): void {
      cacheCapabilitiesOf(this).snapshot?.clearSsrStreamLists(hostOf(this));
    },
    applyStreamDelta(
      this: CoreCache,
      delta: SsrStreamDeltaInput,
      options?: Omit<HydrateOptions, 'merge'>,
    ): void {
      const cap = cacheCapabilitiesOf(this).snapshot;
      if (cap === null) {
        throw missingCapabilityError('snapshot', 'Cache.applyStreamDelta');
      }
      cap.applyStreamDelta(hostOf(this), delta, options);
    },
  });
}

if (CAP_PAGINATE) {
  Object.assign(CoreCache.prototype, {
    pageKey(this: CoreCache, artifact: Artifact, variables: Variables): PageKey | null {
      return cacheCapabilitiesOf(this).pages?.pageKey(hostOf(this), artifact, variables) ?? null;
    },
    page(this: CoreCache, key: PageKey): ConnectionSnapshot | null {
      return cacheCapabilitiesOf(this).pages?.page(hostOf(this), key) ?? null;
    },
    pageMode(this: CoreCache, key: PageKey): 'SinglePage' | 'Infinite' | null {
      return cacheCapabilitiesOf(this).pages?.pageMode(hostOf(this), key) ?? null;
    },
    knownPages(this: CoreCache, key: PageKey): readonly ConnectionSnapshot[] {
      return cacheCapabilitiesOf(this).pages?.knownPages(hostOf(this), key) ?? [];
    },
    setPage(
      this: CoreCache,
      key: PageKey,
      page: ConnectionSnapshot,
      mode: 'SinglePage' | 'Infinite',
      pageVariables?: Variables,
    ): void {
      cacheCapabilitiesOf(this).pages?.setPage(hostOf(this), key, page, mode, pageVariables);
    },
    connection(
      this: CoreCache,
      artifact: Artifact,
      variables: Variables,
    ): ConnectionSnapshot | null {
      return cacheCapabilitiesOf(this).pages?.connection(hostOf(this), artifact, variables) ?? null;
    },
    capturePage(
      this: CoreCache,
      artifact: Artifact,
      variables: Variables,
      pageVariables: Variables = variables,
    ): ConnectionSnapshot | null {
      return (
        cacheCapabilitiesOf(this).pages?.capturePage(
          hostOf(this),
          artifact,
          variables,
          pageVariables,
        ) ?? null
      );
    },
    adoptPage(
      this: CoreCache,
      artifact: Artifact,
      variables: Variables,
      options: { readonly direction: 'forward' | 'backward'; readonly pageVariables?: Variables },
    ): boolean {
      return (
        cacheCapabilitiesOf(this).pages?.adoptPage(hostOf(this), artifact, variables, options) ??
        false
      );
    },
  });
}

/** Creates a capability-trimmed `Cache` containing only the hooks supplied in `config.capabilities`. */
export function createModularCache(config: CacheConfig = {}, clock?: () => number): CoreCache {
  return new CoreCache(config, clock);
}

function recordsOf(layer: CacheLayer): RecordId[] {
  const records = new Set<RecordId>(layer.deleted);
  for (const recordId of layer.fields.keys()) {
    records.add(recordId);
  }
  for (const recordId of layer.links.keys()) {
    records.add(recordId);
  }
  return [...records];
}

/** A lazy subscription read follows links and tracks the same fields as a direct cache read. */
export function subscriptionsFor(context: ReadContext): CacheSubscriptions {
  return new CacheSubscriptions({
    read: (spec, previous) =>
      readForSubscription(context, {
        selection: spec.selection,
        parent: spec.parentID,
        variables: spec.variables(),
        previous,
        ...(spec.scalars === undefined ? {} : { scalars: spec.scalars }),
      }),
    lookup: (recordId, field) => context.storage.getLink(recordId, field),
  });
}
