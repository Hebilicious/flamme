/**
 * The list manager (§6.7).
 *
 * A `@list(name:)` field's membership is an ordered id array stored as a link array under the
 * synthetic record `List:<name>`, keyed by one synthetic field. That choice is what makes every
 * list operation layer-scoped for free: an optimistic toggle writes the new array into the
 * mutation's layer, so rolling the layer back restores the previous array without an undo log, and
 * serialization reads the same table the reads do.
 */
import type {
  FieldSpec,
  ListOperation,
  ListSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { CacheLayer, ListHandle, ListSnapshot } from '../cache.js';
import { UnknownListError } from '../errors.js';
import type { FieldRef } from './internal.js';
import type { InMemoryStorage } from './storage.js';

/** The synthetic record prefix: `List:FavoriteSpecies` (§6.7). */
const LIST_PREFIX = 'List:';

/** The synthetic field the membership array lives under on `List:<name>`. */
export const LIST_IDS_FIELD = 'ids';

/** The record id of a named list. */
export function listRecordId(name: string): RecordId {
  return `${LIST_PREFIX}${name}`;
}

/**
 * The `ListSpec` a selection declares for a list name, or `null` when nothing declares it.
 *
 * The compiler emits `@list(name:)` on the field that declares the list, so a mutation whose
 * payload carries an operation for that list also carries the registration. Both `writeSelection`
 * (a query seeding membership) and `applyOperations` (a mutation operation arriving before the
 * list's own query) register through this lookup, so an early click can never be dropped for a
 * registration that only the *other* document happens to hold (`review-slice34-adversarial.md` M2).
 */
export function listSpecFor(selection: SubscriptionSelection, name: string): ListSpec | null {
  for (const field of Object.values(selection.fields ?? {})) {
    if (field.list?.name === name) {
      return field.list;
    }
    if (field.selection === undefined) {
      continue;
    }
    const nested = listSpecFor(field.selection, name);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

/** Callbacks the cache supplies so a list write participates in invalidation and GC. */
export interface ListManagerOptions {
  /** `(recordId, field)` pairs whose data changed, for the dirty set (§6.12 rule 5). */
  readonly onChange?: (refs: readonly FieldRef[]) => void;
  /** Records removed from the cache entirely, which dirties every key touching them (rule 3). */
  readonly onRecordsChanged?: (recordIds: readonly RecordId[]) => void;
  /**
   * A connection gained a member: synthesize the edge Houdini writes so `edges` reflects a
   * local insert before any refetch (§6.7, `cache/lists.ts:310-362`).
   */
  readonly onConnectionInsert?: (info: ConnectionInsert) => void;
  /** A connection lost a member: drop the edge that pointed at it. */
  readonly onConnectionRemove?: (info: ConnectionRemove) => void;
}

/**
 * Where a named connection lives: the record holding the field, the connection record itself, and
 * the field spec whose `edges` selection an insert has to satisfy.
 *
 * Houdini keeps one list instance per `(name, parent record)`; Flamme keeps one membership array per
 * name, so the site of the last write of that name is what an insert targets (the same single-parent
 * simplification `List:<name>` already makes).
 */
export interface ConnectionSite {
  readonly name: string;
  /** The record holding the connection field (`_ROOT_` for a root field). */
  readonly parentId: RecordId;
  /** The connection field's evaluated cache key. */
  readonly fieldKey: string;
  /** The connection's own record. */
  readonly connectionId: RecordId;
  /** The connection field's spec, which carries the `edges`/`node` selection. */
  readonly field: FieldSpec;
  /** The variables the connection was written with, for evaluating nested keys. */
  readonly variables: Variables;
}

/** One connection insert. */
export interface ConnectionInsert {
  readonly site: ConnectionSite;
  readonly nodeId: RecordId;
  readonly position: 'first' | 'last';
  readonly layer: CacheLayer;
}

/** One connection removal. */
export interface ConnectionRemove {
  readonly site: ConnectionSite;
  readonly nodeId: RecordId;
  readonly layer: CacheLayer;
}

/** Named ordered id lists with six layer-scoped operations. */
export class ListManager {
  readonly #storage: InMemoryStorage;
  readonly #onChange: ((refs: readonly FieldRef[]) => void) | undefined;
  readonly #onRecordsChanged: ((recordIds: readonly RecordId[]) => void) | undefined;
  readonly #onConnectionInsert: ((info: ConnectionInsert) => void) | undefined;
  readonly #onConnectionRemove: ((info: ConnectionRemove) => void) | undefined;
  readonly #lists = new Map<string, ListSpec>();
  /** Where each named connection was last written, so an insert can synthesize an edge. */
  readonly #sites = new Map<string, ConnectionSite>();

  constructor(storage: InMemoryStorage, options: ListManagerOptions = {}) {
    this.#storage = storage;
    this.#onChange = options.onChange;
    this.#onRecordsChanged = options.onRecordsChanged;
    this.#onConnectionInsert = options.onConnectionInsert;
    this.#onConnectionRemove = options.onConnectionRemove;
  }

  /** Remembers where a named connection's field and record live (`writeField`, §6.7). */
  rememberConnection(site: ConnectionSite): void {
    this.#sites.set(site.name, site);
  }

  /** Registers a list by name; the first registration's element type wins (FLM1012 is a build error). */
  register(name: string, spec: ListSpec): void {
    const existing = this.#lists.get(name);
    if (existing !== undefined && existing.type !== spec.type) {
      return;
    }
    this.#lists.set(name, spec);
  }

  /** `true` when a list with this name is registered. */
  has(name: string): boolean {
    return this.#lists.has(name);
  }

  /** The registration for a list, or `null`. */
  spec(name: string): ListSpec | null {
    return this.#lists.get(name) ?? null;
  }

  /** The imperative handle for a registered list; an unknown name is FLM4003. */
  list(name: string): ListHandle {
    const spec = this.#lists.get(name);
    if (spec === undefined) {
      throw new UnknownListError(
        `Unknown list "${name}": no @list(name: "${name}") field has been written or registered.`,
        name,
        { hint: `check the @list(name:) spelling, or write the field that declares it first` },
      );
    }

    return {
      name,
      type: spec.type,
      connection: spec.connection,
      insert: (recordId, position, options) => {
        const layer = layerOf(this.#storage, options);
        this.#write(name, insertAt(this.ids(name), recordId, position), layer);
        this.#onInsert(spec, recordId, position, layer);
      },
      remove: (recordId, options) => {
        const layer = layerOf(this.#storage, options);
        this.#write(name, this.ids(name).filter((id) => id !== recordId), layer);
        this.#onRemove(spec, recordId, layer);
      },
      toggle: (recordId, options) => {
        const ids = this.ids(name);
        const layer = layerOf(this.#storage, options);
        const present = ids.includes(recordId);
        this.#write(
          name,
          present ? ids.filter((id) => id !== recordId) : [...ids, recordId],
          layer,
        );
        if (present) {
          this.#onRemove(spec, recordId, layer);
        } else {
          this.#onInsert(spec, recordId, 'last', layer);
        }
      },
      upsert: (recordId, position, options) => {
        const ids = this.ids(name);
        const layer = layerOf(this.#storage, options);
        if (ids.includes(recordId)) {
          // already a member: Houdini writes the node's fields and touches no edge
          return;
        }
        this.#write(name, insertAt(ids, recordId, position), layer);
        this.#onInsert(spec, recordId, position, layer);
      },
      delete: (recordId, options) => {
        const layer = layerOf(this.#storage, options);
        this.#write(name, this.ids(name).filter((id) => id !== recordId), layer);
        this.#storage.deleteRecord(recordId, layer);
        this.#onRemove(spec, recordId, layer);
        this.#onRecordsChanged?.([recordId, listRecordId(name)]);
      },
      modify: (recordId, fields, options) => {
        const layer = layerOf(this.#storage, options);
        const refs: FieldRef[] = [];
        for (const [field, value] of Object.entries(fields)) {
          this.#storage.set(recordId, field, value, layer);
          refs.push([recordId, field]);
        }
        this.#onChange?.(refs);
      },
      ids: () => this.ids(name),
    };
  }

  /**
   * The current membership, resolved through the layer stack. Pass `layer` to resolve at that layer
   * only, which is what `serialize()` does: an unresolved optimistic insert must not reach the wire
   * (§6.10 rule 6, C1).
   *
   * A list the cache has never heard of answers `[]`, exactly like a confirmed empty one: only
   * {@link knownIds} can tell the two apart, and a *read* must (§6.7).
   */
  ids(name: string, layer?: CacheLayer): readonly RecordId[] {
    const stored = this.#storage.getLink(listRecordId(name), LIST_IDS_FIELD, layer);
    return Array.isArray(stored) ? stored : [];
  }

  /**
   * The membership of a list the cache knows about, or `null` when it knows nothing about it.
   *
   * The cache knows a list once it is registered (the `@list` field was written, hydrated, or a
   * mutation operation named it) **or** once a membership array exists for it in the storage. That
   * is what separates the states a reader must distinguish:
   *
   * - never registered and no membership array: `null`, a **missing** field, so a cold `@list`
   *   document reads as partial and `CacheOrNetwork` fetches instead of rendering a false empty
   *   list forever;
   * - registered (or a membership array exists) and empty, whether because the server answered `[]`
   *   or because every member was removed locally: `[]`, a **present** empty field, so the read
   *   stays a cache hit and an empty list never refetches on every read.
   */
  knownIds(name: string, layer?: CacheLayer): readonly RecordId[] | null {
    if (this.#lists.has(name) || this.#storage.has(listRecordId(name), LIST_IDS_FIELD, layer)) {
      return this.ids(name, layer);
    }
    return null;
  }

  /** Seeds membership from a written payload (the writer calls this for a `@list` field). */
  seed(name: string, ids: readonly RecordId[], layer: CacheLayer): void {
    this.#write(name, ids, layer);
  }

  /** A frozen summary of a list, or `null` when it is not registered. */
  snapshot(name: string, mask?: boolean): ListSnapshot | null {
    // `mask` is reserved: a snapshot carries membership ids and no field values, so there is
    // nothing in it for the masking rule to hide (§6.7).
    void mask;
    const spec = this.#lists.get(name);
    if (spec === undefined) {
      return null;
    }
    return {
      name,
      type: spec.type,
      connection: spec.connection,
      ids: [...this.ids(name)],
    };
  }

  /**
   * Applies one operation recorded in a mutation payload's `artifact.operations` (§6.4). `modify`
   * carries its fields in the payload rather than in the operation, so it is only reachable through
   * `ListHandle.modify`; an unknown action is ignored.
   */
  apply(operation: ListOperation, target: RecordId, layer: CacheLayer): void {
    this.#storage.recordOperation(layer, operation);
    const handle = this.list(operation.list);
    const position = operation.position ?? 'last';
    switch (operation.action) {
      case 'insert':
        handle.insert(target, position, { layer });
        return;
      case 'upsert':
        handle.upsert(target, position, { layer });
        return;
      case 'remove':
        handle.remove(target, { layer });
        return;
      case 'toggle':
        handle.toggle(target, { layer });
        return;
      case 'delete':
        handle.delete(target, { layer });
        return;
      default:
        return;
    }
  }

  /** Removes a record from every registered list (called when a record is evicted or deleted). */
  remove(recordId: RecordId, layer: CacheLayer): void {
    const refs: FieldRef[] = [];
    for (const name of this.#lists.keys()) {
      const ids = this.ids(name);
      if (!ids.includes(recordId)) {
        continue;
      }
      this.#write(name, ids.filter((id) => id !== recordId), layer);
      refs.push([listRecordId(name), LIST_IDS_FIELD]);
    }
    this.#onChange?.(refs);
  }

  /** Every registered list name, in canonical order. */
  get names(): readonly string[] {
    return [...this.#lists.keys()].toSorted();
  }

  /**
   * Drops every registration. The membership arrays stay: they are storage-resident records, so
   * only `storage.reset()` (through `Cache.reset()`) removes them, which is why a list whose
   * registration was dropped still reads as present through {@link knownIds}.
   */
  clear(): void {
    this.#lists.clear();
  }

  /** The connection insert hook: only a connection has an `edges` array to synthesize into. */
  #onInsert(
    spec: ListSpec,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
  ): void {
    if (!spec.connection) {
      return;
    }
    const site = this.#sites.get(spec.name);
    if (site === undefined) {
      // the connection field was never written into this cache, so there is nothing to
      // attach an edge to (Houdini's `!exists` skip, `cache/index.ts:1029-1034`)
      return;
    }
    this.#onConnectionInsert?.({ site, nodeId, position, layer });
  }

  /** The connection remove hook: the mirror of {@link #onInsert}. */
  #onRemove(spec: ListSpec, nodeId: RecordId, layer: CacheLayer): void {
    if (!spec.connection) {
      return;
    }
    const site = this.#sites.get(spec.name);
    if (site === undefined) {
      return;
    }
    this.#onConnectionRemove?.({ site, nodeId, layer });
  }

  /** Writes a membership array and reports the synthetic `(record, field)` pair that changed. */
  #write(name: string, ids: readonly RecordId[], layer: CacheLayer): void {
    this.#storage.setLink(listRecordId(name), LIST_IDS_FIELD, [...ids], layer);
    this.#onChange?.([[listRecordId(name), LIST_IDS_FIELD]]);
  }
}

/** `options.layer` or the top of the stack (§6.7: every operation takes an optional layer). */
function layerOf(storage: InMemoryStorage, options?: { layer?: CacheLayer }): CacheLayer {
  return options?.layer ?? storage.topLayer();
}

/** Copy-on-write insert: a new array identity, and an already-present id moves to the position. */
function insertAt(ids: readonly RecordId[], recordId: RecordId, position: 'first' | 'last'): RecordId[] {
  const without = ids.filter((id) => id !== recordId);
  return position === 'first' ? [recordId, ...without] : [...without, recordId];
}
