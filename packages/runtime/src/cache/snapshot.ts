/**
 * Modular SSR snapshot, compact JSON encoding, incremental delta serialization, and SSR `@stream`
 * list delta application (`packages/runtime/src/cache/snapshot.ts`, §6.10).
 *
 * Extracted from `Cache`'s eager hot path so SPA builds that never serialize or hydrate snapshots
 * ship 0 bytes of snapshot validation, UTF-8 byte-budget accounting, compact JSON codecs, or SSR
 * stream list ownership tracking.
 */
import type { RecordId } from '../artifact.js';
import type { Cache, CacheConfig } from '../cache.js';
import {
  cacheCapabilitiesOf,
  type CacheCapabilityHost,
  type SnapshotCapability,
  type SsrStreamDeltaInput,
} from '../capabilities.js';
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
  type SnapshotLimits,
} from '../serialize.js';
import type { SerializedStreamListPatch } from '../ssr-stream.js';
import { isRecord } from './keys.js';
import type { CoreStorage } from './core-storage.js';
import { InMemoryStorage } from './storage.js';

/** The version stamped into every snapshot; a different major is refused by `hydrate` (§6.10). */
export const COMPILER_VERSION = '0.0.0';

/**
 * The `v` a snapshot must carry. `2` since an enum literal in a field key is written as a JSON
 * string (`name(format: "Slug")`).
 */
export const SNAPSHOT_VERSION = 2;

type SsrStreamListOwnership =
  | { readonly state: 'ssr-owned'; readonly serialized: string }
  | { readonly state: 'browser-owned' };

/** The validated pieces of a snapshot, ready to be applied. */
export interface ValidatedSnapshot {
  readonly storage: {
    readonly records: Record<RecordId, Record<string, unknown>>;
    readonly links: Record<RecordId, Record<string, string | readonly (string | null)[] | null>>;
  };
  readonly lists: Record<string, SerializedList>;
  readonly pages: Record<PageKey, SerializedPage>;
  readonly fetchedAt: number;
}

type SnapshotMetadata = Required<Pick<SerializedCache, 'scope' | 'lists' | 'pages' | 'fetchedAt'>>;

interface PayloadBudget {
  bytes: number;
  readonly maxBytes: number;
}

const ssrStreamListsByCache = new WeakMap<Cache, Map<string, SsrStreamListOwnership>>();

function streamListsFor(cache: Cache): Map<string, SsrStreamListOwnership> {
  let map = ssrStreamListsByCache.get(cache);
  if (map === undefined) {
    map = new Map();
    ssrStreamListsByCache.set(cache, map);
  }
  return map;
}

function serializeSsrListField(resolved: {
  readonly found: boolean;
  readonly value: unknown;
}): string {
  return resolved.found ? `present:${JSON.stringify(resolved.value)}` : 'absent';
}

function metadataOf(host: CacheCapabilityHost): SnapshotMetadata {
  const cache = host.cache;
  const base = cache.storage.baseLayer();
  const caps = cacheCapabilitiesOf(cache);
  return {
    scope: cache.scope,
    lists: caps.lists?.serializeLists(host, base) ?? {},
    pages: caps.pages?.serializePages(host, base) ?? {},
    fetchedAt: cache.stale.fetchedAt(base.id),
  };
}

/** Builds a base-layer snapshot object from `storage` and pre-collected metadata. */
export function serializeRecords(
  storage: CoreStorage,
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

/** Encodes a base snapshot for SSR, sharing field names across uniform scalar rows. */
export function encodeRecords(storage: CoreStorage, metadata: SnapshotMetadata): string {
  const base = storage.baseLayer();
  const rows: unknown[][] = [];
  let columns: string[] | undefined;
  for (const [id, fields] of base.fields) {
    columns ??= [...fields.keys()];
    if (fields.size !== columns.length || base.links.has(id)) {
      return JSON.stringify(serializeRecords(storage, metadata));
    }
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
  if (!columns || rows.length < 2) {
    return JSON.stringify(serializeRecords(storage, metadata));
  }
  const links: Record<string, unknown> = Object.create(null);
  for (const [id, fields] of base.links) {
    links[id] = Object.fromEntries(fields);
  }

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

/** Decodes and validates a compact `serializeJSON` payload or standard JSON snapshot. */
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
  if (!Array.isArray(payload)) {
    return validateSnapshot(payload, scope, requireScope, limits, budget);
  }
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

function applyValidated(
  host: CacheCapabilityHost,
  validated: ValidatedSnapshot,
  merge: 'preserve' | 'replace',
): void {
  if (merge === 'replace') {
    restoreReplace(host, validated);
    return;
  }
  restorePreserve(host, validated, 'field');
}

function restoreReplace(host: CacheCapabilityHost, validated: ValidatedSnapshot): void {
  const cache = host.cache;
  const caps = cacheCapabilitiesOf(cache);
  cache.storage.hydrate(validated.storage);
  caps.lists?.restoreLists(host, 'replace', validated.lists);
  caps.pages?.restorePages(host, 'replace', validated.pages);
  cache.stale.setSnapshotTime(validated.fetchedAt);
}

function restorePreserve(
  host: CacheCapabilityHost,
  validated: ValidatedSnapshot,
  granularity: 'field' | 'record',
  touched?: Set<RecordId>,
  updateSnapshotTime = touched === undefined,
): void {
  const cache = host.cache;
  const caps = cacheCapabilitiesOf(cache);
  const base = cache.storage.baseLayer();
  const hadRecords = cache.storage.knownRecords().size > 0;

  const records: Record<RecordId, Record<string, unknown>> = {};
  const links: Record<RecordId, Record<string, string | readonly (string | null)[] | null>> = {};
  const mergeMissing = <V>(
    target: Record<RecordId, Record<string, V>>,
    source: Readonly<Record<RecordId, Record<string, V>>>,
  ): void => {
    for (const [recordId, fields] of Object.entries(source)) {
      if (!cache.storage.hasRecord(recordId, base)) {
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
        if (!cache.storage.has(recordId, field, base)) {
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
  cache.storage.fillMissing({ records, links });

  caps.lists?.restoreLists(host, 'preserve', validated.lists, touched);
  caps.pages?.restorePages(host, 'preserve', validated.pages);

  if (!hadRecords && updateSnapshotTime) {
    cache.stale.setSnapshotTime(validated.fetchedAt);
  }
}

function serializeHost(host: CacheCapabilityHost): SerializedCache {
  return serializeRecords(host.cache.storage, metadataOf(host));
}

function serializeHostJSON(host: CacheCapabilityHost): string {
  return encodeRecords(host.cache.storage, metadataOf(host));
}

function hydrateHost(
  host: CacheCapabilityHost,
  snapshot: SerializedCache,
  options: HydrateOptions = {},
): void {
  const limits = resolveLimits(options.limits);
  const validated = validateSnapshot(
    snapshot,
    host.cache.scope,
    host.cache.config.scope !== undefined,
    limits,
    { bytes: 0, maxBytes: limits.maxBytes },
  );
  applyValidated(host, validated, options.merge ?? 'preserve');
}

function hydrateHostJSON(
  host: CacheCapabilityHost,
  text: string,
  options: HydrateOptions = {},
): void {
  applyValidated(
    host,
    decodeRecords(text, host.cache.scope, host.cache.config.scope !== undefined, options.limits),
    options.merge ?? 'preserve',
  );
}

function hydrateHostMissing(
  host: CacheCapabilityHost,
  snapshot: SerializedCache,
  options: Omit<HydrateOptions, 'merge'> = {},
): void {
  const limits = resolveLimits(options.limits);
  const validated = validateSnapshot(
    snapshot,
    host.cache.scope,
    host.cache.config.scope !== undefined,
    limits,
    { bytes: 0, maxBytes: limits.maxBytes },
  );
  const touched = new Set<RecordId>();
  restorePreserve(host, validated, 'record', touched, true);
  if (touched.size > 0) {
    host.markRecordsDirty(touched);
  }
}

function serializeHostChanges(host: CacheCapabilityHost): SerializedChanges {
  const cache = host.cache;
  const caps = cacheCapabilitiesOf(cache);
  const drained = cache.storage.drainBaseChanges();
  if (drained.full) {
    const snapshot = serializeHost(host);
    caps.lists?.drainDirtyListNames(host);
    caps.pages?.drainDirtyPages(host, cache.storage.baseLayer(), new Set());
    return { full: true, snapshot };
  }
  const base = cache.storage.baseLayer();

  const lists = new Map<string, SerializedList | null>();
  if (caps.lists !== null) {
    for (const recordId of drained.records.keys()) {
      const name = caps.lists.listNameOf(recordId);
      if (name !== null) {
        lists.set(name, caps.lists.serializeList(host, name, base));
      }
    }
    for (const name of caps.lists.drainDirtyListNames(host)) {
      lists.set(name, caps.lists.serializeList(host, name, base));
    }
  }

  const pages =
    caps.pages?.drainDirtyPages(host, base, drained.existence) ??
    new Map<PageKey, SerializedPage | null>();

  return {
    full: false,
    v: SNAPSHOT_VERSION,
    compiler: COMPILER_VERSION,
    scope: cache.scope,
    records: drained.records,
    links: drained.links,
    lists,
    pages,
    fetchedAt: cache.stale.fetchedAt(base.id),
  };
}

function hasHostSerializedChanges(host: CacheCapabilityHost): boolean {
  const cache = host.cache;
  const caps = cacheCapabilitiesOf(cache);
  return (
    cache.storage.hasChanges ||
    (caps.lists?.hasDirtyLists(host) ?? false) ||
    (caps.pages?.hasDirtyPages(host) ?? false)
  );
}

function syncHostSsrStreamOwnership(host: CacheCapabilityHost): void {
  const map = ssrStreamListsByCache.get(host.cache);
  if (map === undefined || map.size === 0) {
    return;
  }
  const base = host.cache.storage.baseLayer();
  for (const [key, ownership] of map) {
    if (ownership.state !== 'ssr-owned') {
      continue;
    }
    const sep = key.indexOf('\0');
    const recordId = key.slice(0, sep);
    const fieldKey = key.slice(sep + 1);
    const resolved = host.cache.storage.resolve(recordId, fieldKey, base);
    if (serializeSsrListField(resolved) !== ownership.serialized) {
      map.set(key, { state: 'browser-owned' });
    }
  }
}

function trackHostSsrStreamList(
  host: CacheCapabilityHost,
  recordId: RecordId,
  fieldKey: string,
  options?: { readonly browserOwned?: boolean },
): void {
  const map = streamListsFor(host.cache);
  const key = `${recordId}\0${fieldKey}`;
  if (map.has(key)) {
    return;
  }
  if (options?.browserOwned === true) {
    map.set(key, { state: 'browser-owned' });
    return;
  }
  const base = host.cache.storage.baseLayer();
  const resolved = host.cache.storage.resolve(recordId, fieldKey, base);
  map.set(key, {
    state: 'ssr-owned',
    serialized: serializeSsrListField(resolved),
  });
}

function releaseHostSsrStreamList(
  host: CacheCapabilityHost,
  recordId: RecordId,
  fieldKey: string,
): void {
  ssrStreamListsByCache.get(host.cache)?.delete(`${recordId}\0${fieldKey}`);
}

function clearHostSsrStreamLists(host: CacheCapabilityHost): void {
  ssrStreamListsByCache.get(host.cache)?.clear();
}

function applyHostStreamDelta(
  host: CacheCapabilityHost,
  delta: SsrStreamDeltaInput,
  options: Omit<HydrateOptions, 'merge'> = {},
): void {
  const cache = host.cache;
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
  restorePreserve(host, validated, 'field', touched, false);
  const base = cache.storage.baseLayer();
  const streamLists = streamListsFor(cache);
  for (const listPatch of validatedStreamItems) {
    const ownershipKey = `${listPatch.recordId}\0${listPatch.fieldKey}`;
    const ownership = streamLists.get(ownershipKey);
    if (ownership?.state === 'browser-owned') {
      if (listPatch.done) {
        streamLists.delete(ownershipKey);
      }
      continue;
    }
    const resolved = cache.storage.resolve(listPatch.recordId, listPatch.fieldKey, base);
    if (ownership !== undefined && serializeSsrListField(resolved) !== ownership.serialized) {
      if (listPatch.done) {
        streamLists.delete(ownershipKey);
      } else {
        streamLists.set(ownershipKey, { state: 'browser-owned' });
      }
      continue;
    }
    if (
      ownership === undefined &&
      resolved.found &&
      (!Array.isArray(resolved.value) || resolved.value.length > listPatch.index)
    ) {
      if (!listPatch.done) {
        streamLists.set(ownershipKey, { state: 'browser-owned' });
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
      cache.storage.setLink(listPatch.recordId, listPatch.fieldKey, nextLinks, base);
      written = nextLinks;
    } else {
      cache.storage.set(listPatch.recordId, listPatch.fieldKey, next, base);
      written = next;
    }
    if (listPatch.done) {
      streamLists.delete(ownershipKey);
    } else {
      streamLists.set(ownershipKey, {
        state: 'ssr-owned',
        serialized: serializeSsrListField({ found: true, value: written }),
      });
    }
    touched.add(listPatch.recordId);
  }
  if (fetchedAt !== undefined) {
    cache.stale.setSnapshotTime(fetchedAt);
  }
  if (touched.size > 0) {
    host.markRecordsDirty(touched);
  }
}

function computeScopeForConfig(config: CacheConfig): string {
  return (
    config.scope ??
    computeSnapshotScope({
      ...(config.keys === undefined ? {} : { keys: config.keys }),
      ...(config.defaultKeys === undefined ? {} : { defaultKeys: config.defaultKeys }),
      ...(config.schemaHash === undefined ? {} : { schemaHash: config.schemaHash }),
      version: SNAPSHOT_VERSION,
    })
  );
}

/** Standard SSR snapshot and streaming-delta capability hook for `Cache`. */
export const snapshotCapability: SnapshotCapability =
  /* @__PURE__ */ Object.freeze<SnapshotCapability>({
    createStorage: (mergeListLinks) => new InMemoryStorage(mergeListLinks),
    computeScope: computeScopeForConfig,
    serialize: serializeHost,
    serializeJSON: serializeHostJSON,
    hydrate: hydrateHost,
    hydrateJSON: hydrateHostJSON,
    hydrateMissing: hydrateHostMissing,
    serializeChanges: serializeHostChanges,
    hasSerializedChanges: hasHostSerializedChanges,
    trackSsrStreamList: trackHostSsrStreamList,
    releaseSsrStreamList: releaseHostSsrStreamList,
    clearSsrStreamLists: clearHostSsrStreamLists,
    syncSsrStreamOwnership: syncHostSsrStreamOwnership,
    applyStreamDelta: applyHostStreamDelta,
    clear: clearHostSsrStreamLists,
  });

function standaloneHost(cache: Cache): CacheCapabilityHost {
  return {
    cache,
    markRecordsDirty: (records) => {
      cache.subscriptions.markDirty([...cache.subscriptions.keysForRecords(records)]);
    },
    markDirty: (keys) => {
      const list = [...keys];
      cache.subscriptions.markDirty(list);
      return list;
    },
    notifyClear: () => {},
  };
}

/** Standalone tree-shakeable snapshot serializer for a `Cache` instance (§6.10). */
export function serializeCache(cache: Cache): SerializedCache {
  return serializeHost(standaloneHost(cache));
}

/** Standalone tree-shakeable compact JSON snapshot encoder for a `Cache` instance. */
export function serializeCacheJSON(cache: Cache): string {
  return serializeHostJSON(standaloneHost(cache));
}

/** Standalone tree-shakeable snapshot hydrator for a `Cache` instance (§6.10). */
export function hydrateCache(
  cache: Cache,
  snapshot: SerializedCache,
  options?: HydrateOptions,
): void {
  hydrateHost(standaloneHost(cache), snapshot, options);
}

/** Standalone tree-shakeable compact JSON snapshot hydrator for a `Cache` instance. */
export function hydrateCacheJSON(cache: Cache, text: string, options?: HydrateOptions): void {
  hydrateHostJSON(standaloneHost(cache), text, options);
}

/** Standalone tree-shakeable preserve-existing hydrator for a `Cache` instance (§6.10). */
export function hydrateCacheMissing(
  cache: Cache,
  snapshot: SerializedCache,
  options?: Omit<HydrateOptions, 'merge'>,
): void {
  hydrateHostMissing(standaloneHost(cache), snapshot, options);
}

/** Standalone tree-shakeable incremental delta serializer for a `Cache` instance (§6.10). */
export function serializeCacheChanges(cache: Cache): SerializedChanges {
  return serializeHostChanges(standaloneHost(cache));
}

/** Standalone tree-shakeable check for pending serialized cache changes. */
export function hasSerializedCacheChanges(cache: Cache): boolean {
  return hasHostSerializedChanges(standaloneHost(cache));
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

function major(version: string): string {
  return version.split('.')[0] ?? version;
}

function fail(found: number, problem: string): never {
  throw new SnapshotVersionMismatchError(
    `Cannot hydrate the cache: ${problem}. The cache was left untouched.`,
    found,
    { hint: 'discard the payload and start from an empty cache, or regenerate it' },
  );
}
