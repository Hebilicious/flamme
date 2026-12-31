/**
 * The `Cache` facade (§6): the only cache object the rest of the runtime touches.
 *
 * It owns the storage, the subscription registry, the list manager, the stale manager, the garbage
 * collector and the page table, and wires them together so every mutation funnels through one place:
 * mutate the storage, then mark the exact keys that changed dirty, then (on the next microtask, or
 * on `flush()`) rebuild their snapshots and notify.
 */
import type {
  Artifact,
  FieldSpec,
  FragmentKey,
  ListSpec,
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
  SnapshotLimitExceededError,
  SnapshotVersionMismatchError,
  type SnapshotLimitKey,
} from '../errors.js';
import {
  checkSnapshotScope,
  computeSnapshotScope,
  DEFAULT_SNAPSHOT_LIMITS,
  type HydrateOptions,
  type PageKey,
  type SerializedCache,
  type SerializedChanges,
  type SerializedList,
  type SerializedPage,
  type SerializedRecordFields,
  type SerializedRecordLinks,
  type SnapshotLimits,
} from '../serialize.js';
import type { SerializedStreamListPatch } from '../ssr-stream.js';
import { GarbageCollector } from './gc.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;
import type { ReadContext, WriteContext } from './internal.js';
import {
  asRecord,
  evaluateKey,
  fieldNameOf,
  isRecord,
  keyFieldsForType,
  recordIdFor,
  responseKeyFor,
} from './keys.js';
import { LIST_IDS_FIELD, listNameOf, listRecordId } from './list-keys.js';
import type { ConnectionInsert, ConnectionRemove, ConnectionSite, ListManager } from './lists.js';
import { fromSerializedPage, toSerializedPage } from './page-lite.js';
import type { OffsetHandlers } from './pages.js';
import { syncListManagerCtor, syncPagesModule } from '../sync-fallbacks.js';
import { collectFieldRefs, readForSubscription, readSelection } from './read.js';
import { detectPayloadOmissions, type DetectPayloadOmissionsOptions } from '../omissions.js';
import type { Client, GraphQLResponseError } from '../client.js';
import { StaleManager } from './stale.js';
import { InMemoryStorage, isLinkTarget } from './storage.js';
import { CacheSubscriptions } from './subscriptions.js';
import { writeSelection } from './write.js';

/** The version stamped into every snapshot; a different major is refused by `hydrate` (§6.10). */
const COMPILER_VERSION = '0.0.0';

/**
 * The `v` a snapshot must carry. `2` since an enum literal in a field key is written as a JSON string
 * (`name(format: "Slug")`): a version-1 snapshot spells those keys `name(format: Slug)`, and every
 * read would silently miss them, so it is refused instead (§6.10).
 */
const SNAPSHOT_VERSION = 2;

/** The default clock: only time-based staleness and `fetchedAt` read it. */
function systemClock(): number {
  return Date.now();
}

/** The mutable inner map for one record, created on demand (the rename of §7.14 needs it). */
function recordMap<V>(table: Map<string, Map<string, V>>, recordId: string): Map<string, V> {
  const existing = table.get(recordId);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, V>();
  table.set(recordId, created);
  return created;
}

/** Distinguishes absent fields, `null`, empty lists, and populated lists for SSR stream ownership. */
function serializeSsrListField(resolved: {
  readonly found: boolean;
  readonly value: unknown;
}): string {
  return resolved.found ? `present:${JSON.stringify(resolved.value)}` : 'absent';
}

/**
 * Explicit ownership state for one `(recordId, fieldKey)` list while receiving incremental SSR
 * `@stream` chunks on the browser:
 *
 * - `ssr-owned`: the base-layer list matches `serialized` (the initial SSR snapshot or the last
 *   accepted SSR chunk), so subsequent chunks may splice into it.
 * - `browser-owned`: a committed browser write diverged from the SSR-owned list; every remaining
 *   chunk for this occurrence is ignored until the occurrence settles or the SSR stream ends.
 */
type SsrStreamListOwnership =
  | { readonly state: 'ssr-owned'; readonly serialized: string }
  | { readonly state: 'browser-owned' };

type PagesModule = ReturnType<typeof syncPagesModule>;

let loadedListManagerCtor: typeof ListManager | null = null;
let loadedPagesMod: PagesModule | null = null;

/** Registers a pre-loaded `ListManager` constructor so sync `cache.list()` works in browser prod. */
export function registerListManagerCtor(ctor: typeof ListManager): void {
  loadedListManagerCtor = ctor;
}

/** Registers a pre-loaded `pages` module so sync pagination cache methods work in browser prod. */
export function registerPagesModule(mod: PagesModule): void {
  loadedPagesMod = mod;
}

const cacheListEnsure = new WeakMap<Cache, () => Promise<ListManager>>();
const cachePagesEnsure = new WeakMap<Cache, () => Promise<PagesModule>>();

/** Ensures `cache`'s `ListManager` is loaded and hydrated before a `@list` write or mutation runs. */
export async function ensureCacheLists(cache: Cache): Promise<ListManager> {
  const loader = cacheListEnsure.get(cache);
  return loader === undefined ? cache.lists : loader();
}

/** Ensures the pagination helpers module is loaded before capturing or reading pages. */
export async function ensureCachePages(cache?: Cache): Promise<PagesModule> {
  if (cache !== undefined) {
    const loader = cachePagesEnsure.get(cache);
    if (loader !== undefined) {
      return loader();
    }
  }
  if (loadedPagesMod === null) {
    loadedPagesMod = await import('./pages.js');
  }
  return loadedPagesMod;
}

function getPagesSync(): PagesModule | null {
  if (loadedPagesMod !== null) {
    return loadedPagesMod;
  }
  if (!BROWSER_PROD) {
    loadedPagesMod = syncPagesModule();
    return loadedPagesMod;
  }
  return null;
}

/**
 * The imperative page helpers the Vue layer builds its handle on. Deliberately **not reactive**:
 * `runtime` has no Vue dependency (§2.2 rule 3).
 */
export function cursorHandlers(
  artifact: Artifact,
  client: Client,
): {
  loadNextPage(variables: Variables): Promise<void>;
  loadPreviousPage(variables: Variables): Promise<void>;
  nextCursor(variables: Variables): string | null;
  previousCursor(variables: Variables): string | null;
} {
  return {
    loadNextPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        return sync.cursorHandlers(artifact, client).loadNextPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) =>
        mod.cursorHandlers(artifact, client).loadNextPage(variables),
      );
    },
    loadPreviousPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        return sync.cursorHandlers(artifact, client).loadPreviousPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) =>
        mod.cursorHandlers(artifact, client).loadPreviousPage(variables),
      );
    },
    nextCursor: (variables) => {
      const mod = getPagesSync();
      return mod === null ? null : mod.cursorHandlers(artifact, client).nextCursor(variables);
    },
    previousCursor: (variables) => {
      const mod = getPagesSync();
      return mod === null ? null : mod.cursorHandlers(artifact, client).previousCursor(variables);
    },
  };
}

/**
 * The imperative offset page helper the Vue layer builds its handle on.
 *
 * Houdini's `offsetHandlers` (`runtime/pagination.ts:416-545`) has no `loadPreviousPage` and no
 * `pageInfo`: an offset list has no cursors, so there is nothing to page backwards to. `getOffset`
 * is the current window length (all pages merged in Infinite mode, the current page in
 * `SinglePage`), falling back to the artifact's `pageSize`.
 */
export function offsetHandlers(artifact: Artifact, client: Client): OffsetHandlers {
  let delegate: OffsetHandlers | null = null;
  return {
    offset: (variables) => {
      const mod = getPagesSync();
      if (mod === null) {
        return 0;
      }
      const active = delegate ?? (delegate = mod.offsetHandlers(artifact, client));
      return active.offset(variables);
    },
    loadNextPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        const active = delegate ?? (delegate = sync.offsetHandlers(artifact, client));
        return active.loadNextPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) => {
        const active = delegate ?? (delegate = mod.offsetHandlers(artifact, client));
        return active.loadNextPage(variables);
      });
    },
  };
}

/** The normalized cache: storage, subscriptions, lists, staleness, GC and pages behind one facade. */
export class Cache {
  readonly config: CacheConfig;
  /** Compatibility scope stamped into serialized snapshots and checked by `hydrate`. */
  readonly scope: string;
  /** The layered record store; exposed so a caller can build a layer and read it back (§6.2). */
  readonly storage = new InMemoryStorage();
  #dataEpoch = 0;
  readonly #clearListeners = new Set<() => void>();
  #lists: ListManager | null = null;
  #pendingHydrateLists: Array<{
    readonly mode: 'replace' | 'preserve';
    readonly entries: Readonly<Record<string, SerializedList>>;
  }> = [];
  /** The refcounted subscription registry behind `subscribe` (§6.6). */
  readonly subscriptions: CacheSubscriptions;
  /** The stale manager behind `markRecordStale`/`refresh`/`getFieldTime` (§6.9). */
  readonly stale: StaleManager;
  /** The garbage collector behind the record budget (§6.11). */
  readonly gc: GarbageCollector;

  /** The named-list manager behind `list(name)` (§6.7), instantiated lazily on first `@list` use. */
  get lists(): ListManager {
    if (this.#lists !== null) {
      return this.#lists;
    }
    if (loadedListManagerCtor === null && !BROWSER_PROD) {
      loadedListManagerCtor = syncListManagerCtor();
    }
    if (loadedListManagerCtor === null) {
      throw new Error(
        'ListManager has not been loaded yet. Lists load automatically on the first @list query or mutation.',
      );
    }
    return this.#installListManager(loadedListManagerCtor);
  }

  /**
   * Optional sink for a listener that threw during a flush (§6.6): the flush always finishes and
   * every other listener still runs. Without a sink the failures are reported once through
   * `console.error`; install one to route them to an error reporter (C2).
   *
   * The registry owns the value; this is a forwarding accessor so `cache.onListenerError = …`
   * reaches it without the facade having to install a hook that would suppress the fallback.
   */
  get onListenerError(): ((error: unknown, key: FragmentKey) => void) | undefined {
    return this.subscriptions.onListenerError;
  }

  set onListenerError(hook: ((error: unknown, key: FragmentKey) => void) | undefined) {
    this.subscriptions.onListenerError = hook;
  }

  /** Fragment name → selection, so a spread's fields can be written (§6.4). */
  readonly #fragments = new Map<string, SubscriptionSelection>();
  #fragmentsVersion = 0;
  /** One entry per page key: the current page plus every page seen for it (§6.8, property 6). */
  readonly #pages = new Map<PageKey, PageEntry>();
  /**
   * Explicit SSR list ownership keyed by `${recordId}\0${fieldKey}` while a `@stream` list is
   * receiving incremental SSR chunks on the browser, so committed browser writes permanently revoke
   * SSR write authority until that occurrence settles.
   */
  readonly #ssrStreamLists = new Map<string, SsrStreamListOwnership>();
  /**
   * List names whose **registration** changed since the previous {@link Cache.serializeChanges}.
   *
   * Membership changes arrive through the storage (the `List:<name>` record), but a registration
   * alone changes the snapshot's `lists` section, so it is tracked here (§6.10).
   */
  readonly #dirtyLists = new Set<string>();
  /** Page keys whose serialized entry changed since the previous `serializeChanges()`. */
  readonly #dirtyPages = new Set<PageKey>();
  /** The records one page's snapshot points at, so a record's existence change can find it. */
  readonly #recordsByPage = new Map<PageKey, Set<RecordId>>();
  /** The reverse of {@link #recordsByPage}: a record → the pages whose snapshot points at it. */
  readonly #pagesByRecord = new Map<RecordId, Set<PageKey>>();
  readonly #mergeTypes: ReadonlySet<string>;

  constructor(config: CacheConfig, clock: () => number = systemClock) {
    this.config = config;
    this.#mergeTypes = new Set(config.mergeTypes);
    this.scope =
      config.scope ??
      computeSnapshotScope({
        ...(config.keys === undefined ? {} : { keys: config.keys }),
        ...(config.defaultKeys === undefined ? {} : { defaultKeys: config.defaultKeys }),
        ...(config.schemaHash === undefined ? {} : { schemaHash: config.schemaHash }),
        version: SNAPSHOT_VERSION,
      });
    this.stale = new StaleManager({
      clock,
      typeIndex: () => this.storage.typeIndex,
      onRefresh: (records) => {
        this.#markRecordsDirty(records);
      },
    });
    cacheListEnsure.set(this, async () => {
      if (this.#lists !== null) {
        return this.#lists;
      }
      if (loadedListManagerCtor === null) {
        loadedListManagerCtor = (await import('./lists.js')).ListManager;
      }
      return this.#installListManager(loadedListManagerCtor);
    });
    cachePagesEnsure.set(this, async () => {
      if (loadedPagesMod === null) {
        loadedPagesMod = await import('./pages.js');
      }
      return loadedPagesMod;
    });
    this.subscriptions = subscriptionsFor(this.#readContext());
    this.gc = new GarbageCollector({
      maxRecords: config.gc?.maxRecords ?? 10_000,
      records: () => this.storage.knownRecords(),
      pins: () => this.#pins(),
      onEvict: (records) => {
        this.#evict(records);
        config.gc?.onEvict?.(records);
      },
    });
  }

  /** Monotonic; bumped once per notification flush (§6.6). */
  get epoch(): number {
    return this.subscriptions.flushes;
  }

  /** Reads a selection, masked by default, with structural sharing when `previous` is supplied. */
  read<TData>(options: ReadOptions): ReadResult<TData> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- generated $result types are asserted, never checked, at the read boundary
    return readSelection(this.#readContext(), options) as ReadResult<TData>;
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
      this.#fragments,
      options,
    );
  }

  /**
   * Resolves every `(recordId, fieldKey)` pair referenced by reading a selection against the
   * current cache, including fields selected through spread fragments. Used by persistence layers
   * to track per-field lifetimes and eviction ownership.
   */
  fieldRefs(options: {
    readonly selection: SubscriptionSelection;
    readonly parent?: RecordId;
    readonly variables?: Variables;
  }): readonly (readonly [RecordId, string])[] {
    return collectFieldRefs(this.#readContext(), {
      selection: options.selection,
      parent: options.parent ?? '_ROOT_',
      variables: options.variables ?? {},
    });
  }

  /** Writes a payload into a layer, then marks the exact keys whose fields changed dirty. */
  write(options: WriteOptions): WriteResult {
    const outcome = writeSelection(this.#writeContext(), options);
    if (options.layer === undefined || options.layer === this.storage.baseLayer()) {
      this.#syncSsrStreamOwnership();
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
  list(name: string): ListHandle {
    return this.lists.list(name);
  }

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
    if (layer === this.storage.baseLayer()) {
      this.#syncSsrStreamOwnership();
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
    if (layer === this.storage.baseLayer()) {
      this.#syncSsrStreamOwnership();
    }
    this.#markDirty(this.subscriptions.keysForChanges(changes));
    return true;
  }

  /** The write time of a field, or `null` when the field was never written or hydrated. */
  getFieldTime(recordId: RecordId, field: string): number | null {
    return this.stale.getFieldTime(recordId, field);
  }

  /**
   * Deletes a record: every key touching it becomes dirty, because fields disappeared (rule 3).
   *
   * With no explicit layer this is a confirmed deletion and lands in the base layer, matching the
   * writer's rule: only a mutation's optimistic operations belong to `topLayer()`.
   */
  delete(recordId: RecordId, options: { layer?: CacheLayer } = {}): void {
    const layer = options.layer ?? this.storage.baseLayer();
    this.storage.deleteRecord(recordId, layer);
    this.#lists?.remove(recordId, layer);
    if (layer === this.storage.baseLayer()) {
      this.#syncSsrStreamOwnership();
    }
    this.stale.markRecordStale(recordId);
    this.#markRecordsDirty([recordId]);
  }

  /** Pushes an optimistic layer; reads resolve from the top of the stack down (§6.2). */
  createLayer(optimistic: boolean): CacheLayer {
    return this.storage.createLayer(optimistic);
  }

  /**
   * Merges a layer down (`resolve: true`) or drops it (`resolve: false`, the default). A rollback
   * marks the layer's records stale so a later `CacheOrNetwork` read refetches, and refuses an
   * out-of-order rollback so mutation B cannot resurrect mutation A's optimistic values.
   */
  clearLayer(layer: CacheLayer, options: { resolve?: boolean } = {}): void {
    if (this.storage.isDetached(layer)) {
      return;
    }
    if (options.resolve === true) {
      this.storage.resolveLayer(layer);
      this.#syncSsrStreamOwnership();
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

  /**
   * Renames one record to another inside an open layer, rewriting every reference (§7.14).
   *
   * `@optimisticKey` writes an optimistic record under a generated id because the server has not
   * assigned one yet. When the confirmation arrives with the real id, this is the move: the
   * temporary record's fields (and its own links) go to the real id, every link array or link value
   * in the layer that pointed at the temporary id is rewritten, and the temporary record is removed.
   * Confirmed values already written under the real id are never overwritten.
   *
   * Returns `false` when the layer holds no temporary record to move. The references are rewritten
   * anyway, which is the point of reporting it: the caller gets a warning and the cache keeps no
   * dangling generated id behind.
   */
  remapOptimistic(from: RecordId, to: RecordId, layer: CacheLayer): boolean {
    if (from === to || this.storage.isDetached(layer)) {
      return false;
    }
    const fields = layer.fields.get(from);
    const links = layer.links.get(from);
    const found = !layer.deleted.has(from) && (fields !== undefined || links !== undefined);

    if (fields !== undefined) {
      const target = recordMap(layer.fields, to);
      for (const [field, value] of fields) {
        if (!target.has(field)) {
          target.set(field, value);
        }
      }
      layer.fields.delete(from);
    }
    if (links !== undefined) {
      const target = recordMap(layer.links, to);
      for (const [field, value] of links) {
        if (!target.has(field)) {
          target.set(field, value);
        }
      }
      layer.links.delete(from);
    }

    for (const linkMap of layer.links.values()) {
      for (const [field, value] of linkMap) {
        if (value === from) {
          linkMap.set(field, to);
          continue;
        }
        if (Array.isArray(value) && value.includes(from)) {
          linkMap.set(
            field,
            value.map((id) => (id === from ? to : id)),
          );
        }
      }
    }
    for (const fieldMap of layer.fields.values()) {
      for (const [field, value] of fieldMap) {
        if (value === from) {
          fieldMap.set(field, to);
        }
      }
    }
    layer.deleted.delete(from);
    if (layer === this.storage.baseLayer()) {
      this.storage.markDirty([...layer.fields.keys(), ...layer.links.keys(), from, to]);
    }
    this.#markRecordsDirty([from, to]);
    return found;
  }

  /**
   * The one wire format: the base layer's two tables plus lists, pages and `fetchedAt` (§6.10).
   *
   * Every part is **base-layer only** (rule 6): the record/link tables come from `storage.serialize`,
   * list membership resolves at the base layer, and a page whose records exist only in an open
   * optimistic layer is left out, so an unresolved layer can never put a dangling id on the wire.
   */
  serialize(): SerializedCache {
    return serializeRecords(this.storage, this.#metadata());
  }

  #metadata(): SnapshotMetadata {
    const base = this.storage.baseLayer();
    return {
      scope: this.scope,
      lists: this.#serializeLists(base),
      pages: this.#serializePages(base),
      fetchedAt: this.stale.fetchedAt(base.id),
    };
  }

  /** Encodes a base snapshot for SSR, sharing field names across uniform scalar rows. */
  serializeJSON(): string {
    return encodeRecords(this.storage, this.#metadata());
  }

  /** Restores a serializeJSON payload or an ordinary JSON snapshot after full validation. */
  hydrateJSON(text: string, options: HydrateOptions = {}): void {
    this.#applyValidated(
      decodeRecords(text, this.scope, this.config.scope !== undefined, options.limits),
      options.merge ?? 'preserve',
    );
  }

  /**
   * The changes since the previous drain, in {@link Cache.serialize}'s shape (§6.10).
   *
   * A consumer that keeps the previous snapshot can replace only these entries instead of walking
   * the whole cache, which is what keeps a durable write proportional to what changed. The change
   * sets are **drained**: one change is reported once, and a `full` result carries the whole
   * snapshot so a consumer can never miss one. {@link Cache.hasSerializedChanges} answers the same
   * question without draining.
   */
  serializeChanges(): SerializedChanges {
    const drained = this.storage.drainBaseChanges();
    if (drained.full) {
      const snapshot = this.serialize();
      this.#dirtyLists.clear();
      this.#dirtyPages.clear();
      return { full: true, snapshot };
    }
    const base = this.storage.baseLayer();

    const lists = new Map<string, SerializedList | null>();
    for (const recordId of drained.records.keys()) {
      const name = listNameOf(recordId);
      if (name !== null) {
        lists.set(name, this.#serializeList(name, base));
      }
    }
    for (const name of this.#dirtyLists) {
      lists.set(name, this.#serializeList(name, base));
    }
    this.#dirtyLists.clear();

    const dirtyPages = new Set(this.#dirtyPages);
    this.#dirtyPages.clear();
    for (const recordId of drained.existence) {
      for (const key of this.#pagesByRecord.get(recordId) ?? []) {
        dirtyPages.add(key);
      }
    }
    const pages = new Map<PageKey, SerializedPage | null>();
    for (const key of dirtyPages) {
      pages.set(key, this.#serializePage(key, base));
    }

    return {
      full: false,
      v: SNAPSHOT_VERSION,
      compiler: COMPILER_VERSION,
      scope: this.scope,
      records: drained.records,
      links: drained.links,
      lists,
      pages,
      fetchedAt: this.stale.fetchedAt(base.id),
    };
  }

  /** `true` when {@link Cache.serializeChanges} would report anything. */
  hasSerializedChanges(): boolean {
    return this.storage.hasChanges || this.#dirtyLists.size > 0 || this.#dirtyPages.size > 0;
  }

  /** The `lists` section: one entry per registered list, in registration order. */
  #serializeLists(base: CacheLayer): Record<string, SerializedList> {
    if (this.#lists === null) {
      return {};
    }
    const lists: Record<string, SerializedList> = {};
    for (const name of this.#lists.names) {
      const entry = this.#serializeList(name, base);
      if (entry !== null) {
        lists[name] = entry;
      }
    }
    return lists;
  }

  /** One list's serialized entry, or `null` when nothing registers the name. */
  #serializeList(name: string, base: CacheLayer): SerializedList | null {
    if (this.#lists === null) {
      return null;
    }
    const spec = this.#lists.spec(name);
    if (spec === null) {
      return null;
    }
    const parents = this.#lists.parents(name);
    return {
      type: spec.type,
      connection: spec.connection,
      ids: [...this.#lists.ids(name, base)],
      ...(parents === undefined ? {} : { parents }),
    };
  }

  /** The `pages` section, keys sorted. */
  #serializePages(base: CacheLayer): Record<PageKey, SerializedPage> {
    const pages: Record<PageKey, SerializedPage> = {};
    for (const key of [...this.#pages.keys()].toSorted()) {
      const entry = this.#serializePage(key, base);
      if (entry !== null) {
        pages[key] = entry;
      }
    }
    return pages;
  }

  /**
   * One page's serialized entry, or `null` when it is not in the snapshot: no current page, or a
   * current page that points at a record outside the base layer (rule 6, C1).
   */
  #serializePage(key: PageKey, base: CacheLayer): SerializedPage | null {
    const entry = this.#pages.get(key);
    if (entry === undefined || entry.current === null) {
      return null;
    }
    if (!this.#pageIsBaseOnly(entry.current, base)) {
      return null;
    }
    return toSerializedPage(entry.current, entry.mode);
  }

  /**
   * Restores a snapshot: records, then links, then lists, then pages, then the timestamp (§6.10
   * rule 4). The payload is validated completely (version, compiler major, scope, and size limits)
   * before anything is written, leaving the cache untouched on any failure.
   *
   * `merge` defaults to `'preserve'` (keeps existing base entries and adds what is missing);
   * `'replace'` resets the base layer. Optimistic layers are never touched in either mode.
   */
  hydrate(snapshot: SerializedCache, options: HydrateOptions = {}): void {
    const limits = resolveLimits(options.limits);
    const validated = validateSnapshot(
      snapshot,
      this.scope,
      this.config.scope !== undefined,
      limits,
      { bytes: 0, maxBytes: limits.maxBytes },
    );
    this.#applyValidated(validated, options.merge ?? 'preserve');
  }

  #applyValidated(validated: ValidatedSnapshot, merge: 'preserve' | 'replace'): void {
    if (merge === 'replace') {
      this.#restoreReplace(validated);
      return;
    }
    this.#restorePreserve(validated, 'field');
  }

  #restoreReplace(validated: ValidatedSnapshot): void {
    this.storage.hydrate(validated.storage);
    this.#lists?.resetBase();
    this.#pendingHydrateLists = [];

    const listEntries = Object.entries(validated.lists);
    if (listEntries.length > 0) {
      if (this.#lists === null && loadedListManagerCtor === null && BROWSER_PROD) {
        const base = this.storage.baseLayer();
        for (const [name, entry] of listEntries) {
          this.storage.setLink(listRecordId(name), LIST_IDS_FIELD, [...entry.ids], base);
        }
        this.#pendingHydrateLists.push({ mode: 'replace', entries: validated.lists });
        void ensureCacheLists(this).catch(() => undefined);
      } else {
        this.#applyHydratedLists(this.lists, 'replace', validated.lists);
      }
    }

    this.#pages.clear();
    this.#clearPageTracking();
    for (const [key, page] of Object.entries(validated.pages)) {
      const hydrated = fromSerializedPage(page);
      const entry = createPageEntry(hydrated, page.mode);
      entry.known.set(pageSignature(null, null), {
        snapshot: hydrated,
        after: null,
        before: null,
      });
      this.#pages.set(key, entry);
      this.#trackPage(key);
    }

    this.stale.setSnapshotTime(validated.fetchedAt);
  }

  /**
   * Fills the cache from a snapshot **without replacing** records it already holds (§6.10 rule 4).
   * Entity records preserve whole records; the singleton `_ROOT_` record preserves existing query
   * fields and links while filling missing root entries so persisted pages stay reachable offline.
   */
  hydrateMissing(snapshot: SerializedCache, options: Omit<HydrateOptions, 'merge'> = {}): void {
    const limits = resolveLimits(options.limits);
    const validated = validateSnapshot(
      snapshot,
      this.scope,
      this.config.scope !== undefined,
      limits,
      { bytes: 0, maxBytes: limits.maxBytes },
    );
    const touched = new Set<RecordId>();
    this.#restorePreserve(validated, 'record', touched, true);
    if (touched.size > 0) {
      this.#markRecordsDirty(touched);
    }
  }

  #restorePreserve(
    validated: ValidatedSnapshot,
    granularity: 'field' | 'record',
    touched?: Set<RecordId>,
    updateSnapshotTime = touched === undefined,
  ): void {
    const base = this.storage.baseLayer();
    const hadRecords = this.storage.knownRecords().size > 0;

    const records: Record<RecordId, Record<string, unknown>> = {};
    const links: Record<RecordId, Record<string, string | readonly (string | null)[] | null>> = {};
    const mergeMissing = <V>(
      target: Record<RecordId, Record<string, V>>,
      source: Readonly<Record<RecordId, Record<string, V>>>,
    ): void => {
      for (const [recordId, fields] of Object.entries(source)) {
        if (!this.storage.hasRecord(recordId, base)) {
          target[recordId] = fields;
          touched?.add(recordId);
          continue;
        }
        if (granularity === 'record' && recordId !== '_ROOT_') {
          continue;
        }
        const missing: Record<string, V> = {};
        let hasMissing = false;
        for (const [field, value] of Object.entries(fields)) {
          if (!this.storage.has(recordId, field, base)) {
            missing[field] = value;
            hasMissing = true;
          }
        }
        if (hasMissing) {
          target[recordId] = missing;
          touched?.add(recordId);
        }
      }
    };
    mergeMissing(records, validated.storage.records);
    mergeMissing(links, validated.storage.links);
    this.storage.fillMissing({ records, links });

    const preserveListEntries = Object.entries(validated.lists);
    if (preserveListEntries.length > 0) {
      if (this.#lists === null && loadedListManagerCtor === null && BROWSER_PROD) {
        for (const [name, entry] of preserveListEntries) {
          const id = listRecordId(name);
          if (!this.storage.has(id, LIST_IDS_FIELD, base)) {
            this.storage.setLink(id, LIST_IDS_FIELD, [...entry.ids], base);
            touched?.add(id);
          }
        }
        this.#pendingHydrateLists.push({ mode: 'preserve', entries: validated.lists });
        void ensureCacheLists(this).catch(() => undefined);
      } else {
        this.#applyHydratedLists(this.lists, 'preserve', validated.lists, touched);
      }
    }

    for (const [key, page] of Object.entries(validated.pages)) {
      if (this.#pages.has(key)) {
        continue;
      }
      const hydrated = fromSerializedPage(page);
      const entry = createPageEntry(hydrated, page.mode);
      entry.known.set(pageSignature(null, null), {
        snapshot: hydrated,
        after: null,
        before: null,
      });
      this.#pages.set(key, entry);
      this.#trackPage(key);
    }

    if (!hadRecords && updateSnapshotTime) {
      this.stale.setSnapshotTime(validated.fetchedAt);
    }
  }

  /**
   * Transitions any SSR-owned `@stream` list whose base-layer value diverged to `'browser-owned'`
   * as soon as a committed write, deletion, or resolved layer mutates it.
   */
  #syncSsrStreamOwnership(): void {
    if (this.#ssrStreamLists.size === 0) {
      return;
    }
    const base = this.storage.baseLayer();
    for (const [key, ownership] of this.#ssrStreamLists) {
      if (ownership.state !== 'ssr-owned') {
        continue;
      }
      const sep = key.indexOf('\0');
      const recordId = key.slice(0, sep);
      const fieldKey = key.slice(sep + 1);
      const resolved = this.storage.resolve(recordId, fieldKey, base);
      if (serializeSsrListField(resolved) !== ownership.serialized) {
        this.#ssrStreamLists.set(key, { state: 'browser-owned' });
      }
    }
  }

  /**
   * Records the initial SSR base-layer list state for `(recordId, fieldKey)` so incoming `@stream`
   * list chunks can detect committed browser mutations and avoid clobbering them. Pass
   * `{ browserOwned: true }` when a browser write already occupied the field before SSR delivered it.
   */
  trackSsrStreamList(
    recordId: RecordId,
    fieldKey: string,
    options?: { readonly browserOwned?: boolean },
  ): void {
    const key = `${recordId}\0${fieldKey}`;
    if (this.#ssrStreamLists.has(key)) {
      return;
    }
    if (options?.browserOwned === true) {
      this.#ssrStreamLists.set(key, { state: 'browser-owned' });
      return;
    }
    const base = this.storage.baseLayer();
    const resolved = this.storage.resolve(recordId, fieldKey, base);
    this.#ssrStreamLists.set(key, {
      state: 'ssr-owned',
      serialized: serializeSsrListField(resolved),
    });
  }

  /** Releases SSR stream ownership for one settled `(recordId, fieldKey)` list. */
  releaseSsrStreamList(recordId: RecordId, fieldKey: string): void {
    this.#ssrStreamLists.delete(`${recordId}\0${fieldKey}`);
  }

  /** Releases SSR stream ownership for every tracked list once the SSR stream ends. */
  clearSsrStreamLists(): void {
    this.#ssrStreamLists.clear();
  }

  /**
   * Merges a validated streaming SSR delta (`records`, `links`, `lists`, `pages`, `streamItems`)
   * into the base layer with preserve-existing-field semantics (never overwriting committed browser
   * writes or touching optimistic layers), then marks touched records dirty for the caller to flush.
   */
  applyStreamDelta(
    delta: {
      readonly records?: Readonly<Record<RecordId, SerializedRecordFields>>;
      readonly links?: Readonly<Record<RecordId, SerializedRecordLinks>>;
      readonly lists?: Readonly<Record<string, SerializedList>>;
      readonly pages?: Readonly<Record<PageKey, SerializedPage>>;
      readonly streamItems?: readonly SerializedStreamListPatch[];
      readonly fetchedAt?: number;
    },
    options: Omit<HydrateOptions, 'merge'> = {},
  ): void {
    const limits = resolveLimits(options.limits);
    const budget: PayloadBudget = { bytes: 0, maxBytes: limits.maxBytes };
    const fetchedAt =
      typeof delta.fetchedAt === 'number' && Number.isFinite(delta.fetchedAt)
        ? delta.fetchedAt
        : undefined;
    const validated: ValidatedSnapshot = {
      storage: {
        records: delta.records === undefined ? {} : validateRecords(delta.records, limits, budget),
        links: delta.links === undefined ? {} : validateLinks(delta.links, limits, budget),
      },
      lists: delta.lists === undefined ? {} : validateLists(delta.lists, limits, budget),
      pages: delta.pages === undefined ? {} : validatePages(delta.pages, limits, budget),
      fetchedAt: fetchedAt ?? 0,
    };
    const validatedStreamItems =
      delta.streamItems === undefined
        ? []
        : validateStreamListPatches(delta.streamItems, limits, budget);
    const touched = new Set<RecordId>();
    this.#restorePreserve(validated, 'field', touched, false);
    const base = this.storage.baseLayer();
    for (const listPatch of validatedStreamItems) {
      const ownershipKey = `${listPatch.recordId}\0${listPatch.fieldKey}`;
      const ownership = this.#ssrStreamLists.get(ownershipKey);
      if (ownership?.state === 'browser-owned') {
        if (listPatch.done) {
          this.#ssrStreamLists.delete(ownershipKey);
        }
        continue;
      }
      const resolved = this.storage.resolve(listPatch.recordId, listPatch.fieldKey, base);
      if (ownership !== undefined && serializeSsrListField(resolved) !== ownership.serialized) {
        if (listPatch.done) {
          this.#ssrStreamLists.delete(ownershipKey);
        } else {
          this.#ssrStreamLists.set(ownershipKey, { state: 'browser-owned' });
        }
        continue;
      }
      if (
        ownership === undefined &&
        resolved.found &&
        (!Array.isArray(resolved.value) || resolved.value.length > listPatch.index)
      ) {
        if (!listPatch.done) {
          this.#ssrStreamLists.set(ownershipKey, { state: 'browser-owned' });
        }
        continue;
      }
      const current = resolved.found && Array.isArray(resolved.value) ? resolved.value : undefined;
      const next = spliceStreamItems(current ?? [], listPatch.items, listPatch.index);
      let written: readonly unknown[];
      if (listPatch.storage === 'links') {
        const nextLinks = next.filter(
          (entry): entry is string | null => entry === null || typeof entry === 'string',
        );
        this.storage.setLink(listPatch.recordId, listPatch.fieldKey, nextLinks, base);
        written = nextLinks;
      } else {
        this.storage.set(listPatch.recordId, listPatch.fieldKey, next, base);
        written = next;
      }
      if (listPatch.done) {
        this.#ssrStreamLists.delete(ownershipKey);
      } else {
        this.#ssrStreamLists.set(ownershipKey, {
          state: 'ssr-owned',
          serialized: serializeSsrListField({ found: true, value: written }),
        });
      }
      touched.add(listPatch.recordId);
    }
    if (fetchedAt !== undefined) {
      this.stale.setSnapshotTime(fetchedAt);
    }
    if (touched.size > 0) {
      this.#markRecordsDirty(touched);
    }
  }

  /** Delivers pending notifications now instead of on the next microtask (§6.6). */
  flush(): void {
    this.subscriptions.flush();
  }

  /** Registers a fragment selection so a spread's fields are written by `write` (§6.4). */
  registerFragment(name: string, selection: SubscriptionSelection): void {
    if (this.#fragments.get(name) !== selection) {
      this.#fragments.set(name, selection);
      this.#fragmentsVersion += 1;
    }
  }

  /** Returns a registered fragment's selection, or `undefined` if not yet registered. */
  fragmentSelection(name: string): SubscriptionSelection | undefined {
    return this.#fragments.get(name);
  }

  /** `<artifact name>.<path>|<root key raw>` for an artifact's paginated field, or `null` (§6.10). */
  pageKey(artifact: Artifact, variables: Variables): PageKey | null {
    if (artifact.refetch === undefined) {
      return null;
    }
    return getPagesSync()?.pageKeyFor(artifact, variables) ?? null;
  }

  /** The current page snapshot for a page key, or `null`. */
  page(key: PageKey): ConnectionSnapshot | null {
    return this.#pages.get(key)?.current ?? null;
  }

  /** The pagination mode recorded for a page key, or `null`. */
  pageMode(key: PageKey): 'SinglePage' | 'Infinite' | null {
    return this.#pages.get(key)?.mode ?? null;
  }

  /** Every page seen for a page key, in visit order (the SinglePage navigation cache). */
  knownPages(key: PageKey): readonly ConnectionSnapshot[] {
    const entry = this.#pages.get(key);
    return entry === undefined ? [] : [...entry.known.values()].map((page) => page.snapshot);
  }

  /** Records a page snapshot explicitly (the client's write path calls `capturePage` instead). */
  setPage(
    key: PageKey,
    page: ConnectionSnapshot,
    mode: 'SinglePage' | 'Infinite',
    pageVariables?: Variables,
  ): void {
    const entry = this.#pageEntry(key, mode);
    const cursors = cursorsOf(pageVariables ?? {});
    entry.current = page;
    entry.after = cursors.after;
    entry.before = cursors.before;
    entry.known.set(pageSignature(cursors.after, cursors.before), {
      snapshot: page,
      after: cursors.after,
      before: cursors.before,
    });
    this.#trackPage(key);
  }

  /** The current connection snapshot of an artifact's paginated field, read unmasked (§6.8). */
  connection(artifact: Artifact, variables: Variables): ConnectionSnapshot | null {
    if (artifact.refetch === undefined) {
      return null;
    }
    return getPagesSync()?.buildConnection(this, artifact, variables) ?? null;
  }

  /** Rebuilds and stores the current page snapshot for an artifact's paginated field (§6.10). */
  capturePage(
    artifact: Artifact,
    variables: Variables,
    pageVariables: Variables = variables,
  ): ConnectionSnapshot | null {
    if (artifact.refetch === undefined) {
      return null;
    }
    const pages = getPagesSync();
    if (pages === null) {
      return null;
    }
    const connection = pages.buildConnection(this, artifact, variables);
    const key = pages.pageKeyFor(artifact, variables);
    if (connection === null || key === null) {
      return null;
    }
    this.setPage(key, connection, artifact.refetch.mode, pageVariables);
    return connection;
  }

  /**
   * Makes the page addressed by `pageVariables` the current page when it is already cached, and
   * rebuilds the page snapshot. Returns `false` when nothing is cached there, so the caller fetches.
   *
   * In `SinglePage` mode each page is its own record, so adopting one *repoints* the parent's
   * connection link at it: that is what makes a page replace rather than append (§6.8).
   */
  adoptPage(
    artifact: Artifact,
    variables: Variables,
    options: { readonly direction: 'forward' | 'backward'; readonly pageVariables?: Variables },
  ): boolean {
    const refetch = artifact.refetch;
    if (refetch === undefined) {
      return false;
    }
    const pages = getPagesSync();
    if (pages === null) {
      return false;
    }
    const located = pages.locateConnection(this, artifact, variables);
    const key = pages.pageKeyFor(artifact, variables);
    if (located === null || key === null) {
      return false;
    }

    const entry = this.#pageEntry(key, refetch.mode);
    const live = pages.buildConnection(this, artifact, variables);
    if (live !== null && entry.current === null) {
      entry.current = live;
      entry.known.set(pageSignature(entry.after, entry.before), {
        snapshot: live,
        after: entry.after,
        before: entry.before,
      });
      this.#trackPage(key);
    }
    if (refetch.mode === 'Infinite') {
      const connection = pages.buildConnection(this, artifact, variables);
      if (connection === null) {
        return false;
      }
      this.setPage(key, connection, refetch.mode, options.pageVariables ?? variables);
      this.#markRecordsDirty([located.parentId]);
      return true;
    }

    const target =
      this.#pageByVariables(pages, located, entry, options.pageVariables) ??
      (live === null ? null : neighbourPage(entry, options.direction, live));
    if (target === null) {
      return false;
    }
    if (
      entry.current !== null &&
      pageSignature(target.after, target.before) === pageSignature(entry.after, entry.before)
    ) {
      return false;
    }

    const pageId = target.snapshot.ids[0];
    if (pageId === undefined || !this.storage.hasRecord(pageId)) {
      return false;
    }
    this.storage.setLink(located.parentId, located.fieldKey, pageId, this.storage.baseLayer());

    const connection = pages.buildConnection(this, artifact, variables);
    if (connection === null) {
      return false;
    }
    const installed = this.#pageEntry(key, refetch.mode);
    installed.current = connection;
    installed.after = target.after;
    installed.before = target.before;
    installed.known.set(pageSignature(target.after, target.before), target);
    this.#trackPage(key);
    this.#markRecordsDirty([located.parentId, pageId]);
    return true;
  }

  /** The cached page whose record the given page variables address, or `null`. */
  #pageByVariables(
    pages: PagesModule,
    located: { readonly parentId: RecordId; readonly field: FieldSpec; readonly fieldKey: string },
    entry: PageEntry,
    pageVariables: Variables | undefined,
  ): KnownPage | null {
    if (pageVariables === undefined) {
      return null;
    }
    const after = typeof pageVariables['after'] === 'string' ? pageVariables['after'] : null;
    const before = typeof pageVariables['before'] === 'string' ? pageVariables['before'] : null;
    const remembered = entry.known.get(pageSignature(after, before));
    if (remembered !== undefined) {
      return remembered;
    }

    const pageFieldKey = pages.rewriteCursorArgs(located.fieldKey, pageVariables);
    const target = this.storage.resolve(located.parentId, pageFieldKey);
    if (!target.found || !target.link || typeof target.value !== 'string') {
      return null;
    }
    const snapshot = pages.readConnection(
      this,
      located.parentId,
      pageKeyName(located.field),
      { ...located.field, keyRaw: pageFieldKey },
      pageFieldKey,
      pageVariables,
    );
    return snapshot === null || !snapshot.complete ? null : { snapshot, after, before };
  }
  #pageEntry(key: PageKey, mode: 'SinglePage' | 'Infinite'): PageEntry {
    let entry = this.#pages.get(key);
    if (entry === undefined) {
      entry = createPageEntry(null, mode);
      this.#pages.set(key, entry);
    }
    return entry;
  }

  /** `true` when every record a page points at exists in the base layer (rule 6, C1). */
  #pageIsBaseOnly(page: ConnectionSnapshot, base: CacheLayer): boolean {
    for (const id of page.ids) {
      if (!this.storage.hasRecord(id, base)) {
        return false;
      }
    }
    for (const edge of page.edges) {
      if (!this.storage.hasRecord(edge.id, base)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Notes that a page's serialized entry may have changed, and re-indexes the records it points at.
   *
   * The reverse index is what makes the page check incremental: a page belongs in the snapshot only
   * while every record it points at exists in the base layer (§6.10 rule 6), and a record that
   * appears or vanishes has to re-open exactly the pages that reference it.
   */
  #trackPage(key: PageKey): void {
    this.#dirtyPages.add(key);
    const previous = this.#recordsByPage.get(key);
    if (previous !== undefined) {
      this.#recordsByPage.delete(key);
      for (const recordId of previous) {
        const keys = this.#pagesByRecord.get(recordId);
        keys?.delete(key);
        if (keys !== undefined && keys.size === 0) {
          this.#pagesByRecord.delete(recordId);
        }
      }
    }
    const current = this.#pages.get(key)?.current ?? null;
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
    this.#recordsByPage.set(key, records);
    for (const recordId of records) {
      let keys = this.#pagesByRecord.get(recordId);
      if (keys === undefined) {
        keys = new Set();
        this.#pagesByRecord.set(recordId, keys);
      }
      keys.add(key);
    }
  }

  /** Forgets every page mark and the indexes behind them. */
  #clearPageTracking(): void {
    this.#dirtyPages.clear();
    this.#recordsByPage.clear();
    this.#pagesByRecord.clear();
  }

  /** Drops every record, listener, list, page and fragment registration. */
  reset(): void {
    this.storage.reset();
    this.#lists?.clear();
    this.#pendingHydrateLists = [];
    this.subscriptions.clear();
    this.stale.clear();
    this.gc.clear();
    this.#pages.clear();
    this.#ssrStreamLists.clear();
    this.#fragments.clear();
    this.#dirtyLists.clear();
    this.#clearPageTracking();
  }

  /**
   * Forgets every record, list, page and freshness mark, but keeps the listeners: each one is told
   * to re-read the emptied cache. The {@link Cache.onDataCleared} listeners run last: a client
   * aborts its requests in flight and re-sends every query store that has a subscriber, a route
   * loader re-runs its query, and an open subscription restarts, so what is on screen reloads for
   * the next user instead of keeping its placeholders.
   *
   * This is the account switch: the previous user's data must not paint for the next user, while
   * the components that are mounted stay subscribed. {@link Cache.reset} drops the listeners too,
   * which suits a teardown but would leave a mounted component deaf.
   */
  clearData(): void {
    this.#dataEpoch += 1;
    this.storage.reset();
    this.#lists?.clear();
    this.#pendingHydrateLists = [];
    this.stale.clear();
    this.gc.clear();
    this.#pages.clear();
    this.#ssrStreamLists.clear();
    this.#dirtyLists.clear();
    this.#clearPageTracking();
    this.subscriptions.markAllDirty();
    this.flush();
    for (const listener of Array.from(this.#clearListeners)) {
      listener();
    }
  }

  /**
   * The data epoch: how many times {@link Cache.clearData} has run.
   *
   * A request captures it when it starts, and every write path drops a payload whose request started
   * in an earlier epoch: an answer meant for the previous user never reaches the next user's cache.
   */
  get dataEpoch(): number {
    return this.#dataEpoch;
  }

  /**
   * Runs `listener` after every {@link Cache.clearData}: the client aborts its requests in flight and
   * an open subscription restarts under the new epoch. The returned function unregisters it.
   */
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

  /**
   * Writes the edge a connection insert implies (§6.7).
   *
   * The node's own record was written by the mutation payload; the edge is the fresh, anonymous
   * object Houdini's `addToList` writes, `{ __typename: "<T>Edge", node }` with **no cursor**
   * (`cache/lists.ts:310-362`). The read path suppresses the missing-cursor partial flag, so the
   * edge is readable as data before any refetch.
   *
   * A connection whose edge type has key fields stores `edges` as a link array, so the synthesized
   * edge has to be addressable: it takes the node it points at as its own key (`id`), which is the
   * only identity a locally invented edge has. Without it the write would append an inline object to
   * a link array and the whole array would stop hydrating (`review-f1`).
   */
  #synthesizeEdge(info: ConnectionInsert): void {
    const located = connectionEdges(info.site);
    if (located === null) {
      return;
    }
    const existing = this.read<Readonly<Record<string, unknown>>>({
      selection: { fields: { [located.edgesName]: located.edgesSpec } },
      parent: info.site.connectionId,
      variables: info.site.variables,
      mask: false,
      layer: info.layer,
    });
    const currentEdges = isRecord(existing.data) ? existing.data[located.edgesName] : undefined;
    if (
      Array.isArray(currentEdges) &&
      currentEdges.some((entry) => {
        const node = asRecord(asRecord(entry)?.[located.nodeName]);
        if (node === null) {
          return false;
        }
        const type =
          typeof node['__typename'] === 'string' ? node['__typename'] : located.nodeSpec.type;
        return recordIdFor(this.config, type, node) === info.nodeId;
      })
    ) {
      return;
    }
    const node = this.read<Readonly<Record<string, unknown>>>({
      selection: located.nodeSpec.selection ?? {},
      parent: info.nodeId,
      variables: info.site.variables,
      mask: false,
      layer: info.layer,
    });
    if (!isRecord(node.data)) {
      return;
    }
    const nodeType =
      typeof node.data['__typename'] === 'string' ? node.data['__typename'] : located.nodeSpec.type;
    const edgeType = located.edgesSpec.type === '' ? `${nodeType}Edge` : located.edgesSpec.type;
    const edge: Record<string, unknown> = {
      __typename: edgeType,
      [located.nodeName]: node.data,
    };
    const keyFields = keyFieldsForType(this.config, edgeType);
    if (this.#edgesAreLinks(info.site, located) || this.config.keys?.[edgeType] !== undefined) {
      if (keyFields.includes('id')) {
        edge['id'] = info.nodeId;
      }
    }
    this.write({
      selection: {
        fields: {
          [located.edgesName]: { ...located.edgesSpec, updates: ['append', 'prepend'] },
        },
      },
      parent: info.site.connectionId,
      data: { [located.edgesName]: [edge] },
      variables: info.site.variables,
      layer: info.layer,
      applyUpdates: [info.position === 'first' ? 'prepend' : 'append'],
    });
  }

  /** `true` when the connection's stored `edges` is already a link array (§4.5.1, `review-f1`). */
  #edgesAreLinks(
    site: ConnectionSite,
    located: { readonly edgesName: string; readonly edgesSpec: FieldSpec },
  ): boolean {
    const resolved = this.storage.resolve(
      site.connectionId,
      evaluateKey(located.edgesSpec.keyRaw, site.variables),
    );
    return resolved.found && resolved.link && Array.isArray(resolved.value);
  }

  /** Drops the edge that points at a node a connection list lost (§6.7). */
  #dropEdge(info: ConnectionRemove): void {
    const located = connectionEdges(info.site);
    if (located === null) {
      return;
    }
    const current = this.read<Readonly<Record<string, unknown>>>({
      selection: { fields: { [located.edgesName]: located.edgesSpec } },
      parent: info.site.connectionId,
      variables: info.site.variables,
      mask: false,
    });
    const data = isRecord(current.data) ? current.data : {};
    const stored = data[located.edgesName];
    const edges: readonly unknown[] = Array.isArray(stored) ? stored : [];
    const next = edges.filter((entry) => {
      const node = asRecord(asRecord(entry)?.[located.nodeName]);
      if (node === null) {
        return true;
      }
      const type =
        typeof node['__typename'] === 'string' ? node['__typename'] : located.nodeSpec.type;
      return recordIdFor(this.config, type, node) !== info.nodeId;
    });
    if (next.length === edges.length) {
      return;
    }
    this.write({
      selection: { fields: { [located.edgesName]: located.edgesSpec } },
      parent: info.site.connectionId,
      data: { [located.edgesName]: next },
      variables: info.site.variables,
      layer: info.layer,
    });
  }

  #installListManager(Ctor: typeof ListManager): ListManager {
    const manager = new Ctor(this.storage, {
      onChange: (refs) => {
        this.#markDirty(this.subscriptions.keysForChanges(refs));
      },
      onRecordsChanged: (records) => {
        this.#markRecordsDirty(records);
      },
      onRegister: (name) => {
        this.#dirtyLists.add(name);
      },
      onConnectionInsert: (info) => {
        this.#synthesizeEdge(info);
      },
      onConnectionRemove: (info) => {
        this.#dropEdge(info);
      },
    });
    this.#lists = manager;
    if (this.#pendingHydrateLists.length > 0) {
      const pending = this.#pendingHydrateLists;
      this.#pendingHydrateLists = [];
      for (const batch of pending) {
        this.#applyHydratedLists(manager, batch.mode, batch.entries);
      }
    }
    return manager;
  }

  #applyHydratedLists(
    manager: ListManager,
    mode: 'replace' | 'preserve',
    entries: Readonly<Record<string, SerializedList>>,
    touched?: Set<RecordId>,
  ): void {
    const base = this.storage.baseLayer();
    for (const [name, list] of Object.entries(entries)) {
      const spec: ListSpec = { name, type: list.type, connection: list.connection };
      manager.register(name, spec);
      if (list.parents !== undefined) {
        manager.restoreParents(name, list.parents, mode);
        if (touched !== undefined) {
          for (const parentId of list.parents) {
            touched.add(parentId);
          }
        }
      }
      if (mode === 'replace' || !this.storage.has(listRecordId(name), LIST_IDS_FIELD, base)) {
        manager.seed(name, list.ids, base, { preservePositions: true });
        touched?.add(listRecordId(name));
      }
    }
  }

  #readContext(): ReadContext {
    const getLists = (): ListManager => this.lists;
    const getListsIfLoaded = (): ListManager | null => this.#lists;
    return {
      config: this.config,
      storage: this.storage,
      get lists(): ListManager {
        return getLists();
      },
      get listsIfLoaded(): ListManager | null {
        return getListsIfLoaded();
      },
      stale: this.stale,
      fragments: this.#fragments,
      fragmentsVersion: this.#fragmentsVersion,
      staleTime: this.config.staleTime ?? 'infinite',
    };
  }

  #writeContext(): WriteContext {
    const getLists = (): ListManager => this.lists;
    const getListsIfLoaded = (): ListManager | null => this.#lists;
    return {
      config: this.config,
      storage: this.storage,
      get lists(): ListManager {
        return getLists();
      },
      get listsIfLoaded(): ListManager | null {
        return getListsIfLoaded();
      },
      stale: this.stale,
      fragments: this.#fragments,
      fragmentsVersion: this.#fragmentsVersion,
      staleTime: this.config.staleTime ?? 'infinite',
      gc: this.gc,
      mergeTypes: this.#mergeTypes,
    };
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

  /** Everything a collection must never evict: roots, live subscriptions, lists and pages. */
  #pins(): ReadonlySet<RecordId> {
    const pins = new Set<RecordId>(['_ROOT_']);
    for (const recordId of this.subscriptions.pinnedRecords()) {
      pins.add(recordId);
    }
    if (this.#lists !== null) {
      for (const name of this.#lists.names) {
        pins.add(`List:${name}`);
        for (const id of this.#lists.ids(name)) {
          pins.add(id);
        }
      }
    }
    for (const entry of this.#pages.values()) {
      for (const page of entry.known.values()) {
        for (const id of page.snapshot.ids) {
          pins.add(id);
        }
        for (const edge of page.snapshot.edges) {
          pins.add(edge.id);
        }
      }
    }
    return pins;
  }

  /** Drops evicted records from every layer and dirties every key that read them (§6.11). */
  #evict(records: readonly RecordId[]): void {
    for (const recordId of records) {
      for (const layer of this.storage.layers) {
        this.storage.deleteRecord(recordId, layer);
      }
      this.storage.forget(recordId);
      this.#lists?.remove(recordId, this.storage.baseLayer());
      this.#lists?.forgetParent(recordId);
      this.stale.forget(recordId);
    }
    this.#markRecordsDirty(records);
  }
}

/** One page of a page set: the snapshot plus the cursor arguments that produced it. */
interface KnownPage {
  readonly snapshot: ConnectionSnapshot;
  readonly after: string | null;
  readonly before: string | null;
}

/** A page set: the current page plus every page seen for it (the SinglePage navigation cache). */
interface PageEntry {
  current: ConnectionSnapshot | null;
  /** The cursor arguments that produced the current page; the SinglePage neighbour relation. */
  after: string | null;
  before: string | null;
  readonly mode: 'SinglePage' | 'Infinite';
  readonly known: Map<string, KnownPage>;
}

function createPageEntry(
  current: ConnectionSnapshot | null,
  mode: 'SinglePage' | 'Infinite',
): PageEntry {
  return { current, after: null, before: null, mode, known: new Map() };
}

/** Pages are identified by the cursor arguments that produced them. */
function pageSignature(after: string | null, before: string | null): string {
  return `${after ?? ''}|${before ?? ''}`;
}

/** The cursor arguments a page was loaded with. */
function cursorsOf(pageVariables: Variables): { after: string | null; before: string | null } {
  return {
    after: typeof pageVariables['after'] === 'string' ? pageVariables['after'] : null,
    before: typeof pageVariables['before'] === 'string' ? pageVariables['before'] : null,
  };
}

/**
 * The page next to the current one in the requested direction (§6.8): a page fetched with
 * `after: X` follows the page whose `endCursor` is `X`, and precedes the page whose own `after`
 * is its `endCursor`. That relation is what makes back and forward navigation cache hits with no
 * request and no navigation stack inside the cache.
 */
function neighbourPage(
  entry: PageEntry,
  direction: 'forward' | 'backward',
  current: ConnectionSnapshot,
): KnownPage | null {
  const wanted = direction === 'forward' ? current.pageInfo.endCursor : entry.after;
  if (wanted === null) {
    return null;
  }
  for (const page of entry.known.values()) {
    if (page.snapshot === current) {
      continue;
    }
    const matches =
      direction === 'forward' ? page.after === wanted : page.snapshot.pageInfo.endCursor === wanted;
    if (matches) {
      return page;
    }
  }
  return null;
}

/** The field name of a paginated field: the response key is never carried on the spec (§3.2). */
function pageKeyName(field: FieldSpec): string {
  return fieldNameOf(field.keyRaw);
}

/** Every record a layer wrote or deleted, for record-level invalidation. */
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

type SnapshotMetadata = Required<Pick<SerializedCache, 'scope' | 'lists' | 'pages' | 'fetchedAt'>>;

export function serializeRecords(
  storage: InMemoryStorage,
  metadata: SnapshotMetadata,
): SerializedCache {
  return {
    v: SNAPSHOT_VERSION,
    compiler: COMPILER_VERSION,
    scope: metadata.scope,
    ...storage.serialize(storage.baseLayer()),
    lists: metadata.lists,
    pages: metadata.pages,
    fetchedAt: metadata.fetchedAt,
  };
}

export function encodeRecords(storage: InMemoryStorage, metadata: SnapshotMetadata): string {
  const base = storage.baseLayer();
  const rows: unknown[][] = [];
  let columns: string[] | undefined;
  for (const [id, fields] of base.fields) {
    columns ??= [...fields.keys()];
    if (fields.size !== columns.length || base.links.has(id))
      return JSON.stringify(serializeRecords(storage, metadata));
    const row: unknown[] = [id];
    for (const key of columns) {
      const value = fields.get(key);
      if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
      ) {
        return JSON.stringify(serializeRecords(storage, metadata));
      }
      row.push(value);
    }
    rows.push(row);
  }
  if (!columns || rows.length < 2) return JSON.stringify(serializeRecords(storage, metadata));
  const links: Record<string, unknown> = Object.create(null);
  for (const [id, fields] of base.links) links[id] = Object.fromEntries(fields);

  return JSON.stringify([
    columns,
    rows,
    {
      v: SNAPSHOT_VERSION,
      compiler: COMPILER_VERSION,
      scope: metadata.scope,
      links,
      lists: metadata.lists,
      pages: metadata.pages,
      fetchedAt: metadata.fetchedAt,
    },
  ]);
}

export function decodeRecords(
  text: string,
  scope: string,
  requireScope: boolean,
  options?: SnapshotLimits,
): ValidatedSnapshot {
  const limits = resolveLimits(options);
  checkLimit('maxBytes', utf8ByteLength(text), limits.maxBytes);
  const payload: unknown = JSON.parse(text);
  const budget: PayloadBudget = { bytes: 0, maxBytes: limits.maxBytes };
  if (!Array.isArray(payload))
    return validateSnapshot(payload, scope, requireScope, limits, budget);
  const [columns, rows, metadata] = payload;
  if (
    payload.length !== 3 ||
    !Array.isArray(columns) ||
    !columns.every((key): key is string => typeof key === 'string') ||
    new Set(columns).size !== columns.length ||
    !Array.isArray(rows) ||
    !isRecord(metadata) ||
    Object.hasOwn(metadata, 'records')
  ) {
    fail(SNAPSHOT_VERSION, 'invalid snapshot header');
  }
  checkLimit('maxRecords', rows.length, limits.maxRecords);
  checkLimit('maxFieldsPerRecord', columns.length, limits.maxFieldsPerRecord);
  for (const column of columns) {
    checkLimit('maxStringLength', column.length, limits.maxStringLength);
    chargeString(budget, column);
  }
  const records: ValidatedSnapshot['storage']['records'] = Object.create(null);
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== columns.length + 1 ||
      typeof row[0] !== 'string' ||
      Object.hasOwn(records, row[0])
    ) {
      fail(SNAPSHOT_VERSION, 'invalid snapshot row');
    }
    checkLimit('maxStringLength', row[0].length, limits.maxStringLength);
    chargeString(budget, row[0]);
    const record: Record<string, unknown> = Object.create(null);
    for (let i = 0; i < columns.length; i++) {
      const cell = row[i + 1];
      validateInlineValue(cell, limits, 0, budget);
      record[columns[i]!] = cell;
    }
    records[row[0]] = record;
  }

  return validateSnapshot(metadata, scope, requireScope, limits, budget, records);
}

/** The validated pieces of a snapshot, ready to be applied. */
interface ValidatedSnapshot {
  readonly storage: {
    readonly records: Record<RecordId, Record<string, unknown>>;
    readonly links: Record<RecordId, Record<string, string | readonly (string | null)[] | null>>;
  };
  readonly lists: Record<string, SerializedList>;
  readonly pages: Record<PageKey, SerializedPage>;
  readonly fetchedAt: number;
}

interface PayloadBudget {
  bytes: number;
  readonly maxBytes: number;
}

function validateSnapshot(
  snapshot: unknown,
  expectedScope: string,
  requireScope: boolean,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
  decoded?: ValidatedSnapshot['storage']['records'],
): ValidatedSnapshot {
  const root = asObject(snapshot);
  if (root === null) {
    fail(Number.NaN, 'the payload is not an object');
  }
  const version = root['v'];
  if (version !== SNAPSHOT_VERSION) {
    fail(
      typeof version === 'number' ? version : Number.NaN,
      `expected snapshot version ${SNAPSHOT_VERSION}`,
    );
  }
  const compiler = root['compiler'];
  if (typeof compiler !== 'string') {
    fail(SNAPSHOT_VERSION, 'the payload has no compiler version');
  }
  if (major(compiler) !== major(COMPILER_VERSION)) {
    fail(SNAPSHOT_VERSION, `the payload was built by compiler ${compiler}`);
  }
  chargeString(budget, compiler);
  const scope = root['scope'];
  if (scope !== undefined && typeof scope !== 'string') {
    fail(SNAPSHOT_VERSION, 'the payload scope is not a string');
  }
  if (scope !== undefined) {
    checkLimit('maxStringLength', scope.length, limits.maxStringLength);
    chargeString(budget, scope);
  }
  const scopeError = checkSnapshotScope(scope, expectedScope, requireScope);
  if (scopeError !== null) {
    throw scopeError;
  }

  const records = decoded ?? validateRecords(root['records'], limits, budget);
  const links = validateLinks(root['links'], limits, budget);
  const lists = validateLists(root['lists'], limits, budget);
  const pages = validatePages(root['pages'], limits, budget);
  const fetchedAt = root['fetchedAt'];
  if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt)) {
    fail(SNAPSHOT_VERSION, 'the payload has no fetchedAt timestamp');
  }
  chargeBytes(budget, 16);

  return { storage: { records, links }, lists, pages, fetchedAt };
}

function validateRecords(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): Record<RecordId, Record<string, unknown>> {
  const table = asObject(value);
  if (table === null) {
    fail(SNAPSHOT_VERSION, 'the records table is not an object');
  }
  const entries = Object.entries(table);
  checkLimit('maxRecords', entries.length, limits.maxRecords);
  chargeBytes(budget, 2);
  const out: Record<RecordId, Record<string, unknown>> = Object.create(null);
  for (const [recordId, fields] of entries) {
    checkLimit('maxStringLength', recordId.length, limits.maxStringLength);
    chargeString(budget, recordId);
    const record = asObject(fields);
    if (record === null) {
      fail(SNAPSHOT_VERSION, `record "${recordId}" is not an object`);
    }
    const fieldEntries = Object.entries(record);
    checkLimit('maxFieldsPerRecord', fieldEntries.length, limits.maxFieldsPerRecord);
    chargeBytes(budget, 2);
    for (const [fieldKey, fieldValue] of fieldEntries) {
      checkLimit('maxStringLength', fieldKey.length, limits.maxStringLength);
      chargeString(budget, fieldKey);
      validateInlineValue(fieldValue, limits, 0, budget);
    }
    out[recordId] = { ...record };
  }
  return out;
}

function validateLinks(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): Record<RecordId, Record<string, string | readonly (string | null)[] | null>> {
  const table = asObject(value);
  if (table === null) {
    fail(SNAPSHOT_VERSION, 'the links table is not an object');
  }
  const entries = Object.entries(table);
  checkLimit('maxRecords', entries.length, limits.maxRecords);
  chargeBytes(budget, 2);
  const out: Record<RecordId, Record<string, string | readonly (string | null)[] | null>> = {};
  for (const [recordId, fields] of entries) {
    checkLimit('maxStringLength', recordId.length, limits.maxStringLength);
    chargeString(budget, recordId);
    const record = asObject(fields);
    if (record === null) {
      fail(SNAPSHOT_VERSION, `link record "${recordId}" is not an object`);
    }
    const fieldEntries = Object.entries(record);
    checkLimit('maxFieldsPerRecord', fieldEntries.length, limits.maxFieldsPerRecord);
    chargeBytes(budget, 2);
    const links: Record<string, string | readonly (string | null)[] | null> = {};
    for (const [field, target] of fieldEntries) {
      checkLimit('maxStringLength', field.length, limits.maxStringLength);
      chargeString(budget, field);
      if (target === null) {
        chargeBytes(budget, 4);
        links[field] = null;
      } else if (typeof target === 'string') {
        checkLimit('maxStringLength', target.length, limits.maxStringLength);
        chargeString(budget, target);
        links[field] = target;
      } else if (
        Array.isArray(target) &&
        target.every((entry) => entry === null || typeof entry === 'string')
      ) {
        checkLimit('maxCollectionLength', target.length, limits.maxCollectionLength);
        chargeBytes(budget, 2);
        for (const entry of target) {
          if (entry === null) {
            chargeBytes(budget, 4);
            continue;
          }
          checkLimit('maxStringLength', entry.length, limits.maxStringLength);
          chargeString(budget, entry);
        }
        links[field] = [...target];
      } else {
        fail(
          SNAPSHOT_VERSION,
          `link "${recordId}.${field}" is not a record id, an id array or null`,
        );
      }
    }
    out[recordId] = links;
  }
  return out;
}

function validateLists(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): Record<string, SerializedList> {
  const table = asObject(value);
  if (table === null) {
    fail(SNAPSHOT_VERSION, 'the lists table is not an object');
  }
  const entries = Object.entries(table);
  checkLimit('maxLists', entries.length, limits.maxLists);
  chargeBytes(budget, 2);
  const out: Record<string, SerializedList> = {};
  for (const [name, list] of entries) {
    checkLimit('maxStringLength', name.length, limits.maxStringLength);
    chargeString(budget, name);
    const entry = asObject(list);
    if (
      entry === null ||
      typeof entry['type'] !== 'string' ||
      typeof entry['connection'] !== 'boolean'
    ) {
      fail(SNAPSHOT_VERSION, `list "${name}" has no type/connection`);
    }
    checkLimit('maxStringLength', entry['type'].length, limits.maxStringLength);
    chargeString(budget, entry['type']);
    chargeBytes(budget, 16);
    const ids = entry['ids'];
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
      fail(SNAPSHOT_VERSION, `list "${name}" has no id array`);
    }
    checkLimit('maxCollectionLength', ids.length, limits.maxCollectionLength);
    chargeBytes(budget, 2);
    for (const id of ids) {
      checkLimit('maxStringLength', id.length, limits.maxStringLength);
      chargeString(budget, id);
    }
    let parents: readonly RecordId[] | undefined;
    if (entry['parents'] !== undefined) {
      const rawParents = entry['parents'];
      if (!Array.isArray(rawParents) || !rawParents.every((id) => typeof id === 'string')) {
        fail(SNAPSHOT_VERSION, `list "${name}" has an invalid parents array`);
      }
      checkLimit('maxCollectionLength', rawParents.length, limits.maxCollectionLength);
      chargeBytes(budget, 2);
      for (const id of rawParents) {
        checkLimit('maxStringLength', id.length, limits.maxStringLength);
        chargeString(budget, id);
      }
      parents = [...rawParents];
    }
    out[name] = {
      type: entry['type'],
      connection: entry['connection'],
      ids: [...ids],
      ...(parents === undefined ? {} : { parents }),
    };
  }
  return out;
}

function validatePages(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): Record<PageKey, SerializedPage> {
  const table = asObject(value);
  if (table === null) {
    fail(SNAPSHOT_VERSION, 'the pages table is not an object');
  }
  const entries = Object.entries(table);
  checkLimit('maxPages', entries.length, limits.maxPages);
  chargeBytes(budget, 2);
  const out: Record<PageKey, SerializedPage> = {};
  for (const [key, page] of entries) {
    checkLimit('maxStringLength', key.length, limits.maxStringLength);
    chargeString(budget, key);
    const entry = asObject(page);
    if (entry === null) {
      fail(SNAPSHOT_VERSION, `page "${key}" is not an object`);
    }
    const path = entry['path'];
    if (!Array.isArray(path) || !path.every((step) => typeof step === 'string')) {
      fail(SNAPSHOT_VERSION, `page "${key}" has no path`);
    }
    checkLimit('maxCollectionLength', path.length, limits.maxCollectionLength);
    chargeBytes(budget, 2);
    for (const step of path) {
      checkLimit('maxStringLength', step.length, limits.maxStringLength);
      chargeString(budget, step);
    }
    const edges = entry['edges'];
    if (!Array.isArray(edges)) {
      fail(SNAPSHOT_VERSION, `page "${key}" has no edges`);
    }
    checkLimit('maxCollectionLength', edges.length, limits.maxCollectionLength);
    chargeBytes(budget, 2);
    const parsedEdges: { cursor: string | null; id: RecordId }[] = [];
    for (const edge of edges) {
      const parsed = asObject(edge);
      if (parsed === null || typeof parsed['id'] !== 'string') {
        fail(SNAPSHOT_VERSION, `page "${key}" has an edge without an id`);
      }
      checkLimit('maxStringLength', parsed['id'].length, limits.maxStringLength);
      chargeString(budget, parsed['id']);
      const cursor = typeof parsed['cursor'] === 'string' ? parsed['cursor'] : null;
      if (cursor !== null) {
        checkLimit('maxStringLength', cursor.length, limits.maxStringLength);
        chargeString(budget, cursor);
      } else {
        chargeBytes(budget, 4);
      }
      parsedEdges.push({ cursor, id: parsed['id'] });
    }
    const info = asObject(entry['pageInfo']);
    if (info === null) {
      fail(SNAPSHOT_VERSION, `page "${key}" has no pageInfo`);
    }
    const ids = entry['ids'];
    const parsedIds =
      Array.isArray(ids) && ids.every((id) => typeof id === 'string')
        ? [...ids]
        : parsedEdges.map((edge) => edge.id);
    checkLimit('maxCollectionLength', parsedIds.length, limits.maxCollectionLength);
    chargeBytes(budget, 2);
    for (const id of parsedIds) {
      checkLimit('maxStringLength', id.length, limits.maxStringLength);
      chargeString(budget, id);
    }
    const startCursor = typeof info['startCursor'] === 'string' ? info['startCursor'] : null;
    const endCursor = typeof info['endCursor'] === 'string' ? info['endCursor'] : null;
    if (startCursor !== null) {
      checkLimit('maxStringLength', startCursor.length, limits.maxStringLength);
      chargeString(budget, startCursor);
    }
    if (endCursor !== null) {
      checkLimit('maxStringLength', endCursor.length, limits.maxStringLength);
      chargeString(budget, endCursor);
    }
    chargeBytes(budget, 32);
    const mode = entry['mode'];
    out[key] = {
      path: [...path],
      ids: parsedIds,
      edges: parsedEdges,
      pageInfo: {
        startCursor,
        endCursor,
        hasNextPage: info['hasNextPage'] === true,
        hasPreviousPage: info['hasPreviousPage'] === true,
      },
      complete: entry['complete'] === true,
      mode: mode === 'Infinite' ? 'Infinite' : 'SinglePage',
    };
  }
  return out;
}

function resolveLimits(limits: SnapshotLimits | undefined): Readonly<Required<SnapshotLimits>> {
  if (limits === undefined) {
    return DEFAULT_SNAPSHOT_LIMITS;
  }
  return {
    maxBytes: limits.maxBytes ?? DEFAULT_SNAPSHOT_LIMITS.maxBytes,
    maxRecords: limits.maxRecords ?? DEFAULT_SNAPSHOT_LIMITS.maxRecords,
    maxFieldsPerRecord: limits.maxFieldsPerRecord ?? DEFAULT_SNAPSHOT_LIMITS.maxFieldsPerRecord,
    maxLists: limits.maxLists ?? DEFAULT_SNAPSHOT_LIMITS.maxLists,
    maxPages: limits.maxPages ?? DEFAULT_SNAPSHOT_LIMITS.maxPages,
    maxCollectionLength: limits.maxCollectionLength ?? DEFAULT_SNAPSHOT_LIMITS.maxCollectionLength,
    maxStringLength: limits.maxStringLength ?? DEFAULT_SNAPSHOT_LIMITS.maxStringLength,
    maxDepth: limits.maxDepth ?? DEFAULT_SNAPSHOT_LIMITS.maxDepth,
  };
}

function spliceStreamItems(
  current: readonly unknown[],
  items: readonly unknown[],
  startIndex: number,
): readonly unknown[] {
  const list = [...current];
  if (startIndex >= list.length) {
    return [...list, ...items];
  }
  list.splice(Math.max(0, startIndex), items.length, ...items);
  return list;
}

function validateStreamListPatches(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): readonly SerializedStreamListPatch[] {
  if (!Array.isArray(value)) {
    fail(SNAPSHOT_VERSION, 'the streamItems table is not an array');
  }
  checkLimit('maxCollectionLength', value.length, limits.maxCollectionLength);
  chargeBytes(budget, 2);
  const out: SerializedStreamListPatch[] = [];
  for (const entry of value) {
    const patch = asObject(entry);
    if (patch === null) {
      fail(SNAPSHOT_VERSION, 'a streamItems entry is not an object');
    }
    const recordId = patch['recordId'];
    const fieldKey = patch['fieldKey'];
    const label = patch['label'];
    const index = patch['index'];
    const storage = patch['storage'];
    const items = patch['items'];
    const done = patch['done'];
    const path = patch['path'];
    if (
      typeof recordId !== 'string' ||
      typeof fieldKey !== 'string' ||
      typeof label !== 'string' ||
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      (storage !== 'links' && storage !== 'values') ||
      !Array.isArray(items) ||
      typeof done !== 'boolean' ||
      !Array.isArray(path)
    ) {
      fail(SNAPSHOT_VERSION, 'a streamItems entry has an invalid shape');
    }
    checkLimit('maxStringLength', recordId.length, limits.maxStringLength);
    checkLimit('maxStringLength', fieldKey.length, limits.maxStringLength);
    checkLimit('maxStringLength', label.length, limits.maxStringLength);
    checkLimit('maxCollectionLength', items.length, limits.maxCollectionLength);
    chargeString(budget, recordId);
    chargeString(budget, fieldKey);
    chargeString(budget, label);
    chargeBytes(budget, 2);
    if (storage === 'links') {
      for (const item of items) {
        if (item === null) {
          chargeBytes(budget, 4);
          continue;
        }
        if (typeof item !== 'string') {
          fail(
            SNAPSHOT_VERSION,
            `streamItems "${recordId}.${fieldKey}" links must be strings or null`,
          );
        }
        checkLimit('maxStringLength', item.length, limits.maxStringLength);
        chargeString(budget, item);
      }
    } else {
      for (const item of items) {
        validateInlineValue(item, limits, 0, budget);
      }
    }
    out.push({
      recordId,
      fieldKey,
      path: path.filter(
        (step): step is string | number => typeof step === 'string' || typeof step === 'number',
      ),
      label,
      ...(typeof patch['wireLabel'] === 'string' ? { wireLabel: patch['wireLabel'] } : {}),
      ...(typeof patch['ownerFragment'] === 'string'
        ? { ownerFragment: patch['ownerFragment'] }
        : {}),
      index,
      storage,
      items: [...items],
      done,
    });
  }
  return out;
}

function validateInlineValue(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  depth: number,
  budget: PayloadBudget,
): void {
  if (typeof value === 'string') {
    checkLimit('maxStringLength', value.length, limits.maxStringLength);
    chargeString(budget, value);
    return;
  }
  if (value === null) {
    chargeBytes(budget, 4);
    return;
  }
  if (typeof value === 'boolean') {
    chargeBytes(budget, value ? 4 : 5);
    return;
  }
  if (typeof value === 'number') {
    chargeBytes(budget, String(value).length);
    return;
  }
  if (typeof value !== 'object') {
    return;
  }
  const nextDepth = depth + 1;
  checkLimit('maxDepth', nextDepth, limits.maxDepth);
  if (Array.isArray(value)) {
    checkLimit('maxCollectionLength', value.length, limits.maxCollectionLength);
    chargeBytes(budget, 2);
    for (const item of value) {
      validateInlineValue(item, limits, nextDepth, budget);
    }
    return;
  }
  const entries = Object.entries(value);
  checkLimit('maxFieldsPerRecord', entries.length, limits.maxFieldsPerRecord);
  chargeBytes(budget, 2);
  for (const [key, nested] of entries) {
    checkLimit('maxStringLength', key.length, limits.maxStringLength);
    chargeString(budget, key);
    validateInlineValue(nested, limits, nextDepth, budget);
  }
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function chargeBytes(budget: PayloadBudget, delta: number): void {
  budget.bytes += delta;
  checkLimit('maxBytes', budget.bytes, budget.maxBytes);
}

function chargeString(budget: PayloadBudget, text: string): void {
  chargeBytes(budget, utf8ByteLength(text) + 2);
}

function checkLimit(limit: SnapshotLimitKey, actual: number, max: number): void {
  if (actual > max) {
    throw new SnapshotLimitExceededError(
      `Cannot hydrate the cache: snapshot exceeded ${limit} (${actual} > ${max}). The cache was left untouched.`,
      limit,
      actual,
      max,
      { hint: 'trim the serialized payload or pass higher hydrate({ limits }) bounds' },
    );
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/** The leading `major` of a semver-ish version string, or the whole string when it has none. */
function major(version: string): string {
  return version.split('.')[0] ?? version;
}

/** Raises the one typed error `hydrate` has for a snapshot it cannot trust (§6.10 rule 7). */
function fail(found: number, problem: string): never {
  throw new SnapshotVersionMismatchError(
    `Cannot hydrate the cache: ${problem}. The cache was left untouched.`,
    found,
    { hint: 'discard the payload and start from an empty cache, or regenerate it' },
  );
}

/** The `edges`/`node` selection of a connection site, or `null` when it has no edges (§6.7). */
function connectionEdges(site: ConnectionSite): {
  readonly edgesName: string;
  readonly edgesSpec: FieldSpec;
  readonly nodeName: string;
  readonly nodeSpec: FieldSpec;
} | null {
  const edgesName = responseKeyFor(site.field.selection, 'edges');
  if (edgesName === undefined) {
    return null;
  }
  const edgesSpec = site.field.selection?.fields?.[edgesName];
  if (edgesSpec === undefined) {
    return null;
  }
  const nodeName = responseKeyFor(edgesSpec.selection, 'node');
  const nodeSpec = nodeName === undefined ? undefined : edgesSpec.selection?.fields?.[nodeName];
  if (nodeName === undefined || nodeSpec === undefined) {
    return null;
  }
  return { edgesName, edgesSpec, nodeName, nodeSpec };
}
