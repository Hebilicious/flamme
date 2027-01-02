/**
 * Lean layered record store (`CoreStorage`, §6.1, §6.2) without snapshot serialization,
 * incremental change draining, or `@list` pending-boundary link merging.
 *
 * `InMemoryStorage` (`./storage.js`) extends `CoreStorage` with full snapshot/delta methods and
 * list-pending link merging for direct callers and snapshot-enabled caches.
 */
import type { ListOperation, RecordId } from '../artifact.js';
import type { CacheLayer, StorageSnapshot } from '../cache.js';
import type { SerializedRecordFields, SerializedRecordLinks } from '../serialize.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };
type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };
const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** The joint resolution of one field: found or not, from the link table or the field table. */
export interface ResolvedField {
  readonly found: boolean;
  readonly link: boolean;
  readonly value: unknown;
  /** `true` when the resolution came from (or was shadowed by) an optimistic overlay above layer 0. */
  readonly optimistic?: boolean;
}

/** The base layer's changes since the previous drain, in the snapshot's own shape (§6.10). */
export type StorageChanges =
  | { readonly full: true }
  | {
      readonly full: false;
      readonly records: ReadonlyMap<RecordId, SerializedRecordFields | null>;
      readonly links: ReadonlyMap<RecordId, SerializedRecordLinks | null>;
      readonly existence: ReadonlySet<RecordId>;
    };

const NOT_FOUND: ResolvedField = { found: false, link: false, value: undefined };

declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_SNAPSHOT: boolean = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;

/** Optional hook invoked when merging an upper `List:*` link table into a lower layer. */
export type MergeListLinksHook = (
  below: Map<string, string | (string | null)[] | null>,
  upper: Map<string, string | (string | null)[] | null>,
  belowIsBase: boolean,
) => boolean;

const storageLayerHooks = new WeakMap<
  CoreStorage,
  { readonly knownSet: Set<RecordId>; readonly mergeListLinksHook: MergeListLinksHook | undefined }
>();

/** Minimal layered record storage used by modular caches without snapshot serialization. */
export class CoreStorage {
  /** The layer stack, bottom-first. Layer 0 is never removed. */
  readonly layers: CacheLayer[] = [];

  protected baseRef: CacheLayer;
  protected readonly knownSet = new Set<RecordId>();
  protected nextLayerID = 1;
  protected mergeListLinksHook: MergeListLinksHook | undefined;

  constructor(mergeListLinks?: MergeListLinksHook) {
    const base = emptyLayer(0, false);
    this.layers.push(base);
    this.baseRef = base;
    this.mergeListLinksHook = mergeListLinks;
    if (CAP_OPTIMISTIC_LAYERS) {
      storageLayerHooks.set(this, { knownSet: this.knownSet, mergeListLinksHook: mergeListLinks });
    }
  }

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
    if (!CAP_OPTIMISTIC_LAYERS) {
      return this.baseRef;
    }
    const layer = emptyLayer(this.nextLayerID++, optimistic);
    this.layers.push(layer);
    return layer;
  }

  /** Merges an optimistic layer into the layer below and splices it out (LIFO, §6.2). */
  declare resolveLayer: (layer: CacheLayer) => void;

  /** Merges a confirmed non-topmost optimistic layer directly into the base layer. */
  declare resolveLayerToBase: (layer: CacheLayer) => Set<RecordId>;

  declare protected mergeLayerInto: (layer: CacheLayer, below: CacheLayer, index: number) => void;

  /** Drops a layer without merging it (a rollback), refusing anything but the topmost layer. */
  declare removeLayer: (layer: CacheLayer) => void;

  /** `true` when `layer` is no longer part of the stack. */
  isDetached(layer: CacheLayer): boolean {
    return !CAP_OPTIMISTIC_LAYERS ? layer !== this.baseRef : !this.layers.includes(layer);
  }

  /** Resolves one field across the stack, checking both tables layer by layer. */
  resolve(recordId: RecordId, field: string, top?: CacheLayer): ResolvedField {
    if (!CAP_OPTIMISTIC_LAYERS) {
      const link = this.baseRef.links.get(recordId);
      if (link?.has(field) === true) {
        return { found: true, link: true, value: link.get(field) };
      }
      const values = this.baseRef.fields.get(recordId);
      if (values?.has(field) === true) {
        return { found: true, link: false, value: values.get(field) };
      }
      return NOT_FOUND;
    }
    for (let index = this.#layerIndex(top); index >= 0; index -= 1) {
      const layer = this.layers[index]!;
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
    if (!CAP_OPTIMISTIC_LAYERS || this.layers.length <= 1) {
      return false;
    }
    for (let index = this.#layerIndex(top); index > 0; index -= 1) {
      const layer = this.layers[index]!;
      if (
        layer.optimistic &&
        (layer.fields.has(recordId) || layer.links.has(recordId) || layer.deleted.has(recordId))
      ) {
        return true;
      }
    }
    return false;
  }

  /** The field table's value for a record/field, or `undefined`. */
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
    return resolved.found && resolved.link && isLinkTarget(resolved.value) ? resolved.value : null;
  }

  /** `true` when the field is present in either table and not hidden by a delete. */
  has(recordId: RecordId, field: string, top?: CacheLayer): boolean {
    if (!CAP_OPTIMISTIC_LAYERS) {
      return (
        this.baseRef.fields.get(recordId)?.has(field) === true ||
        this.baseRef.links.get(recordId)?.has(field) === true
      );
    }
    for (let index = this.#layerIndex(top); index >= 0; index -= 1) {
      const layer = this.layers[index]!;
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
    if (!CAP_OPTIMISTIC_LAYERS) {
      return this.baseRef.fields.has(recordId) || this.baseRef.links.has(recordId);
    }
    for (let index = this.#layerIndex(top); index >= 0; index -= 1) {
      const layer = this.layers[index]!;
      if (layer.fields.has(recordId) || layer.links.has(recordId)) {
        return true;
      }
      if (layer.deleted.has(recordId)) {
        return false;
      }
    }
    return false;
  }

  #layerIndex(top?: CacheLayer): number {
    return top === undefined ? this.layers.length - 1 : this.layers.indexOf(top);
  }

  /** Writes a scalar or an inlined embedded value into `layer`. */
  set(recordId: RecordId, field: string, value: unknown, layer: CacheLayer): void {
    const target = this.writeTarget(layer);
    const base = CAP_SNAPSHOT && target === this.baseRef;
    if (base && this.beforeBaseWrite(recordId, field, value, false)) {
      return;
    }
    const existed = base && this.existsInBase(recordId);
    target.links.get(recordId)?.delete(field);
    ensureRecord(target.fields, recordId).set(field, value);
    this.knownSet.add(recordId);
    if (base) {
      this.afterBaseWrite(recordId, existed);
    }
  }

  /** Writes a link into `layer`. */
  setLink(
    recordId: RecordId,
    field: string,
    target: string | readonly (string | null)[] | null,
    layer: CacheLayer,
  ): void {
    const destination = this.writeTarget(layer);
    const base = CAP_SNAPSHOT && destination === this.baseRef;
    if (base && this.beforeBaseWrite(recordId, field, target, true)) {
      return;
    }
    const stored: string | (string | null)[] | null =
      typeof target === 'string' || target === null ? target : [...target];
    const existed = base && this.existsInBase(recordId);
    destination.fields.get(recordId)?.delete(field);
    ensureRecord(destination.links, recordId).set(field, stored);
    this.knownSet.add(recordId);
    if (base) {
      this.afterBaseWrite(recordId, existed);
    }
  }

  /** Deletes one field key from `layer` and returns whether it existed. */
  deleteField(recordId: RecordId, field: string, layer: CacheLayer): boolean {
    const target = this.writeTarget(layer);
    const base = CAP_SNAPSHOT && target === this.baseRef;
    const existed = base && this.existsInBase(recordId);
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
      this.afterBaseWrite(recordId, existed);
    }
    return true;
  }

  /** Deletes a record in `layer`: its own writes go away and every lower layer is shadowed. */
  deleteRecord(recordId: RecordId, layer: CacheLayer): void {
    const target = this.writeTarget(layer);
    const base = CAP_SNAPSHOT && target === this.baseRef;
    if (base && !this.existsInBase(recordId) && target.deleted.has(recordId)) {
      return;
    }
    const existed = base && this.existsInBase(recordId);
    target.fields.delete(recordId);
    target.links.delete(recordId);
    target.deleted.add(recordId);
    this.knownSet.add(recordId);
    if (base) {
      this.afterBaseWrite(recordId, existed);
    }
  }

  /** Every record id the storage has written, including ones shadowed by a layer delete. */
  knownRecords(): ReadonlySet<RecordId> {
    return this.knownSet;
  }

  /** Stops tracking a record: the GC's candidate universe drops it after an eviction. */
  forget(recordId: RecordId): void {
    this.knownSet.delete(recordId);
  }

  /** `type name → record ids`, derived from the flattened view's `__typename` values (§6.1). */
  get typeIndex(): ReadonlyMap<string, ReadonlySet<RecordId>> {
    const index = new Map<string, Set<RecordId>>();
    const add = (recordId: RecordId, type: unknown): void => {
      if (typeof type !== 'string') {
        return;
      }
      let bucket = index.get(type);
      if (bucket === undefined) {
        bucket = new Set();
        index.set(type, bucket);
      }
      bucket.add(recordId);
    };
    if (!CAP_OPTIMISTIC_LAYERS || this.layers.length === 1) {
      for (const [recordId, fields] of this.baseRef.fields) {
        add(recordId, fields.get('__typename'));
      }
      return index;
    }
    for (const recordId of this.knownSet) {
      add(recordId, this.get(recordId, '__typename'));
    }
    return index;
  }

  /** Drops every layer back to a fresh base layer. */
  reset(): void {
    this.layers.length = 0;
    const base = emptyLayer(0, false);
    this.layers.push(base);
    this.baseRef = base;
    this.nextLayerID = 1;
    this.knownSet.clear();
    if (CAP_SNAPSHOT) {
      this.onReset();
    }
  }

  beforeBaseWrite(_recordId: RecordId, _field: string, _value: unknown, _isLink: boolean): boolean {
    return false;
  }

  afterBaseWrite(_recordId: RecordId, _existed: boolean): void {}

  onReset(): void {}

  existsInBase(recordId: RecordId): boolean {
    return this.baseRef.fields.has(recordId) || this.baseRef.links.has(recordId);
  }

  captureBeforeMerge(_layer: CacheLayer): Map<RecordId, boolean> | null {
    return null;
  }

  declare markDirty: (recordIds: Iterable<RecordId>) => void;

  drainBaseChanges(): StorageChanges {
    return { full: true };
  }

  get hasChanges(): boolean {
    return false;
  }

  declare records: (top?: CacheLayer) => ReadonlyMap<RecordId, Readonly<Record<string, unknown>>>;

  declare links: (
    top?: CacheLayer,
  ) => ReadonlyMap<RecordId, Readonly<Record<string, string | (string | null)[] | null>>>;

  serialize(_top?: CacheLayer): StorageSnapshot {
    throw new Error('snapshot');
  }

  hydrate(_snapshot: StorageSnapshot): void {
    throw new Error('snapshot');
  }

  fillMissing(_snapshot: StorageSnapshot): void {
    throw new Error('snapshot');
  }

  declare recordOperation: (layer: CacheLayer, operation: ListOperation) => void;

  declare flattenBoth: (top: CacheLayer | undefined) => {
    readonly fields: Map<RecordId, Record<string, unknown>>;
    readonly links: Map<RecordId, Record<string, string | (string | null)[] | null>>;
  };

  declare protected topmostIndex: (layer: CacheLayer, action: string) => number;

  protected writeTarget(layer: CacheLayer): CacheLayer {
    return !CAP_OPTIMISTIC_LAYERS || this.isDetached(layer) ? this.baseRef : layer;
  }
}

if (CAP_OPTIMISTIC_LAYERS) {
  Object.assign(CoreStorage.prototype, {
    resolveLayer(this: CoreStorage, layer: CacheLayer): void {
      if (this.isDetached(layer)) {
        return;
      }
      const index = topmostIndexOf(this, layer, 'resolve');
      const below = this.layers[index - 1];
      if (below === undefined) {
        throw new Error(`layer ${layer.id} cannot be resolved: there is no layer below it`);
      }
      mergeLayerIntoOf(this, layer, below, index);
    },
    resolveLayerToBase(this: CoreStorage, layer: CacheLayer): Set<RecordId> {
      const touched = new Set([...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted]);
      const index = this.layers.indexOf(layer);
      if (index <= 0) {
        return touched;
      }
      mergeLayerIntoOf(this, layer, this.baseLayer(), index);
      return touched;
    },
    mergeLayerInto(this: CoreStorage, layer: CacheLayer, below: CacheLayer, index: number): void {
      mergeLayerIntoOf(this, layer, below, index);
    },
    removeLayer(this: CoreStorage, layer: CacheLayer): void {
      if (this.isDetached(layer)) {
        return;
      }
      topmostIndexOf(this, layer, 'roll back');
      discardOverlay(this, layer);
    },
    topmostIndex(this: CoreStorage, layer: CacheLayer, action: string): number {
      return topmostIndexOf(this, layer, action);
    },
  });
}

if (CAP_LISTS) {
  CoreStorage.prototype.recordOperation = function (
    this: CoreStorage,
    layer: CacheLayer,
    operation: ListOperation,
  ): void {
    if (!this.isDetached(layer)) {
      layer.operations.push(operation);
    }
  };
}

if (DEV || CAP_SNAPSHOT) {
  Object.assign(CoreStorage.prototype, {
    markDirty(this: CoreStorage, recordIds: Iterable<RecordId>): void {
      for (const recordId of recordIds) {
        this.afterBaseWrite(recordId, this.existsInBase(recordId));
      }
    },
    records(
      this: CoreStorage,
      top?: CacheLayer,
    ): ReadonlyMap<RecordId, Readonly<Record<string, unknown>>> {
      return this.flattenBoth(top).fields;
    },
    links(
      this: CoreStorage,
      top?: CacheLayer,
    ): ReadonlyMap<RecordId, Readonly<Record<string, string | (string | null)[] | null>>> {
      return this.flattenBoth(top).links;
    },
    flattenBoth(
      this: CoreStorage,
      top: CacheLayer | undefined,
    ): {
      readonly fields: Map<RecordId, Record<string, unknown>>;
      readonly links: Map<RecordId, Record<string, string | (string | null)[] | null>>;
    } {
      const fields = new Map<RecordId, Record<string, unknown>>();
      const links = new Map<RecordId, Record<string, string | (string | null)[] | null>>();
      const stack =
        top === undefined
          ? this.layers.slice()
          : this.layers.slice(0, this.layers.indexOf(top) + 1);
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
    },
  });
}

function topmostIndexOf(storage: CoreStorage, layer: CacheLayer, action: string): number {
  const index = storage.layers.indexOf(layer);
  if (index <= 0 || index !== storage.layers.length - 1) {
    throw new Error(
      `Cannot ${action} layer ${layer.id}: optimistic layers are resolved in LIFO order and only the topmost layer may be ${action === 'resolve' ? 'resolved' : 'rolled back'}.`,
    );
  }
  return index;
}

function mergeLayerIntoOf(
  storage: CoreStorage,
  layer: CacheLayer,
  below: CacheLayer,
  index: number,
): void {
  const base = CAP_SNAPSHOT && below === storage.baseLayer();
  const before = base ? storage.captureBeforeMerge(layer) : null;
  const hooks = storageLayerHooks.get(storage);
  const known = hooks?.knownSet;
  const hook = hooks?.mergeListLinksHook;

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
    known?.add(recordId);
  }
  for (const [recordId, links] of layer.links) {
    const target = ensureRecord(below.links, recordId);
    const handledPending =
      CAP_LISTS &&
      hook !== undefined &&
      recordId.startsWith('List:') &&
      hook(target, links, below === storage.baseLayer());
    for (const [field, value] of links) {
      if (CAP_LISTS && handledPending && isPendingListFieldName(field)) {
        continue;
      }
      target.set(field, value);
    }
    known?.add(recordId);
  }
  if (CAP_LISTS) {
    for (const operation of layer.operations) {
      below.operations.push(operation);
    }
  }

  storage.layers.splice(index, 1);
  if (CAP_SNAPSHOT && before !== null) {
    for (const [recordId, existed] of before) {
      storage.afterBaseWrite(recordId, existed);
    }
  }
}

/** Drops an independent speculative overlay whose confirmation writes directly to the base. */
export function discardOverlay(storage: CoreStorage, layer: CacheLayer): Set<RecordId> {
  const touched = new Set([...layer.fields.keys(), ...layer.links.keys(), ...layer.deleted]);
  const index = storage.layers.indexOf(layer);
  if (index > 0) {
    storage.layers.splice(index, 1);
    for (const id of touched) {
      if (!storage.hasRecord(id)) {
        storage.forget(id);
      }
    }
  }
  return touched;
}

/** Ensures a per-record table bucket exists in `table`. */
export function ensureRecord<T>(
  table: Map<string, Map<string, T>>,
  recordId: RecordId,
): Map<string, T> {
  let bucket = table.get(recordId);
  if (bucket === undefined) {
    bucket = new Map();
    table.set(recordId, bucket);
  }
  return bucket;
}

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

function isPendingListFieldName(field: string): boolean {
  return (
    field === 'pendingFirst' ||
    field === 'pendingLast' ||
    field === 'pendingDroppedFirst' ||
    field === 'pendingDroppedLast'
  );
}

/** `true` when a resolved value is a link target rather than a scalar or an inlined object. */
export function isLinkTarget(value: unknown): value is string | readonly (string | null)[] | null {
  return (
    typeof value === 'string' ||
    value === null ||
    (Array.isArray(value) && value.every((entry) => entry === null || typeof entry === 'string'))
  );
}
