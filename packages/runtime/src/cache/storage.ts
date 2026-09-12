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

/** The joint resolution of one field: found or not, from the link table or the field table. */
export interface ResolvedField {
  readonly found: boolean;
  readonly link: boolean;
  readonly value: unknown;
}

const NOT_FOUND: ResolvedField = { found: false, link: false, value: undefined };

/** Layer 0 is the base; every optimistic layer sits above it (§6.1). */
export class InMemoryStorage {
  /** The layer stack, bottom-first. Layer 0 is never removed. */
  readonly layers: CacheLayer[] = [];

  constructor() {
    const base = emptyLayer(0, false);
    this.layers.push(base);
    this.#operations.set(base.id, base.operations);
  }

  /** Every record id this storage has ever written, used as the GC's candidate universe. */
  readonly #known = new Set<RecordId>();

  /** `layer.id` → that layer's append-only operation log (the same array the layer exposes). */
  readonly #operations = new Map<number, ListOperation[]>();

  // the base layer's log is registered in the constructor, before any other layer exists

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
    const operations: ListOperation[] = [];
    const layer: CacheLayer = {
      id: this.#nextLayerID,
      optimistic,
      fields: new Map(),
      links: new Map(),
      deleted: new Set(),
      operations,
    };
    this.#nextLayerID += 1;
    this.#operations.set(layer.id, operations);
    this.layers.push(layer);
    return layer;
  }

  /** Merges an optimistic layer into the layer below and splices it out (LIFO, §6.2). */
  resolveLayer(layer: CacheLayer): void {
    const index = this.#topmostIndex(layer, 'resolve');
    const below = this.layers[index - 1];
    if (below === undefined) {
      throw new Error(`layer ${layer.id} cannot be resolved: there is no layer below it`);
    }

    // deletions first: a layer's `deleted` set hides the layers below it, never its own writes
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
      for (const [field, value] of links) {
        target.set(field, value);
      }
      this.#known.add(recordId);
    }
    for (const recordId of layer.fields.keys()) {
      this.#known.add(recordId);
    }
    const merged = this.#operations.get(layer.id);
    const target = this.#operations.get(below.id);
    if (merged !== undefined && target !== undefined) {
      target.push(...merged);
    }

    this.layers.splice(index, 1);
  }

  /** Drops a layer without merging it (a rollback), refusing anything but the topmost layer. */
  removeLayer(layer: CacheLayer): void {
    const index = this.#topmostIndex(layer, 'roll back');
    this.#operations.delete(layer.id);
    this.layers.splice(index, 1);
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
      const link = layer.links.get(recordId);
      if (link?.has(field) === true) {
        return { found: true, link: true, value: link.get(field) };
      }
      const values = layer.fields.get(recordId);
      if (values?.has(field) === true) {
        return { found: true, link: false, value: values.get(field) };
      }
      if (layer.deleted.has(recordId)) {
        return NOT_FOUND;
      }
    }
    return NOT_FOUND;
  }

  /** The field table's value for a record/field, or `undefined` (links are read with `getLink`). */
  get(recordId: RecordId, field: string, top?: CacheLayer): unknown {
    const resolved = this.resolve(recordId, field, top);
    return resolved.found && !resolved.link ? resolved.value : undefined;
  }

  /** The link table's value for a record/field, or `null` when the field is not a link. */
  getLink(recordId: RecordId, field: string, top?: CacheLayer): string | readonly string[] | null {
    const resolved = this.resolve(recordId, field, top);
    if (!resolved.found || !resolved.link) {
      return null;
    }
    return isLinkTarget(resolved.value) ? resolved.value : null;
  }

  /** `true` when the field is present in either table and not hidden by a delete. */
  has(recordId: RecordId, field: string, top?: CacheLayer): boolean {
    return this.resolve(recordId, field, top).found;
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
    // a field has exactly one value per layer: writing it inline drops any link the same layer held
    layer.links.get(recordId)?.delete(field);
    ensureRecord(layer.fields, recordId).set(field, value);
    this.#known.add(recordId);
  }

  /** Writes a link (record id, record id array, or `null`) into `layer`. */
  setLink(
    recordId: RecordId,
    field: string,
    target: string | readonly string[] | null,
    layer: CacheLayer,
  ): void {
    // the array is copied so the caller's array is never aliased into the cache (which would make a
    // later in-place edit invisible to the copy-on-write rules of §6.5)
    const stored: string | string[] | null = typeof target === 'string' || target === null ? target : [...target];
    // a field has exactly one value per layer: writing it as a link drops any inline value
    layer.fields.get(recordId)?.delete(field);
    ensureRecord(layer.links, recordId).set(field, stored);
    this.#known.add(recordId);
  }

  /** Deletes a record in `layer`: its own writes go away and every lower layer is shadowed. */
  deleteRecord(recordId: RecordId, layer: CacheLayer): void {
    layer.fields.delete(recordId);
    layer.links.delete(recordId);
    layer.deleted.add(recordId);
    this.#known.add(recordId);
  }

  /** The flattened, layer-resolved field view used by reads and serialization (§6.1). */
  records(top?: CacheLayer): ReadonlyMap<RecordId, Readonly<Record<string, unknown>>> {
    return this.#flattenBoth(top).fields;
  }

  /** The flattened, layer-resolved link view. */
  links(
    top?: CacheLayer,
  ): ReadonlyMap<RecordId, Readonly<Record<string, string | string[] | null>>> {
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

  /** Flattens both tables into plain, sorted, JSON-safe objects (§6.10). */
  serialize(top?: CacheLayer): StorageSnapshot {
    const records: Record<RecordId, Record<string, unknown>> = {};
    for (const recordId of sortedKeys(this.records(top))) {
      const fields = this.records(top).get(recordId) ?? {};
      const sorted: Record<string, unknown> = {};
      for (const field of Object.keys(fields).toSorted()) {
        sorted[field] = fields[field];
      }
      records[recordId] = sorted;
    }

    const links: Record<RecordId, Record<string, string | readonly string[] | null>> = {};
    for (const recordId of sortedKeys(this.links(top))) {
      const fields = this.links(top).get(recordId) ?? {};
      const sorted: Record<string, string | readonly string[] | null> = {};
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
        const stored: string | string[] | null =
          typeof value === 'string' || value === null ? value : [...value];
        target.set(field, stored);
      }
      this.#known.add(recordId);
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
    this.layers.push(emptyLayer(0, false));
    this.#operations.clear();
    this.#nextLayerID = 1;
    this.#known.clear();
  }

  /** Appends a list operation to a layer's audit log (`CacheLayer.operations`). */
  recordOperation(layer: CacheLayer, operation: ListOperation): void {
    this.#operations.get(layer.id)?.push(operation);
  }

  /**
   * The flattened view of both tables, built bottom-up so upper layers override lower ones. A field
   * appears in exactly one of them: writing it inline in a higher layer removes the link a lower
   * layer held (and vice versa), which is what keeps `serialize` from emitting a field twice.
   */
  #flattenBoth(top: CacheLayer | undefined): {
    readonly fields: Map<RecordId, Record<string, unknown>>;
    readonly links: Map<RecordId, Record<string, string | string[] | null>>;
  } {
    const stack =
      top === undefined ? this.layers.slice() : this.layers.slice(0, this.layers.indexOf(top) + 1);
    const fields = new Map<RecordId, Record<string, unknown>>();
    const links = new Map<RecordId, Record<string, string | string[] | null>>();

    for (const layer of stack) {
      for (const recordId of layer.deleted) {
        fields.delete(recordId);
        links.delete(recordId);
        // a layer's own writes for a deleted record are applied below, so a delete followed by a
        // write in the same layer exposes exactly the written fields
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
}

/** A fresh layer with its own tables; `operations` is the mutable array the audit log appends to. */
function emptyLayer(id: number, optimistic: boolean): CacheLayer & { readonly operations: ListOperation[] } {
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

/** `true` when a resolved value is a link target rather than a scalar or an inlined object. */
function isLinkTarget(value: unknown): value is string | readonly string[] | null {
  return (
    typeof value === 'string' ||
    value === null ||
    (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
  );
}
