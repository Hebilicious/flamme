/**
 * Full `InMemoryStorage` extending `CoreStorage` with snapshot serialization, hydration,
 * incremental base-change draining, and `@list` pending-boundary link merging (§6.1, §6.2, §6.10).
 */
import type { RecordId } from '../artifact.js';
import type { CacheLayer, StorageSnapshot } from '../cache.js';
import type { SerializedRecordFields, SerializedRecordLinks } from '../serialize.js';
import {
  CoreStorage,
  discardOverlay,
  ensureRecord,
  isLinkTarget,
  type MergeListLinksHook,
  type ResolvedField,
  type StorageChanges,
} from './core-storage.js';
import {
  LIST_PENDING_DROPPED_FIRST_FIELD,
  LIST_PENDING_DROPPED_LAST_FIELD,
  LIST_PENDING_FIRST_FIELD,
  LIST_PENDING_LAST_FIELD,
} from './list-keys.js';

export {
  CoreStorage,
  discardOverlay,
  isLinkTarget,
  type MergeListLinksHook,
  type ResolvedField,
  type StorageChanges,
};

const PENDING_EDGE_FIELDS = [
  {
    pending: LIST_PENDING_FIRST_FIELD,
    dropped: LIST_PENDING_DROPPED_FIRST_FIELD,
    prependUpper: true,
  },
  {
    pending: LIST_PENDING_LAST_FIELD,
    dropped: LIST_PENDING_DROPPED_LAST_FIELD,
    prependUpper: false,
  },
] as const;

function hasPendingLinkDelta(links: Map<string, string | (string | null)[] | null>): boolean {
  return PENDING_EDGE_FIELDS.some(
    ({ pending, dropped }) => links.has(pending) || links.has(dropped),
  );
}

function readLinkStringArray(
  links: Map<string, string | (string | null)[] | null>,
  field: string,
): readonly string[] {
  const value = links.get(field);
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/** Merges upper `List:*` pending-boundary delta links into a lower layer. */
export function mergePendingListLinks(
  below: Map<string, string | (string | null)[] | null>,
  upper: Map<string, string | (string | null)[] | null>,
  belowIsBase: boolean,
): boolean {
  if (!hasPendingLinkDelta(upper)) {
    return false;
  }
  for (const { pending, dropped, prependUpper } of PENDING_EDGE_FIELDS) {
    const upperPending = readLinkStringArray(upper, pending);
    const upperDropped = new Set(readLinkStringArray(upper, dropped));
    const belowPending = readLinkStringArray(below, pending).filter(
      (id) => !upperDropped.has(id) && !upperPending.includes(id),
    );
    const merged = prependUpper
      ? [...upperPending, ...belowPending]
      : [...belowPending, ...upperPending];
    if (merged.length > 0) {
      below.set(pending, merged);
    } else {
      below.delete(pending);
    }
    if (belowIsBase) {
      below.delete(dropped);
      continue;
    }
    const mergedDropped = [
      ...new Set([...readLinkStringArray(below, dropped), ...readLinkStringArray(upper, dropped)]),
    ].filter((id) => !upperPending.includes(id));
    if (mergedDropped.length > 0) {
      below.set(dropped, mergedDropped);
    } else {
      below.delete(dropped);
    }
  }
  return true;
}

/** Layer 0 is the base; every optimistic layer sits above it (§6.1). */
export class InMemoryStorage extends CoreStorage {
  readonly #dirty = new Set<RecordId>();
  readonly #existence = new Set<RecordId>();
  #full = true;

  constructor(mergeListLinks: MergeListLinksHook = mergePendingListLinks) {
    super(mergeListLinks);
  }

  static override [Symbol.hasInstance](instance: unknown): boolean {
    return instance instanceof CoreStorage;
  }

  override beforeBaseWrite(
    recordId: RecordId,
    field: string,
    value: unknown,
    isLink: boolean,
  ): boolean {
    const table = isLink ? this.baseRef.links : this.baseRef.fields;
    return this.#holdsValue(table, recordId, field, value);
  }

  override afterBaseWrite(recordId: RecordId, existed: boolean): void {
    this.#mark(recordId, existed);
  }

  override captureBeforeMerge(layer: CacheLayer): Map<RecordId, boolean> | null {
    if (this.#full) {
      return null;
    }
    return new Map<RecordId, boolean>(
      [...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted].map((recordId) => [
        recordId,
        this.existsInBase(recordId),
      ]),
    );
  }

  override onReset(): void {
    this.#full = true;
    this.#dirty.clear();
    this.#existence.clear();
  }

  /** Drains the base layer's changes since the previous call, in the snapshot's own shape (§6.10). */
  override drainBaseChanges(): StorageChanges {
    if (this.#full) {
      this.#full = false;
      this.#dirty.clear();
      this.#existence.clear();
      return { full: true };
    }
    const records = new Map<RecordId, SerializedRecordFields | null>();
    const links = new Map<RecordId, SerializedRecordLinks | null>();
    for (const recordId of this.#dirty) {
      records.set(recordId, this.#recordEntry(recordId));
      links.set(recordId, this.#linkEntry(recordId));
    }
    const existence = new Set(this.#existence);
    this.#dirty.clear();
    this.#existence.clear();
    return { full: false, records, links, existence };
  }

  /** `true` when the base layer holds an unencoded change. */
  override get hasChanges(): boolean {
    return this.#full || this.#dirty.size > 0;
  }

  /** Flattens both tables into plain, sorted, JSON-safe objects (§6.10). */
  override serialize(top?: CacheLayer): StorageSnapshot {
    if (top === this.baseRef || (top === undefined && this.layers.length === 1)) {
      const records: Record<RecordId, SerializedRecordFields> = {};
      const links: Record<RecordId, SerializedRecordLinks> = {};
      for (const id of sortedKeys(this.baseRef.fields)) {
        records[id] = sortedFields(this.baseRef.fields.get(id)!, this.baseRef.links.get(id));
      }
      for (const id of sortedKeys(this.baseRef.links)) {
        links[id] = sortedLinks(this.baseRef.links.get(id)!);
      }
      return { records, links };
    }
    const flattened = this.flattenBoth(top);

    const records: Record<RecordId, SerializedRecordFields> = {};
    for (const recordId of sortedKeys(flattened.fields)) {
      const fields = flattened.fields.get(recordId) ?? {};
      const sorted: Record<string, unknown> = {};
      for (const field of Object.keys(fields).toSorted()) {
        sorted[field] = fields[field];
      }
      records[recordId] = sorted;
    }

    const links: Record<RecordId, SerializedRecordLinks> = {};
    for (const recordId of sortedKeys(flattened.links)) {
      const fields = flattened.links.get(recordId) ?? {};
      const sorted: Record<string, string | readonly (string | null)[] | null> = {};
      for (const field of Object.keys(fields).toSorted()) {
        sorted[field] = fields[field] ?? null;
      }
      links[recordId] = sorted;
    }

    return { records, links };
  }

  /** Writes a snapshot verbatim into the base layer, replacing whatever the base layer held. */
  override hydrate(snapshot: StorageSnapshot): void {
    const base = this.baseLayer();
    base.fields.clear();
    base.links.clear();
    base.deleted.clear();
    for (const [recordId, fields] of Object.entries(snapshot.records)) {
      const target = ensureRecord(base.fields, recordId);
      for (const [field, value] of Object.entries(fields)) {
        target.set(field, value);
      }
      this.knownSet.add(recordId);
    }
    for (const [recordId, links] of Object.entries(snapshot.links)) {
      const target = ensureRecord(base.links, recordId);
      for (const [field, value] of Object.entries(links)) {
        const stored: string | (string | null)[] | null =
          typeof value === 'string' || value === null ? value : [...value];
        target.set(field, stored);
      }
      this.knownSet.add(recordId);
    }
    this.#full = true;
    this.#dirty.clear();
    this.#existence.clear();
  }

  /** Writes a snapshot into the base layer without clearing existing entries (§6.10 rule 4). */
  override fillMissing(snapshot: StorageSnapshot): void {
    const base = this.baseRef;
    let wrote = false;
    for (const [recordId, fields] of Object.entries(snapshot.records)) {
      const target = ensureRecord(base.fields, recordId);
      for (const [field, value] of Object.entries(fields)) {
        target.set(field, value);
      }
      this.knownSet.add(recordId);
      wrote = true;
    }
    for (const [recordId, links] of Object.entries(snapshot.links)) {
      const target = ensureRecord(base.links, recordId);
      for (const [field, value] of Object.entries(links)) {
        const stored: string | (string | null)[] | null =
          typeof value === 'string' || value === null ? value : [...value];
        target.set(field, stored);
      }
      this.knownSet.add(recordId);
      wrote = true;
    }
    if (wrote) {
      this.#full = true;
      this.#dirty.clear();
      this.#existence.clear();
    }
  }

  #holdsValue(
    table: ReadonlyMap<RecordId, ReadonlyMap<string, unknown>>,
    recordId: RecordId,
    field: string,
    value: unknown,
  ): boolean {
    const fields = table.get(recordId);
    if (fields?.has(field) !== true) {
      return false;
    }
    return sameValue(fields.get(field), value);
  }

  #mark(recordId: RecordId, existed: boolean): void {
    if (this.#full) return;
    this.#dirty.add(recordId);
    if (this.existsInBase(recordId) !== existed) {
      this.#existence.add(recordId);
    }
  }

  #recordEntry(recordId: RecordId): SerializedRecordFields | null {
    const fields = this.baseRef.fields.get(recordId);
    return fields === undefined ? null : sortedFields(fields);
  }

  #linkEntry(recordId: RecordId): SerializedRecordLinks | null {
    const links = this.baseRef.links.get(recordId);
    return links === undefined ? null : sortedLinks(links);
  }
}

function sortedKeys<T>(map: ReadonlyMap<string, T>): string[] {
  return [...map.keys()].toSorted();
}

function sortedFields(
  fields: ReadonlyMap<string, unknown>,
  shadowed?: ReadonlyMap<string, unknown>,
): SerializedRecordFields {
  const sorted: Record<string, unknown> = {};
  for (const field of sortedKeys(fields)) {
    if (!shadowed?.has(field)) {
      sorted[field] = fields.get(field);
    }
  }
  return sorted;
}

function sortedLinks(
  links: ReadonlyMap<string, string | (string | null)[] | null>,
): SerializedRecordLinks {
  const sorted: Record<string, string | readonly (string | null)[] | null> = {};
  for (const field of sortedKeys(links)) {
    sorted[field] = links.get(field) ?? null;
  }
  return sorted;
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((entry, index) => sameValue(entry, right[index]));
  }
  if (!isPlainObject(left) || !isPlainObject(right)) {
    return false;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
