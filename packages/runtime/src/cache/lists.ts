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
  Artifact,
  FieldSpec,
  ListInsertMode,
  ListOperation,
  ListSpec,
  ListWhen,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { Cache, CacheLayer, ListHandle, ListSnapshot } from '../cache.js';
import { DEV, devWarn } from '../dev.js';
import { evaluateValue } from '../directives.js';
import { UnknownListError } from '../errors.js';
import type { FieldRef } from './internal.js';
import {
  asRecord,
  evaluateKey,
  isRecord,
  keyFieldsForType,
  recordIdFor,
  responseKeyFor,
} from './keys.js';
import {
  LIST_IDS_FIELD,
  LIST_PENDING_DROPPED_FIRST_FIELD,
  LIST_PENDING_DROPPED_LAST_FIELD,
  LIST_PENDING_FIRST_FIELD,
  LIST_PENDING_LAST_FIELD,
  listNameOf,
  listRecordId,
} from './list-keys.js';
import type { InMemoryStorage } from './storage.js';

const LIST_BOUNDS_FIELD = 'bounds';

const LIST_INSERTED_FIRST_FIELD = 'insertedFirst';

const LIST_INSERTED_LAST_FIELD = 'insertedLast';

export interface ListPageBounds {
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
}

/** The `(parent, name)` an opaque list id encodes, or `null` when it is not one. */
function parseOpaqueListID(
  value: string,
): { readonly parentId: string; readonly name: string } | null {
  const separator = value.indexOf('::');
  if (separator <= 0 || separator === value.length - 2) {
    return null;
  }
  return { parentId: value.slice(0, separator), name: value.slice(separator + 2) };
}

/** Callbacks the cache supplies so a list write participates in invalidation and GC. */
export interface ListManagerOptions {
  /** `(recordId, field)` pairs whose data changed, for the dirty set (§6.12 rule 5). */
  readonly onChange?: (refs: readonly FieldRef[]) => void;
  /** Records removed from the cache entirely, which dirties every key touching them (rule 3). */
  readonly onRecordsChanged?: (recordIds: readonly RecordId[]) => void;
  /**
   * A list's registration changed: the name is new, or its `type`/`connection` was replaced.
   *
   * Registration is part of the serialized `lists` section even when membership never moves, so a
   * consumer that encodes a snapshot incrementally has to hear about it (§6.10).
   */
  readonly onRegister?: (name: string) => void;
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
 * name, so an operation targets the site of the last write of that name unless `@allLists` asks for
 * every remembered site or `@listID` names one parent outright (the same single-array simplification
 * `List:<name>` already makes).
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

/** Where one connection operation's synthesized edge goes (`@allLists`, `@listID`). */
interface EdgeTarget {
  /** `@allLists`: fan the edge out to every remembered site of the name. */
  readonly all?: boolean;
  /** `@listID`: the parent the opaque id named; only that parent's connection takes the edge. */
  readonly parentId?: RecordId;
}

/** Named ordered id lists with six layer-scoped operations. */
export class ListManager {
  readonly #storage: InMemoryStorage;
  readonly #onChange: ((refs: readonly FieldRef[]) => void) | undefined;
  readonly #onRecordsChanged: ((recordIds: readonly RecordId[]) => void) | undefined;
  readonly #onRegister: ((name: string) => void) | undefined;
  readonly #onConnectionInsert: ((info: ConnectionInsert) => void) | undefined;
  readonly #onConnectionRemove: ((info: ConnectionRemove) => void) | undefined;
  readonly #lists = new Map<string, ListSpec>();
  /**
   * Where each named connection was written, **most recent first**, deduped by
   * `(parentId, fieldKey)`. A connection insert or remove targets the first site unless the
   * operation says otherwise (§6.7, `@allLists`).
   */
  readonly #sites = new Map<string, ConnectionSite[]>();
  /** Parent records known to hold each registered list name, for validating `@listID` targets. */
  readonly #parents = new Map<string, Set<RecordId>>();
  /**
   * The declaring field's arguments, resolved at write time, per list name (§6.7). `@when` and
   * `@when_not` compare a mutation's own conditions against these; a name with no entry has no
   * stored filters, and every filter lookup on it is `undefined`.
   */
  readonly #filters = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(storage: InMemoryStorage, options: ListManagerOptions = {}) {
    this.#storage = storage;
    this.#onChange = options.onChange;
    this.#onRecordsChanged = options.onRecordsChanged;
    this.#onRegister = options.onRegister;
    this.#onConnectionInsert = options.onConnectionInsert;
    this.#onConnectionRemove = options.onConnectionRemove;
  }

  /** Remembers that `parentId` holds a `@list` field named `name`. */
  rememberParent(name: string, parentId: RecordId): void {
    let parents = this.#parents.get(name);
    if (parents === undefined) {
      parents = new Set();
      this.#parents.set(name, parents);
    }
    if (!parents.has(parentId)) {
      parents.add(parentId);
      this.#onRegister?.(name);
    }
  }

  /** Known live parents for `name` (sorted), or `undefined` when no parent tracking was recorded. */
  parents(name: string): readonly RecordId[] | undefined {
    const parents = this.#parents.get(name);
    return parents === undefined ? undefined : [...parents].toSorted();
  }

  /** Restores serialized parent registrations for `name` during snapshot hydration. */
  restoreParents(
    name: string,
    parentIds: readonly RecordId[],
    merge: 'replace' | 'preserve' = 'replace',
  ): void {
    if (merge === 'replace' || !this.#parents.has(name)) {
      this.#parents.set(name, new Set(parentIds));
      return;
    }
    const existing = this.#parents.get(name)!;
    for (const parentId of parentIds) {
      existing.add(parentId);
    }
  }

  /** Layer-scoped sets of ids explicitly inserted at `'first'` or `'last'` in `name`. */
  insertPositions(
    name: string,
    layer?: CacheLayer,
  ): { readonly first: ReadonlySet<RecordId>; readonly last: ReadonlySet<RecordId> } {
    const record = listRecordId(name);
    const first = this.#storage.getLink(record, LIST_INSERTED_FIRST_FIELD, layer);
    const last = this.#storage.getLink(record, LIST_INSERTED_LAST_FIELD, layer);
    return {
      first: new Set(Array.isArray(first) ? first : []),
      last: new Set(Array.isArray(last) ? last : []),
    };
  }

  /** Layer-scoped explicit insert position (`'first'` or `'last'`) for `recordId` in `name`. */
  insertPosition(
    name: string,
    recordId: RecordId,
    layer?: CacheLayer,
  ): 'first' | 'last' | undefined {
    const record = listRecordId(name);
    const first = this.#storage.getLink(record, LIST_INSERTED_FIRST_FIELD, layer);
    if (Array.isArray(first) && first.includes(recordId)) {
      return 'first';
    }
    const last = this.#storage.getLink(record, LIST_INSERTED_LAST_FIELD, layer);
    if (Array.isArray(last) && last.includes(recordId)) {
      return 'last';
    }
    return undefined;
  }

  /** Removes a list site when its declaring field or an enclosing embedded path is replaced with `null`. */
  forgetSite(
    name: string,
    parentId: RecordId,
    fieldKey?: string,
    includeDescendants = false,
  ): void {
    const sites = this.#sites.get(name);
    if (sites !== undefined) {
      const matches = (siteKey: string): boolean => {
        if (fieldKey === undefined || siteKey === fieldKey) {
          return true;
        }
        return (
          includeDescendants &&
          (siteKey.startsWith(`${fieldKey}.`) || siteKey.startsWith(`${fieldKey}[`))
        );
      };
      const remaining = sites.filter(
        (site) => site.parentId !== parentId || !matches(site.fieldKey),
      );
      this.#sites.set(name, remaining);
      if (remaining.some((site) => site.parentId === parentId)) {
        return;
      }
    }
    const parents = this.#parents.get(name);
    const removed = parents?.delete(parentId) ?? false;
    if (parents === undefined) {
      this.#parents.set(name, new Set());
    }
    if (removed || parents === undefined) {
      this.#onRegister?.(name);
    }
  }

  /** Forgets any connection sites and parent registrations belonging to an evicted record. */
  forgetParent(recordId: RecordId): void {
    for (const [name, parents] of this.#parents.entries()) {
      if (parents.delete(recordId)) {
        this.#onRegister?.(name);
      }
    }
    for (const [name, sites] of this.#sites.entries()) {
      const remaining = sites.filter((site) => site.parentId !== recordId);
      if (remaining.length !== sites.length) {
        this.#sites.set(name, remaining);
      }
    }
  }

  /** Remembers where a named connection's field and record live (`writeField`, §6.7). */
  rememberConnection(site: ConnectionSite): void {
    this.rememberParent(site.name, site.parentId);
    const sites = this.#sites.get(site.name) ?? [];
    const next = sites.filter(
      (entry) => entry.parentId !== site.parentId || entry.fieldKey !== site.fieldKey,
    );
    next.unshift(site);
    this.#sites.set(site.name, next);
  }

  /**
   * Registers a list by name; the first registration's element type wins (FLM1012 is a build error).
   *
   * `filters` are the declaring field's arguments already resolved against the writing document's
   * variables. A registration that carries them replaces what was stored, so a later write under
   * different arguments retargets `@when`/`@when_not`; a registration without them (the mutation
   * payload's own `listSpecFor` lookup) leaves the stored ones alone.
   */
  register(name: string, spec: ListSpec, filters?: Readonly<Record<string, unknown>>): void {
    const existing = this.#lists.get(name);
    if (existing !== undefined && existing.type !== spec.type) {
      return;
    }
    const changed =
      existing === undefined ||
      existing.connection !== spec.connection ||
      existing.type !== spec.type;
    this.#lists.set(name, spec);
    if (filters !== undefined) {
      this.#filters.set(name, filters);
    }
    if (changed) {
      this.#onRegister?.(name);
    }
  }

  /** `true` when a list with this name is registered. */
  has(name: string): boolean {
    return this.#lists.has(name);
  }

  /**
   * Clears base list registrations, connection sites, and filters for lists not touched by live
   * optimistic layers (used by `hydrate({ merge: 'replace' })`).
   */
  resetBase(): void {
    const optimisticNames = new Set<string>();
    for (let index = 1; index < this.#storage.layers.length; index += 1) {
      const layer = this.#storage.layers[index];
      if (layer === undefined) {
        continue;
      }
      for (const recordId of layer.links.keys()) {
        const name = listNameOf(recordId);
        if (name !== null) {
          optimisticNames.add(name);
        }
      }
      for (const recordId of layer.fields.keys()) {
        const name = listNameOf(recordId);
        if (name !== null) {
          optimisticNames.add(name);
        }
      }
    }
    for (const name of this.#lists.keys()) {
      if (!optimisticNames.has(name)) {
        this.#lists.delete(name);
        this.#sites.delete(name);
        this.#parents.delete(name);
        this.#filters.delete(name);
      }
    }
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
        this.#insert(
          spec,
          recordId,
          position,
          layerOf(this.#storage, options),
          undefined,
          options?.insert,
        );
      },
      remove: (recordId, options) => {
        this.#remove(spec, recordId, layerOf(this.#storage, options), undefined);
      },
      toggle: (recordId, options) => {
        this.#toggle(spec, recordId, layerOf(this.#storage, options), undefined, options?.insert);
      },
      upsert: (recordId, position, options) => {
        this.#upsert(
          spec,
          recordId,
          position,
          layerOf(this.#storage, options),
          undefined,
          options?.insert,
        );
      },
      delete: (recordId, options) => {
        this.#delete(spec, recordId, layerOf(this.#storage, options), undefined);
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
    return Array.isArray(stored)
      ? stored.filter((id): id is RecordId => typeof id === 'string')
      : [];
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

  bounds(name: string, layer?: CacheLayer): ListPageBounds | null {
    const stored = this.#storage.get(listRecordId(name), LIST_BOUNDS_FIELD, layer);
    const record = asRecord(stored);
    if (
      record === null ||
      typeof record['hasNextPage'] !== 'boolean' ||
      typeof record['hasPreviousPage'] !== 'boolean'
    ) {
      return null;
    }
    return {
      hasNextPage: record['hasNextPage'],
      hasPreviousPage: record['hasPreviousPage'],
    };
  }

  /** Held inserts waiting at the unloaded front or back edge of a paginated list, folded across layers. */
  pendingIds(name: string, position: 'first' | 'last', layer?: CacheLayer): readonly RecordId[] {
    const field = position === 'first' ? LIST_PENDING_FIRST_FIELD : LIST_PENDING_LAST_FIELD;
    const droppedField =
      position === 'first' ? LIST_PENDING_DROPPED_FIRST_FIELD : LIST_PENDING_DROPPED_LAST_FIELD;
    const recordId = listRecordId(name);
    const layers = this.#layersUpTo(layer);
    const result: RecordId[] = [];
    for (const current of layers) {
      const dropped = layerLinkArray(current, recordId, droppedField);
      if (dropped.length > 0) {
        const dropSet = new Set(dropped);
        for (let index = result.length - 1; index >= 0; index -= 1) {
          if (dropSet.has(result[index]!)) {
            result.splice(index, 1);
          }
        }
      }
      const added = layerLinkArray(current, recordId, field);
      if (added.length === 0) {
        continue;
      }
      if (position === 'first') {
        const prefix = added.filter((id) => !result.includes(id));
        if (prefix.length > 0) {
          result.unshift(...prefix);
        }
      } else {
        for (const id of added) {
          if (!result.includes(id)) {
            result.push(id);
          }
        }
      }
    }
    return result;
  }

  /**
   * Reconciles held inserts after a paginated page write: updates layer-scoped page bounds, drops
   * any held id that arrived from the server, and flushes held inserts into the visible list (and
   * connection edges) once the corresponding page edge reaches its end (`hasNextPage === false` /
   * `hasPreviousPage === false`).
   */
  reconcilePage(
    name: string,
    pageIds: readonly RecordId[],
    bounds: ListPageBounds,
    layer: CacheLayer,
    site?: ConnectionSite,
  ): void {
    this.#storage.set(
      listRecordId(name),
      LIST_BOUNDS_FIELD,
      { hasNextPage: bounds.hasNextPage, hasPreviousPage: bounds.hasPreviousPage },
      layer,
    );
    const spec = this.#lists.get(name);
    if (spec === undefined) {
      return;
    }
    const arriving = new Set(pageIds);
    const layers = this.#layersFrom(layer);
    for (const currentLayer of layers) {
      const visible = this.ids(name, currentLayer);
      const visibleSet = new Set(visible);
      const beforeFirst = this.pendingIds(name, 'first', currentLayer);
      const beforeLast = this.pendingIds(name, 'last', currentLayer);
      if (beforeFirst.length === 0 && beforeLast.length === 0) {
        continue;
      }

      const filteredFirst = beforeFirst.filter((id) => !arriving.has(id) && !visibleSet.has(id));
      const filteredLast = beforeLast.filter((id) => !arriving.has(id) && !visibleSet.has(id));

      const flushFirst = !bounds.hasPreviousPage && filteredFirst.length > 0;
      const flushLast = !bounds.hasNextPage && filteredLast.length > 0;

      for (const id of beforeFirst) {
        if (flushFirst || arriving.has(id) || visibleSet.has(id)) {
          this.#dropPendingFromPosition(name, id, 'first', currentLayer);
        }
      }
      for (const id of beforeLast) {
        if (flushLast || arriving.has(id) || visibleSet.has(id)) {
          this.#dropPendingFromPosition(name, id, 'last', currentLayer);
        }
      }

      if (flushFirst || flushLast) {
        const nextVisible = [
          ...(flushFirst ? filteredFirst : []),
          ...visible,
          ...(flushLast ? filteredLast : []),
        ];
        this.#write(name, nextVisible, currentLayer);
        if (site !== undefined && spec.connection) {
          if (flushFirst) {
            for (const id of filteredFirst.toReversed()) {
              this.#onConnectionInsert?.({
                site,
                nodeId: id,
                position: 'first',
                layer: currentLayer,
              });
            }
          }
          if (flushLast) {
            for (const id of filteredLast) {
              this.#onConnectionInsert?.({
                site,
                nodeId: id,
                position: 'last',
                layer: currentLayer,
              });
            }
          }
        }
      }
    }
  }

  /** Seeds membership from a written payload (the writer calls this for a `@list` field). */
  seed(
    name: string,
    ids: readonly RecordId[],
    layer: CacheLayer,
    options?: { readonly preservePositions?: boolean },
  ): void {
    if (options?.preservePositions !== true) {
      const record = listRecordId(name);
      const rawFirst = this.#storage.getLink(record, LIST_INSERTED_FIRST_FIELD, layer);
      if (Array.isArray(rawFirst) && rawFirst.length > 0) {
        this.#storage.setLink(record, LIST_INSERTED_FIRST_FIELD, [], layer);
      }
      const rawLast = this.#storage.getLink(record, LIST_INSERTED_LAST_FIELD, layer);
      if (Array.isArray(rawLast) && rawLast.length > 0) {
        this.#storage.setLink(record, LIST_INSERTED_LAST_FIELD, [], layer);
      }
    }
    this.#write(name, ids, layer);
  }

  /** A frozen summary of a list, or `null` when it is not registered. */
  snapshot(name: string, _mask?: boolean): ListSnapshot | null {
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
   * Applies one operation recorded in a mutation payload's `artifact.operations` (§6.4, §6.7).
   *
   * `variables` are the **mutation's** variables: the operation's `@when`/`@when_not` conditions are
   * resolved against them and compared with the filters the list stored when its declaring field was
   * written. An operation whose conditions do not hold is skipped entirely: no membership write, no
   * synthesized edge. `@listID` names the `(parent, list name)` an opaque id encodes, so a connection
   * edge can land in exactly that parent's connection.
   *
   * `modify` carries its fields in the payload rather than in the operation, so it is only reachable
   * through `ListHandle.modify`; an unknown action is ignored.
   */
  apply(
    operation: ListOperation,
    target: RecordId,
    layer: CacheLayer,
    variables: Variables = {},
  ): void {
    const located = this.#locate(operation, variables, layer);
    if (located === null) {
      return;
    }
    if (!this.#whenMatches(operation.when, located.name, variables)) {
      return;
    }
    this.#storage.recordOperation(layer, operation);
    const spec = this.#lists.get(located.name);
    if (spec === undefined) {
      throw new UnknownListError(
        `Unknown list "${located.name}": no @list(name: "${located.name}") field has been written or registered.`,
        located.name,
        { hint: `check the @list(name:) spelling, or write the field that declares it first` },
      );
    }
    const edge: EdgeTarget = {
      ...(operation.target === 'all' ? { all: true } : {}),
      ...(located.parentId === null ? {} : { parentId: located.parentId }),
    };
    const position = operation.position ?? 'last';
    switch (operation.action) {
      case 'insert':
        this.#insert(spec, target, position, layer, edge, operation.insert);
        return;
      case 'upsert':
        this.#upsert(spec, target, position, layer, edge, operation.insert);
        return;
      case 'remove':
        this.#remove(spec, target, layer, edge);
        return;
      case 'toggle':
        this.#toggle(spec, target, layer, edge, operation.insert);
        return;
      case 'delete':
        this.#delete(spec, target, layer, edge);
        return;
      default:
        return;
    }
  }

  /**
   * The list instance an operation names: `@listID`'s opaque id when it resolves to a live,
   * registered list instance, or the operation's own `list` name when `@listID` is absent.
   *
   * An unparseable, unknown, or stale `@listID` never falls back to an unrelated default list: it
   * emits a DEV warning with `FLM4003` and returns `null` so the operation is skipped safely.
   */
  #locate(
    operation: ListOperation,
    variables: Variables,
    layer: CacheLayer,
  ): { readonly name: string; readonly parentId: RecordId | null } | null {
    if (operation.listID === undefined) {
      return { name: operation.list, parentId: null };
    }
    const value = evaluateValue(operation.listID, variables);
    const raw = typeof value === 'string' ? value : null;
    const parsed = raw === null ? null : parseOpaqueListID(raw);
    if (raw === null || parsed === null) {
      if (DEV) {
        devWarn(
          `The @listID value "${raw ?? String(value)}" is not a valid opaque list id, so the operation "${operation.action}" on "${operation.list}" was skipped (FLM4003).`,
          'pass the __id a field marked @includeListID read, or drop @listID and use @list(name:)',
        );
      }
      return null;
    }
    const spec = this.#lists.get(parsed.name);
    if (spec === undefined) {
      if (DEV) {
        devWarn(
          `The @listID value "${raw}" names an unregistered list "${parsed.name}", so the operation "${operation.action}" was skipped instead of mutating "${operation.list}" (FLM4003).`,
          'pass the __id a field marked @includeListID read, or drop @listID and use @list(name:)',
        );
      }
      return null;
    }
    if (!this.#hasLiveParent(spec, parsed.parentId, layer)) {
      if (DEV) {
        devWarn(
          `The @listID parent "${parsed.parentId}" has no live list instance recorded for "${parsed.name}", so the operation "${operation.action}" was skipped (FLM4003).`,
          'pass the __id of a list field the cache currently holds, or use @allLists to target every instance',
        );
      }
      return null;
    }
    return parsed;
  }

  #hasLiveParent(spec: ListSpec, parentId: RecordId, layer: CacheLayer): boolean {
    if (this.#isDeletedAt(parentId, layer) || !this.#storage.knownRecords().has(parentId)) {
      return false;
    }
    if (spec.connection) {
      const sites = this.#sites.get(spec.name);
      return sites !== undefined && sites.some((site) => site.parentId === parentId);
    }
    const parents = this.#parents.get(spec.name);
    if (parents !== undefined) {
      return parents.has(parentId);
    }
    return true;
  }

  #isDeletedAt(recordId: RecordId, layer: CacheLayer): boolean {
    const layers = this.#layersUpTo(layer);
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      const current = layers[index]!;
      if (current.fields.has(recordId) || current.links.has(recordId)) {
        return false;
      }
      if (current.deleted.has(recordId)) {
        return true;
      }
    }
    return false;
  }

  /**
   * `true` when `when`'s conditions hold for the list's stored filters (§6.7).
   *
   * Every entry is resolved against the mutation's variables and compared by deep equality with the
   * filter value the declaring field's arguments resolved to. A filter the list never stored is
   * `undefined`, so an entry that resolves to `undefined` matches it. Any `must` mismatch, or any
   * `mustNot` match, drops the whole operation.
   */
  #whenMatches(when: ListWhen | undefined, name: string, variables: Variables): boolean {
    if (when === undefined) {
      return true;
    }
    const stored = this.#filters.get(name);
    for (const [key, value] of Object.entries(when.must ?? {})) {
      if (!deepEquals(stored?.[key], evaluateValue(value, variables))) {
        return false;
      }
    }
    for (const [key, value] of Object.entries(when.mustNot ?? {})) {
      if (deepEquals(stored?.[key], evaluateValue(value, variables))) {
        return false;
      }
    }
    return true;
  }

  /** Removes a record from every registered list (called when a record is evicted or deleted). */
  remove(recordId: RecordId, layer: CacheLayer): void {
    const refs: FieldRef[] = [];
    for (const name of this.#lists.keys()) {
      this.#dropPending(name, recordId, layer);
      const ids = this.ids(name);
      if (!ids.includes(recordId)) {
        continue;
      }
      this.#setInsertPosition(name, recordId, undefined, layer);
      this.#write(
        name,
        ids.filter((id) => id !== recordId),
        layer,
      );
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
    this.#sites.clear();
    this.#parents.clear();
    this.#filters.clear();
  }

  #insert(
    spec: ListSpec,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
    insertMode?: ListInsertMode,
  ): void {
    const mode = insertMode ?? spec.insert ?? 'boundary';
    if (mode !== 'visible' && this.#isBounded(spec, position, layer, edge)) {
      const ids = this.ids(spec.name, layer);
      if (ids.includes(nodeId)) {
        this.#write(
          spec.name,
          ids.filter((id) => id !== nodeId),
          layer,
        );
        this.#onRemove(spec, nodeId, layer, edge);
      }
      const opposite = position === 'first' ? 'last' : 'first';
      this.#dropPendingFromPosition(spec.name, nodeId, opposite, layer);
      this.#stagePending(spec.name, nodeId, position, layer);
      return;
    }
    this.#dropPending(spec.name, nodeId, layer);
    this.#setInsertPosition(spec.name, nodeId, position, layer);
    this.#write(spec.name, insertAt(this.ids(spec.name, layer), nodeId, position), layer);
    this.#onInsert(spec, nodeId, position, layer, edge);
  }

  #upsert(
    spec: ListSpec,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
    insertMode?: ListInsertMode,
  ): void {
    if (
      this.ids(spec.name, layer).includes(nodeId) ||
      this.pendingIds(spec.name, 'first', layer).includes(nodeId) ||
      this.pendingIds(spec.name, 'last', layer).includes(nodeId)
    ) {
      return;
    }
    this.#insert(spec, nodeId, position, layer, edge, insertMode);
  }

  #remove(spec: ListSpec, nodeId: RecordId, layer: CacheLayer, edge: EdgeTarget | undefined): void {
    this.#dropPending(spec.name, nodeId, layer);
    this.#setInsertPosition(spec.name, nodeId, undefined, layer);
    this.#write(
      spec.name,
      this.ids(spec.name, layer).filter((id) => id !== nodeId),
      layer,
    );
    this.#onRemove(spec, nodeId, layer, edge);
  }

  #setInsertPosition(
    name: string,
    recordId: RecordId,
    position: 'first' | 'last' | undefined,
    layer: CacheLayer,
  ): void {
    const record = listRecordId(name);
    const rawFirst = this.#storage.getLink(record, LIST_INSERTED_FIRST_FIELD, layer);
    const rawLast = this.#storage.getLink(record, LIST_INSERTED_LAST_FIELD, layer);
    const first = Array.isArray(rawFirst) ? rawFirst.filter((id) => id !== recordId) : [];
    const last = Array.isArray(rawLast) ? rawLast.filter((id) => id !== recordId) : [];
    if (position === 'first') {
      first.push(recordId);
    } else if (position === 'last') {
      last.push(recordId);
    }
    if (position !== undefined || Array.isArray(rawFirst)) {
      this.#storage.setLink(record, LIST_INSERTED_FIRST_FIELD, first, layer);
    }
    if (position !== undefined || Array.isArray(rawLast)) {
      this.#storage.setLink(record, LIST_INSERTED_LAST_FIELD, last, layer);
    }
  }

  /** One toggle: the membership flips and the matching edge is synthesized or dropped. */
  #toggle(
    spec: ListSpec,
    nodeId: RecordId,
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
    insertMode?: ListInsertMode,
  ): void {
    const ids = this.ids(spec.name, layer);
    if (ids.includes(nodeId)) {
      this.#remove(spec, nodeId, layer, edge);
      return;
    }
    if (
      this.pendingIds(spec.name, 'first', layer).includes(nodeId) ||
      this.pendingIds(spec.name, 'last', layer).includes(nodeId)
    ) {
      this.#dropPending(spec.name, nodeId, layer);
      return;
    }
    this.#insert(spec, nodeId, 'last', layer, edge, insertMode);
  }

  #delete(spec: ListSpec, nodeId: RecordId, layer: CacheLayer, edge: EdgeTarget | undefined): void {
    this.#remove(spec, nodeId, layer, edge);
    this.#storage.deleteRecord(nodeId, layer);
    this.#onRecordsChanged?.([nodeId, listRecordId(spec.name)]);
  }

  #isBounded(
    spec: ListSpec,
    position: 'first' | 'last',
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
  ): boolean {
    if (spec.connection) {
      const sites = this.#sitesFor(spec.name, edge);
      if (sites.length > 0) {
        return sites.every((site) => this.#siteHasMore(site, position, layer));
      }
    }
    const bounds = this.bounds(spec.name, layer);
    if (bounds === null) {
      return false;
    }
    return position === 'last' ? bounds.hasNextPage : bounds.hasPreviousPage;
  }

  #siteHasMore(site: ConnectionSite, position: 'first' | 'last', layer: CacheLayer): boolean {
    if (site.field.pagination === undefined) {
      return false;
    }
    const pageInfoKey = responseKeyFor(site.field.selection, 'pageInfo') ?? 'pageInfo';
    const pageInfoSpec = site.field.selection?.fields?.[pageInfoKey];
    const resolvedKey =
      pageInfoSpec === undefined ? pageInfoKey : evaluateKey(pageInfoSpec.keyRaw, site.variables);
    const resolved = this.#storage.resolve(site.connectionId, resolvedKey, layer);
    if (!resolved.found) {
      return false;
    }
    const flag = position === 'last' ? 'hasNextPage' : 'hasPreviousPage';
    if (resolved.link && typeof resolved.value === 'string') {
      return this.#storage.get(resolved.value, flag, layer) === true;
    }
    const info = asRecord(resolved.value);
    return info?.[flag] === true;
  }

  #layersUpTo(layer?: CacheLayer): readonly CacheLayer[] {
    if (layer === undefined) {
      return this.#storage.layers;
    }
    const index = this.#storage.layers.indexOf(layer);
    if (index < 0) {
      return [this.#storage.baseLayer()];
    }
    return this.#storage.layers.slice(0, index + 1);
  }

  #layersFrom(layer: CacheLayer): readonly CacheLayer[] {
    const index = this.#storage.layers.indexOf(layer);
    if (index < 0) {
      return [this.#storage.baseLayer()];
    }
    return this.#storage.layers.slice(index);
  }

  #stagePending(
    name: string,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
  ): void {
    const recordId = listRecordId(name);
    const field = position === 'first' ? LIST_PENDING_FIRST_FIELD : LIST_PENDING_LAST_FIELD;
    const droppedField =
      position === 'first' ? LIST_PENDING_DROPPED_FIRST_FIELD : LIST_PENDING_DROPPED_LAST_FIELD;
    const ownDropped = layerLinkArray(layer, recordId, droppedField);
    if (ownDropped.includes(nodeId)) {
      this.#setLayerLinkArray(
        recordId,
        droppedField,
        ownDropped.filter((id) => id !== nodeId),
        layer,
      );
    }
    const own = layerLinkArray(layer, recordId, field);
    this.#setLayerLinkArray(recordId, field, insertAt(own, nodeId, position), layer);
  }

  #dropPending(name: string, nodeId: RecordId, layer: CacheLayer): void {
    this.#dropPendingFromPosition(name, nodeId, 'first', layer);
    this.#dropPendingFromPosition(name, nodeId, 'last', layer);
  }

  #dropPendingFromPosition(
    name: string,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
  ): void {
    const recordId = listRecordId(name);
    const field = position === 'first' ? LIST_PENDING_FIRST_FIELD : LIST_PENDING_LAST_FIELD;
    const droppedField =
      position === 'first' ? LIST_PENDING_DROPPED_FIRST_FIELD : LIST_PENDING_DROPPED_LAST_FIELD;
    const own = layerLinkArray(layer, recordId, field);
    if (own.includes(nodeId)) {
      this.#setLayerLinkArray(
        recordId,
        field,
        own.filter((id) => id !== nodeId),
        layer,
      );
    }
    const lowerIndex = this.#storage.layers.indexOf(layer);
    if (lowerIndex <= 0) {
      return;
    }
    const heldBelow = this.#storage.layers
      .slice(0, lowerIndex)
      .some((below) => layerLinkArray(below, recordId, field).includes(nodeId));
    if (heldBelow) {
      const ownDropped = layerLinkArray(layer, recordId, droppedField);
      if (!ownDropped.includes(nodeId)) {
        this.#setLayerLinkArray(recordId, droppedField, [...ownDropped, nodeId], layer);
      }
    }
  }

  #setLayerLinkArray(
    recordId: RecordId,
    field: string,
    ids: readonly RecordId[],
    layer: CacheLayer,
  ): void {
    if (ids.length === 0) {
      layer.links.get(recordId)?.delete(field);
      return;
    }
    this.#storage.setLink(recordId, field, [...ids], layer);
  }

  /** The connection insert hook: only a connection has an `edges` array to synthesize into. */
  #onInsert(
    spec: ListSpec,
    nodeId: RecordId,
    position: 'first' | 'last',
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
  ): void {
    if (!spec.connection) {
      return;
    }
    for (const site of this.#sitesFor(spec.name, edge)) {
      this.#onConnectionInsert?.({ site, nodeId, position, layer });
    }
  }

  /** The connection remove hook: the mirror of {@link #onInsert}. */
  #onRemove(
    spec: ListSpec,
    nodeId: RecordId,
    layer: CacheLayer,
    edge: EdgeTarget | undefined,
  ): void {
    if (!spec.connection) {
      return;
    }
    for (const site of this.#sitesFor(spec.name, edge)) {
      this.#onConnectionRemove?.({ site, nodeId, layer });
    }
  }

  /**
   * The sites one connection operation writes its edge into, most recent first.
   *
   * The default target is the single most recently written site. An `@allLists` operation fans out
   * to every remembered site, and a `@listID` operation targets the site whose parent the opaque id
   * named (already validated by {@link #locate}). A name with no remembered site answers nothing.
   */
  #sitesFor(name: string, edge: EdgeTarget | undefined): readonly ConnectionSite[] {
    const sites = this.#sites.get(name);
    if (sites === undefined || sites.length === 0) {
      return [];
    }
    if (edge?.parentId !== undefined) {
      const match = sites.find((site) => site.parentId === edge.parentId);
      return match === undefined ? [] : [match];
    }
    return edge?.all === true ? sites : sites.slice(0, 1);
  }

  /** Writes a membership array and reports the synthetic `(record, field)` pair that changed. */
  #write(name: string, ids: readonly RecordId[], layer: CacheLayer): void {
    this.#storage.setLink(listRecordId(name), LIST_IDS_FIELD, [...ids], layer);
    this.#onChange?.([[listRecordId(name), LIST_IDS_FIELD]]);
  }
}

/** Applies every list operation a mutation or subscription payload carries. */
export function applyArtifactOperations(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  layer: CacheLayer,
): void {
  const operations: { readonly operation: ListOperation; readonly target: RecordId }[] = [];

  for (const operation of artifact.operations ?? []) {
    const target = operation.path === undefined ? null : recordAt(cache, data, operation.path);
    if (target !== null) {
      operations.push({ operation, target });
    }
  }
  collectFieldOperations(cache, artifact.selection, data, operations);

  for (const { operation, target } of operations) {
    if (!cache.lists.has(operation.list)) {
      const spec = listSpecFor(artifact.selection, operation.list);
      if (spec === null) {
        if (DEV) {
          devWarn(
            `The operation "${operation.action}" names the list "${operation.list}", which was never registered (FLM4003).`,
            'write the @list(name:) field first, or fix the @list name in the document',
          );
        }
        continue;
      }
      cache.lists.register(operation.list, spec);
    }
    cache.lists.apply(operation, target, layer, variables);
  }
}

/** Synthesizes an edge when a connection list gains a member (§6.7). */
export function synthesizeConnectionEdge(cache: Cache, info: ConnectionInsert): void {
  const located = connectionEdges(info.site);
  if (located === null) {
    return;
  }
  const existing = cache.read<Readonly<Record<string, unknown>>>({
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
      return recordIdFor(cache.config, type, node) === info.nodeId;
    })
  ) {
    return;
  }
  const node = cache.read<Readonly<Record<string, unknown>>>({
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
  const keyFields = keyFieldsForType(cache.config, edgeType);
  const resolvedEdges = cache.storage.resolve(
    info.site.connectionId,
    evaluateKey(located.edgesSpec.keyRaw, info.site.variables),
  );
  const edgesAreLinks =
    resolvedEdges.found && resolvedEdges.link && Array.isArray(resolvedEdges.value);
  if (edgesAreLinks || cache.config.keys?.[edgeType] !== undefined) {
    if (keyFields.includes('id')) {
      edge['id'] = info.nodeId;
    }
  }
  cache.write({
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

/** Drops the edge that points at a node a connection list lost (§6.7). */
export function dropConnectionEdge(cache: Cache, info: ConnectionRemove): void {
  const located = connectionEdges(info.site);
  if (located === null) {
    return;
  }
  const current = cache.read<Readonly<Record<string, unknown>>>({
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
    return recordIdFor(cache.config, type, node) !== info.nodeId;
  });
  if (next.length === edges.length) {
    return;
  }
  cache.write({
    selection: { fields: { [located.edgesName]: located.edgesSpec } },
    parent: info.site.connectionId,
    data: { [located.edgesName]: next },
    variables: info.site.variables,
    layer: info.layer,
  });
}

function listSpecFor(selection: SubscriptionSelection, name: string): ListSpec | null {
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

function collectFieldOperations(
  cache: Cache,
  selection: SubscriptionSelection,
  data: unknown,
  out: { readonly operation: ListOperation; readonly target: RecordId }[],
): void {
  const record = asRecord(data);
  if (record === null) {
    return;
  }
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (!Object.hasOwn(record, name)) {
      continue;
    }
    const value = record[name];
    const elements = Array.isArray(value) ? value : [value];
    for (const element of elements) {
      const single = asRecord(element);
      if (single === null) {
        continue;
      }
      if (spec.operations !== undefined && spec.operations.length > 0) {
        const type = typeof single['__typename'] === 'string' ? single['__typename'] : spec.type;
        const id = recordIdFor(cache.config, type, single);
        if (id !== null) {
          for (const operation of spec.operations) {
            out.push({ operation, target: id });
          }
        }
      }
      if (spec.selection !== undefined) {
        collectFieldOperations(cache, spec.selection, single, out);
      }
    }
  }
}

function recordAt(cache: Cache, data: unknown, path: readonly string[]): RecordId | null {
  let current: unknown = data;
  for (const name of path) {
    const record = asRecord(current);
    if (record === null) {
      return null;
    }
    current = record[name];
  }
  const record = asRecord(current);
  if (record === null) {
    return null;
  }
  const type = typeof record['__typename'] === 'string' ? record['__typename'] : null;
  if (type === null) {
    return null;
  }
  return recordIdFor(cache.config, type, record);
}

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

/** `options.layer` or the top of the stack (§6.7: every operation takes an optional layer). */
function layerOf(storage: InMemoryStorage, options?: { layer?: CacheLayer }): CacheLayer {
  return options?.layer ?? storage.topLayer();
}

/**
 * Structural equality over the plain JSON values a filter and a resolved condition can be:
 * `Object.is` for scalars, element-wise for arrays, key-wise for objects.
 *
 * Houdini uses its `deepEquals` here (`cache/lists.ts:524-553`); this is the same rule, local so the
 * list manager carries no dependency of its own.
 */
function deepEquals(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => deepEquals(entry, right[index]))
    );
  }
  const leftRecord = asRecord(left);
  const rightRecord = asRecord(right);
  if (leftRecord === null || rightRecord === null) {
    return false;
  }
  const keys = Object.keys(leftRecord);
  if (keys.length !== Object.keys(rightRecord).length) {
    return false;
  }
  return keys.every(
    (key) => Object.hasOwn(rightRecord, key) && deepEquals(leftRecord[key], rightRecord[key]),
  );
}

/** Copy-on-write insert: a new array identity, and an already-present id moves to the position. */
function insertAt(
  ids: readonly RecordId[],
  recordId: RecordId,
  position: 'first' | 'last',
): RecordId[] {
  const without = ids.filter((id) => id !== recordId);
  return position === 'first' ? [recordId, ...without] : [...without, recordId];
}

function layerLinkArray(layer: CacheLayer, recordId: RecordId, field: string): readonly RecordId[] {
  const value = layer.links.get(recordId)?.get(field);
  return Array.isArray(value) ? value.filter((id): id is RecordId => typeof id === 'string') : [];
}
