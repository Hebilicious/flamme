/**
 * The layered record store (§6.1, §6.2).
 *
 * Layer 0 is the base; every optimistic layer above it holds *overrides*. A lookup walks the stack
 * from the top down and stops at the first layer that has the field — or at the first layer that
 * deleted the record, which is what makes a delete in a layer shadow every layer below it without
 * copying anything.
 */
import type { ListOperation, RecordId } from '../artifact.js';
import type { CacheLayer, StorageSnapshot } from '../cache.js';
import type { SerializedRecordFields, SerializedRecordLinks } from '../serialize.js';
import {
  LIST_PENDING_DROPPED_FIRST_FIELD,
  LIST_PENDING_DROPPED_LAST_FIELD,
  LIST_PENDING_FIRST_FIELD,
  LIST_PENDING_LAST_FIELD,
} from './list-keys.js';

/** The joint resolution of one field: found or not, from the link table or the field table. */
export interface ResolvedField {
  readonly found: boolean;
  readonly link: boolean;
  readonly value: unknown;
  /** `true` when the resolution came from (or was shadowed by) an optimistic overlay above layer 0. */
  readonly optimistic?: boolean;
}

/**
 * The base layer's changes since the previous drain, in the snapshot's own shape (§6.10).
 *
 * `serialize()` builds the same entries from a full flatten; a consumer that already holds the
 * previous snapshot replaces exactly these, which is what keeps a durable write proportional to what
 * changed rather than to the size of the cache.
 */
export type StorageChanges =
  | { readonly full: true }
  | {
      readonly full: false;
      /** Record id → its field entry, or `null` when the base layer no longer holds one. */
      readonly records: ReadonlyMap<RecordId, SerializedRecordFields | null>;
      /** Record id → its link entry, or `null` when the base layer no longer holds one. */
      readonly links: ReadonlyMap<RecordId, SerializedRecordLinks | null>;
      /**
       * The records whose *existence* in the base layer flipped: a record that just gained its
       * first field/link, or lost its last. A page may only reference base-layer records (§6.10
       * rule 6), so a consumer that persists pages has to re-check the pages holding one of these.
       */
      readonly existence: ReadonlySet<RecordId>;
    };

const NOT_FOUND: ResolvedField = { found: false, link: false, value: undefined };

/** Layer 0 is the base; every optimistic layer sits above it (§6.1). */
export class InMemoryStorage {
  /** The layer stack, bottom-first. Layer 0 is never removed. */
  readonly layers: CacheLayer[] = [];

  constructor() {
    const base = emptyLayer(0, false);
    this.layers.push(base);
    this.#base = base;
  }

  /** Layer 0, kept as a field because every write compares its target against it. */
  #base: CacheLayer;

  /** Every record id this storage has ever written, used as the GC's candidate universe. */
  readonly #known = new Set<RecordId>();

  /**
   * Record ids whose base-layer entry changed since the previous {@link drainBaseChanges}.
   *
   * Only base-layer writes are recorded: `serialize()` is base-only (§6.10 rule 6), so an optimistic
   * layer's writes change nothing a snapshot carries.
   */
  readonly #dirty = new Set<RecordId>();

  /** The subset of {@link #dirty} whose base-layer existence flipped, for the page check. */
  readonly #existence = new Set<RecordId>();

  /** `true` while the base layer cannot be described as a delta: it was hydrated or reset. */
  #full = true;

  #nextLayerID = 1;

  /** The layer reads and writes resolve against when no layer is given. */
  topLayer(): CacheLayer {
    const layer = this.layers.at(-1);
    if (layer === undefined) {
      throw new Error('the storage has no layers');
    }
    return layer;
  }

  /** The base layer: the only layer serialization reads (§6.10 rule 6). */
  baseLayer(): CacheLayer {
    const layer = this.layers[0];
    if (layer === undefined) {
      throw new Error('the storage has no layers');
    }
    return layer;
  }

  /** Pushes a layer and returns it; `optimistic` records whether a mutation owns it. */
  createLayer(optimistic: boolean): CacheLayer {
    const layer = emptyLayer(this.#nextLayerID++, optimistic);
    this.layers.push(layer);
    return layer;
  }

  /** Merges an optimistic layer into the layer below and splices it out (LIFO, §6.2). */
  resolveLayer(layer: CacheLayer): void {
    if (this.isDetached(layer)) {
      return;
    }
    const index = this.#topmostIndex(layer, 'resolve');
    const below = this.layers[index - 1];
    if (below === undefined) {
      throw new Error(`layer ${layer.id} cannot be resolved: there is no layer below it`);
    }
    this.#mergeLayerInto(layer, below, index);
  }

  /**
   * Merges a confirmed non-topmost optimistic layer directly into the base layer and splices it
   * out so concurrent out-of-order mutations settle without throwing LIFO errors or losing
   * confirmed writes if an older optimistic overlay later rolls back.
   */
  resolveLayerToBase(layer: CacheLayer): Set<RecordId> {
    const touched = new Set([...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted]);
    const index = this.layers.indexOf(layer);
    if (index <= 0) {
      return touched;
    }
    this.#mergeLayerInto(layer, this.#base, index);
    return touched;
  }

  #mergeLayerInto(layer: CacheLayer, below: CacheLayer, index: number): void {
    const base = below === this.#base;
    const before =
      base && !this.#full
        ? new Map<RecordId, boolean>(
            [...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted].map((recordId) => [
              recordId,
              this.#exists(this.#base, recordId),
            ]),
          )
        : null;

    for (const recordId of layer.deleted) {
      below.fields.delete(recordId);
      below.links.delete(recordId);
      below.deleted.add(recordId);
    }
    for (const [recordId, fields] of layer.fields) {
      const target = ensureRecord(below.fields, recordId);
      for (const [field, value] of fields) {
        target.set(field, value);
      }
    }
    for (const [recordId, links] of layer.links) {
      const target = ensureRecord(below.links, recordId);
      if (recordId.startsWith('List:') && hasPendingLinkDelta(links)) {
        mergePendingListLinks(target, links, below === this.#base);
      }
      for (const [field, value] of links) {
        if (recordId.startsWith('List:') && isPendingLinkField(field)) {
          continue;
        }
        target.set(field, value);
      }
      this.#known.add(recordId);
    }
    for (const recordId of layer.fields.keys()) {
      this.#known.add(recordId);
    }
    for (const operation of layer.operations) below.operations.push(operation);

    this.layers.splice(index, 1);
    if (before !== null) {
      for (const [recordId, existed] of before) {
        this.#mark(recordId, existed);
      }
    }
  }

  /** Drops a layer without merging it (a rollback), refusing anything but the topmost layer. */
  removeLayer(layer: CacheLayer): void {
    if (this.isDetached(layer)) {
      return;
    }
    this.#topmostIndex(layer, 'roll back');
    discardOverlay(this, layer);
  }

  /**
   * `true` when `layer` is no longer part of the stack (a `reset()`/`dispose()` dropped it while a
   * mutation still held the handle). Writes through a detached layer land in the base layer instead
   * of vanishing, so a late mutation response is not silently lost (C6).
   */
  isDetached(layer: CacheLayer): boolean {
    return !this.layers.includes(layer);
  }

  /** Resolves one field across the stack, checking both tables layer by layer. */
  resolve(recordId: RecordId, field: string, top?: CacheLayer): ResolvedField {
    let index = top === undefined ? this.layers.length - 1 : this.layers.indexOf(top);
    if (index < 0) {
      return NOT_FOUND;
    }
    for (; index >= 0; index -= 1) {
      const layer = this.layers[index];
      if (layer === undefined) {
        continue;
      }
      const optimistic = index > 0 && layer.optimistic;
      const link = layer.links.get(recordId);
      if (link?.has(field) === true) {
        return optimistic
          ? { found: true, link: true, value: link.get(field), optimistic: true }
          : { found: true, link: true, value: link.get(field) };
      }
      const values = layer.fields.get(recordId);
      if (values?.has(field) === true) {
        return optimistic
          ? { found: true, link: false, value: values.get(field), optimistic: true }
          : { found: true, link: false, value: values.get(field) };
      }
      if (layer.deleted.has(recordId)) {
        return NOT_FOUND;
      }
    }
    return NOT_FOUND;
  }

  /** `true` when any optimistic overlay above layer 0 wrote or deleted `recordId`. */
  hasOptimisticOverlay(recordId: RecordId, top?: CacheLayer): boolean {
    if (this.layers.length <= 1) {
      return false;
    }
    let index = top === undefined ? this.layers.length - 1 : this.layers.indexOf(top);
    for (; index > 0; index -= 1) {
      const layer = this.layers[index];
      if (layer === undefined || !layer.optimistic) {
        continue;
      }
      if (layer.fields.has(recordId) || layer.links.has(recordId) || layer.deleted.has(recordId)) {
        return true;
      }
    }
    return false;
  }

  /** The field table's value for a record/field, or `undefined` (links are read with `getLink`). */
  get(recordId: RecordId, field: string, top?: CacheLayer): unknown {
    const resolved = this.resolve(recordId, field, top);
    return resolved.found && !resolved.link ? resolved.value : undefined;
  }

  /** The link table's value for a record/field, or `null` when the field is not a link. */
  getLink(
    recordId: RecordId,
    field: string,
    top?: CacheLayer,
  ): string | readonly (string | null)[] | null {
    const resolved = this.resolve(recordId, field, top);
    if (!resolved.found || !resolved.link) {
      return null;
    }
    return isLinkTarget(resolved.value) ? resolved.value : null;
  }

  /** `true` when the field is present in either table and not hidden by a delete. */
  has(recordId: RecordId, field: string, top?: CacheLayer): boolean {
    if (top === undefined && this.layers.length === 1) {
      const base = this.#base;
      return (
        base.fields.get(recordId)?.has(field) === true ||
        base.links.get(recordId)?.has(field) === true
      );
    }
    let index = top === undefined ? this.layers.length - 1 : this.layers.indexOf(top);
    if (index < 0) {
      return false;
    }
    for (; index >= 0; index -= 1) {
      const layer = this.layers[index];
      if (layer === undefined) {
        continue;
      }
      if (
        layer.fields.get(recordId)?.has(field) === true ||
        layer.links.get(recordId)?.has(field) === true
      ) {
        return true;
      }
      if (layer.deleted.has(recordId)) {
        return false;
      }
    }
    return false;
  }

  /** `true` when the record has at least one field or link and is not hidden by a delete. */
  hasRecord(recordId: RecordId, top?: CacheLayer): boolean {
    let index = top === undefined ? this.layers.length - 1 : this.layers.indexOf(top);
    if (index < 0) {
      return false;
    }
    for (; index >= 0; index -= 1) {
      const layer = this.layers[index];
      if (layer === undefined) {
        continue;
      }
      if (layer.fields.has(recordId) || layer.links.has(recordId)) {
        return true;
      }
      if (layer.deleted.has(recordId)) {
        return false;
      }
    }
    return false;
  }

  /** Writes a scalar or an inlined embedded value into `layer`. */
  set(recordId: RecordId, field: string, value: unknown, layer: CacheLayer): void {
    const target = this.#writeTarget(layer);
    const base = target === this.#base;
    if (base && this.#holdsValue(target.fields, recordId, field, value)) {
      return;
    }
    const existed = base && this.#exists(target, recordId);
    target.links.get(recordId)?.delete(field);
    ensureRecord(target.fields, recordId).set(field, value);
    this.#known.add(recordId);
    if (base) {
      this.#mark(recordId, existed);
    }
  }

  /** Writes a link (record id, record id array with optional null slots, or `null`) into `layer`. */
  setLink(
    recordId: RecordId,
    field: string,
    target: string | readonly (string | null)[] | null,
    layer: CacheLayer,
  ): void {
    const destination = this.#writeTarget(layer);
    const base = destination === this.#base;
    if (base && this.#holdsValue(destination.links, recordId, field, target)) {
      return;
    }
    const stored: string | (string | null)[] | null =
      typeof target === 'string' || target === null ? target : [...target];
    const existed = base && this.#exists(destination, recordId);
    destination.fields.get(recordId)?.delete(field);
    ensureRecord(destination.links, recordId).set(field, stored);
    this.#known.add(recordId);
    if (base) {
      this.#mark(recordId, existed);
    }
  }

  /** Deletes one field key from `layer` (both scalar and link tables) and returns whether it existed. */
  deleteField(recordId: RecordId, field: string, layer: CacheLayer): boolean {
    const target = this.#writeTarget(layer);
    const base = target === this.#base;
    const existed = base && this.#exists(target, recordId);
    const fieldMap = target.fields.get(recordId);
    const linkMap = target.links.get(recordId);
    const removedField = fieldMap?.delete(field) === true;
    const removedLink = linkMap?.delete(field) === true;
    if (!removedField && !removedLink) {
      return false;
    }
    if (fieldMap !== undefined && fieldMap.size === 0) {
      target.fields.delete(recordId);
    }
    if (linkMap !== undefined && linkMap.size === 0) {
      target.links.delete(recordId);
    }
    if (base) {
      this.#mark(recordId, existed);
    }
    return true;
  }

  /** Deletes a record in `layer`: its own writes go away and every lower layer is shadowed. */
  deleteRecord(recordId: RecordId, layer: CacheLayer): void {
    const target = this.#writeTarget(layer);
    const base = target === this.#base;
    if (base && !this.#exists(target, recordId) && target.deleted.has(recordId)) {
      return;
    }
    const existed = base && this.#exists(target, recordId);
    target.fields.delete(recordId);
    target.links.delete(recordId);
    target.deleted.add(recordId);
    this.#known.add(recordId);
    if (base) {
      this.#mark(recordId, existed);
    }
  }

  /** Marks records dirty without writing them (a caller that edited a base-layer map directly). */
  markDirty(recordIds: Iterable<RecordId>): void {
    for (const recordId of recordIds) {
      this.#mark(recordId, this.#exists(this.#base, recordId));
    }
  }

  /**
   * Drains the base layer's changes since the previous call, in the snapshot's own shape (§6.10).
   *
   * `{ full: true }` means the whole base layer was replaced (a hydrate or a reset) and the caller
   * has to re-serialize; any other change is a delta keyed by record id. Both the dirty set and the
   * full flag are cleared by this call, so one change is reported exactly once.
   */
  drainBaseChanges(): StorageChanges {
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
  get hasChanges(): boolean {
    return this.#full || this.#dirty.size > 0;
  }

  /** The flattened, layer-resolved field view used by reads and serialization (§6.1). */
  records(top?: CacheLayer): ReadonlyMap<RecordId, Readonly<Record<string, unknown>>> {
    return this.#flattenBoth(top).fields;
  }

  /** The flattened, layer-resolved link view. */
  links(
    top?: CacheLayer,
  ): ReadonlyMap<RecordId, Readonly<Record<string, string | (string | null)[] | null>>> {
    return this.#flattenBoth(top).links;
  }

  /** Every record id the storage has written, including ones shadowed by a layer delete. */
  knownRecords(): ReadonlySet<RecordId> {
    return this.#known;
  }

  /** Stops tracking a record: the GC's candidate universe drops it after an eviction. */
  forget(recordId: RecordId): void {
    this.#known.delete(recordId);
  }

  /**
   * Flattens both tables into plain, sorted, JSON-safe objects (§6.10).
   *
   * The two flattened views are built **once** and then walked: rebuilding them per record made this
   * O(n²) and the SSR surface unusable at a few thousand records (C4).
   */
  serialize(top?: CacheLayer): StorageSnapshot {
    if (top === this.#base || (top === undefined && this.layers.length === 1)) {
      const records: Record<RecordId, SerializedRecordFields> = {};
      const links: Record<RecordId, SerializedRecordLinks> = {};
      for (const id of sortedKeys(this.#base.fields)) {
        records[id] = sortedFields(this.#base.fields.get(id)!, this.#base.links.get(id));
      }
      for (const id of sortedKeys(this.#base.links)) {
        links[id] = sortedLinks(this.#base.links.get(id)!);
      }
      return { records, links };
    }
    const flattened = this.#flattenBoth(top);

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
  hydrate(snapshot: StorageSnapshot): void {
    const base = this.baseLayer();
    base.fields.clear();
    base.links.clear();
    base.deleted.clear();
    for (const [recordId, fields] of Object.entries(snapshot.records)) {
      const target = ensureRecord(base.fields, recordId);
      for (const [field, value] of Object.entries(fields)) {
        target.set(field, value);
      }
      this.#known.add(recordId);
    }
    for (const [recordId, links] of Object.entries(snapshot.links)) {
      const target = ensureRecord(base.links, recordId);
      for (const [field, value] of Object.entries(links)) {
        const stored: string | (string | null)[] | null =
          typeof value === 'string' || value === null ? value : [...value];
        target.set(field, stored);
      }
      this.#known.add(recordId);
    }
    this.#full = true;
    this.#dirty.clear();
    this.#existence.clear();
  }

  /**
   * Writes a snapshot into the base layer **without clearing it**: what the base layer already
   * holds wins, and the snapshot supplies only what it does not (§6.10 rule 4).
   *
   * This is what lets a fresh SSR payload outrank a device's older durable snapshot: the payload was
   * hydrated first, so its records are already here and the restore fills the gaps around them.
   *
   * The change is reported as a **full** one: records that entered the base layer from outside the
   * cache's own write path cannot be described as a delta of it, so a consumer that encodes a
   * snapshot incrementally has to re-serialize rather than guess which of them moved.
   */
  fillMissing(snapshot: StorageSnapshot): void {
    const base = this.#base;
    let wrote = false;
    for (const [recordId, fields] of Object.entries(snapshot.records)) {
      const target = ensureRecord(base.fields, recordId);
      for (const [field, value] of Object.entries(fields)) {
        target.set(field, value);
      }
      this.#known.add(recordId);
      wrote = true;
    }
    for (const [recordId, links] of Object.entries(snapshot.links)) {
      const target = ensureRecord(base.links, recordId);
      for (const [field, value] of Object.entries(links)) {
        const stored: string | (string | null)[] | null =
          typeof value === 'string' || value === null ? value : [...value];
        target.set(field, stored);
      }
      this.#known.add(recordId);
      wrote = true;
    }
    if (wrote) {
      this.#full = true;
      this.#dirty.clear();
      this.#existence.clear();
    }
  }

  /** `type name → record ids`, derived from the flattened view's `__typename` values (§6.1). */
  get typeIndex(): ReadonlyMap<string, ReadonlySet<RecordId>> {
    const index = new Map<string, Set<RecordId>>();
    for (const [recordId, fields] of this.records()) {
      const type = fields['__typename'];
      if (typeof type !== 'string') {
        continue;
      }
      let bucket = index.get(type);
      if (bucket === undefined) {
        bucket = new Set();
        index.set(type, bucket);
      }
      bucket.add(recordId);
    }
    return index;
  }

  /** Drops every layer back to a fresh base layer. */
  reset(): void {
    this.layers.length = 0;
    const base = emptyLayer(0, false);
    this.layers.push(base);
    this.#base = base;
    this.#nextLayerID = 1;
    this.#known.clear();
    this.#full = true;
    this.#dirty.clear();
    this.#existence.clear();
  }

  /** Appends a list operation to a layer's audit log (`CacheLayer.operations`). */
  recordOperation(layer: CacheLayer, operation: ListOperation): void {
    if (!this.isDetached(layer)) layer.operations.push(operation);
  }

  /**
   * The flattened view of both tables, built bottom-up so upper layers override lower ones. A field
   * appears in exactly one of them: writing it inline in a higher layer removes the link a lower
   * layer held (and vice versa), which is what keeps `serialize` from emitting a field twice.
   */
  #flattenBoth(top: CacheLayer | undefined): {
    readonly fields: Map<RecordId, Record<string, unknown>>;
    readonly links: Map<RecordId, Record<string, string | (string | null)[] | null>>;
  } {
    const stack =
      top === undefined ? this.layers.slice() : this.layers.slice(0, this.layers.indexOf(top) + 1);
    const fields = new Map<RecordId, Record<string, unknown>>();
    const links = new Map<RecordId, Record<string, string | (string | null)[] | null>>();

    for (const layer of stack) {
      for (const recordId of layer.deleted) {
        fields.delete(recordId);
        links.delete(recordId);
      }
      for (const [recordId, values] of layer.fields) {
        let target = fields.get(recordId);
        if (target === undefined) {
          target = {};
          fields.set(recordId, target);
        }
        const other = links.get(recordId);
        for (const [field, value] of values) {
          target[field] = value;
          if (other !== undefined) {
            delete other[field];
          }
        }
      }
      for (const [recordId, values] of layer.links) {
        let target = links.get(recordId);
        if (target === undefined) {
          target = {};
          links.set(recordId, target);
        }
        const other = fields.get(recordId);
        for (const [field, value] of values) {
          target[field] = value;
          if (other !== undefined) {
            delete other[field];
          }
        }
      }
    }
    return { fields, links };
  }

  /** The index of `layer`, refusing an out-of-order resolve or rollback (§6.2 LIFO). */
  #topmostIndex(layer: CacheLayer, action: string): number {
    const index = this.layers.indexOf(layer);
    if (index <= 0 || index !== this.layers.length - 1) {
      throw new Error(
        `Cannot ${action} layer ${layer.id}: optimistic layers are resolved in LIFO order and only the topmost layer may be ${action === 'resolve' ? 'resolved' : 'rolled back'}.`,
      );
    }
    return index;
  }

  /** Where a write lands: the layer itself, or the base layer when it was detached by a reset. */
  #writeTarget(layer: CacheLayer): CacheLayer {
    return this.isDetached(layer) ? this.baseLayer() : layer;
  }

  /** `true` when the base layer holds at least one field or link for `recordId` (§6.10 rule 6). */
  #exists(base: CacheLayer, recordId: RecordId): boolean {
    return base.fields.has(recordId) || base.links.has(recordId);
  }

  /**
   * `true` when `table` already holds exactly this value for the field.
   *
   * A field lives in one table of one layer, so an equal value in the same table means the write
   * cannot change a read or a snapshot. Values are JSON-safe by contract (§6.10), so the comparison
   * is structural for the arrays and inlined objects the writer produces.
   */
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

  /** Records one base-layer change, noting it when the record's existence flipped. */
  #mark(recordId: RecordId, existed: boolean): void {
    if (this.#full) return;
    this.#dirty.add(recordId);
    if (this.#exists(this.#base, recordId) !== existed) {
      this.#existence.add(recordId);
    }
  }

  /** One record's field entry in the snapshot shape, or `null` when the base layer holds none. */
  #recordEntry(recordId: RecordId): SerializedRecordFields | null {
    const fields = this.#base.fields.get(recordId);
    return fields === undefined ? null : sortedFields(fields);
  }

  /** One record's link entry in the snapshot shape, or `null` when the base layer holds none. */
  #linkEntry(recordId: RecordId): SerializedRecordLinks | null {
    const links = this.#base.links.get(recordId);
    return links === undefined ? null : sortedLinks(links);
  }
}

/** Drops an independent speculative overlay whose confirmation writes directly to the base. */
export function discardOverlay(storage: InMemoryStorage, layer: CacheLayer): Set<RecordId> {
  const touched = new Set([...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted]);
  const index = storage.layers.indexOf(layer);
  if (index > 0) {
    storage.layers.splice(index, 1);
    for (const id of touched) {
      if (!storage.hasRecord(id)) storage.forget(id);
    }
  }
  return touched;
}

/** A fresh layer with its own tables; `operations` is the mutable array the audit log appends to. */
function emptyLayer(id: number, optimistic: boolean): CacheLayer {
  const operations: ListOperation[] = [];
  return {
    id,
    optimistic,
    fields: new Map(),
    links: new Map(),
    deleted: new Set(),
    operations,
  };
}

function ensureRecord<T>(table: Map<string, Map<string, T>>, recordId: RecordId): Map<string, T> {
  let bucket = table.get(recordId);
  if (bucket === undefined) {
    bucket = new Map();
    table.set(recordId, bucket);
  }
  return bucket;
}

/** A map's keys in canonical order, so serialization is deterministic. */
function sortedKeys<T>(map: ReadonlyMap<string, T>): string[] {
  return [...map.keys()].toSorted();
}

/** The snapshot shape of one record's fields: keys sorted, values verbatim. */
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

/** The snapshot shape of one record's links: keys sorted, a missing value spelled `null`. */
function sortedLinks(
  links: ReadonlyMap<string, string | (string | null)[] | null>,
): SerializedRecordLinks {
  const sorted: Record<string, string | readonly (string | null)[] | null> = {};
  for (const field of sortedKeys(links)) {
    sorted[field] = links.get(field) ?? null;
  }
  return sorted;
}

/**
 * Structural equality for the JSON-safe values the cache holds: scalars, link arrays and the
 * inlined embedded objects a selection produces.
 *
 * The comparison is what makes an identical write a no-op, so it must not report `false` for equal
 * values; reporting `true` for unequal ones would drop a real write, so object key order is compared
 * by key set and value, never by order. A cycle cannot occur: every value in the cache came from a
 * JSON response or a hydration payload.
 */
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

/** `true` when the value is a plain object, the only shape an inlined embedded selection has. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** `true` when a resolved value is a link target rather than a scalar or an inlined object. */
export function isLinkTarget(value: unknown): value is string | readonly (string | null)[] | null {
  return (
    typeof value === 'string' ||
    value === null ||
    (Array.isArray(value) && value.every((entry) => entry === null || typeof entry === 'string'))
  );
}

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

function isPendingLinkField(field: string): boolean {
  return (
    field === LIST_PENDING_FIRST_FIELD ||
    field === LIST_PENDING_LAST_FIELD ||
    field === LIST_PENDING_DROPPED_FIRST_FIELD ||
    field === LIST_PENDING_DROPPED_LAST_FIELD
  );
}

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

function mergePendingListLinks(
  below: Map<string, string | (string | null)[] | null>,
  upper: Map<string, string | (string | null)[] | null>,
  belowIsBase: boolean,
): void {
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
}
