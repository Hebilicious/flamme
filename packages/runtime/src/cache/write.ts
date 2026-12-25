/**
 * `write`: the payload walker (§6.4, §6.12).
 *
 * The writer mirrors the reader: it walks the selection and the payload together, decides per field
 * whether the value is a scalar, an inlined embedded object (no record, §4.5.1), a link to a record,
 * or a link array, and reports the `(record, field)` pairs it wrote. Those pairs are the input to
 * the dirty set, which is why a write is field-precise and a component that selected `name` is never
 * woken by a write to `favorite`.
 */
import type {
  FieldSpec,
  FragmentSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { CacheLayer, WriteOptions } from '../cache.js';
import { DEV, devWarn } from '../dev.js';
import { evaluateValue, isIncluded, whenSatisfied } from '../directives.js';
import { marshalScalarValue, mergeScalars, type ScalarCodecs } from '../scalars.js';
import type { FieldRef, WriteContext, WriteOutcome } from './internal.js';
import { evaluateArguments } from './read.js';
import { asRecord, computeID, evaluateKey, isRecord, recordIdFor, responseKeyFor } from './keys.js';
import type { ResolvedField } from './storage.js';

/** Per-write mutable state: the layer to write into, the merge directions and the touched sets. */
interface WriteState {
  readonly context: WriteContext;
  readonly variables: Variables;
  readonly layer: CacheLayer;
  readonly optimistic: boolean;
  readonly scalars: ScalarCodecs | undefined;
  readonly applyUpdates: readonly ('append' | 'prepend')[];
  readonly records: Set<RecordId>;
  readonly fields: Set<string>;
  readonly changes: Map<string, FieldRef>;
}

/** Walks a payload and a selection together, writing every field they agree on. */
export function writeSelection(context: WriteContext, options: WriteOptions): WriteOutcome {
  const state: WriteState = {
    context,
    variables: options.variables ?? {},
    layer: options.layer ?? context.storage.baseLayer(),
    optimistic: options.optimistic === true,
    scalars: mergeScalars(options.scalars, context.config.scalars),
    applyUpdates: options.applyUpdates ?? [],
    records: new Set(),
    fields: new Set(),
    changes: new Map(),
  };

  writeRecord(state, options.selection, options.parent ?? '_ROOT_', options.data);

  return {
    records: [...state.records],
    fields: [...state.fields],
    changes: [...state.changes.values()],
  };
}

/** Writes one record's worth of payload: its own selection, then every registered spread. */
function writeRecord(
  state: WriteState,
  selection: SubscriptionSelection,
  recordId: RecordId,
  data: unknown,
): void {
  const record = asRecord(data);
  if (record === null) {
    return;
  }
  touch(state, recordId);

  if (selection.scalarKeys !== undefined) {
    for (const key of selection.scalarKeys) {
      if (Object.hasOwn(record, key)) {
        writeField(state, selection.fields![key]!, recordId, key, record[key]);
      }
    }
  } else {
    for (const [name, spec] of Object.entries(selection.fields ?? {})) {
      if (!Object.hasOwn(record, name)) {
        continue;
      }
      if (!isIncluded(spec, state.variables)) {
        continue;
      }
      writeField(state, spec, recordId, evaluateKey(spec.keyRaw, state.variables), record[name]);
    }
  }

  for (const [name, spread] of Object.entries(selection.fragments ?? {})) {
    if (spread.when !== undefined && !whenSatisfied(spread.when, state.variables)) {
      continue;
    }
    if (!isIncluded(spread, state.variables)) {
      continue;
    }
    const fragment = state.context.fragments.get(name);
    if (fragment === undefined) continue;
    if (
      selection.scalarKeys !== undefined &&
      fragment.fragments === undefined &&
      fragment.scalarKeys?.every(
        (key) => selection.fields?.[key]?.type === fragment.fields?.[key]?.type,
      )
    )
      continue;
    writeRecord(spreadState(state, spread), fragment, recordId, record);
  }

  if (selection.abstractFields !== undefined) {
    const typename = record['__typename'];
    if (typeof typename === 'string') {
      const branch = selection.abstractFields[typename] ?? selection.abstractFields['%other'];
      if (branch !== undefined) {
        writeRecord(state, branch, recordId, record);
      }
    }
  }
}

/**
 * The state a registered fragment's own selection is written with: the spread's bound arguments
 * on top of the parent's variables (§7.15), and every argument it leaves unbound set to
 * `undefined`, so `name(locale: $locale)` is written under the key the fragment's read resolves,
 * never under a parent variable that happens to be called `$locale`.
 */
function spreadState(state: WriteState, spread: FragmentSpec): WriteState {
  const unbound = spread.unbound ?? [];
  if (Object.keys(spread.arguments).length === 0 && unbound.length === 0) {
    return state;
  }
  const cleared = Object.fromEntries(unbound.map((name) => [name, undefined]));
  return {
    ...state,
    variables: {
      ...state.variables,
      ...cleared,
      ...evaluateArguments(spread.arguments, state.variables, spread.defaults),
    },
  };
}

/** Writes one field: scalar, inlined embedded value, link, link array, or connection record. */
function writeField(
  state: WriteState,
  spec: FieldSpec,
  recordId: RecordId,
  fieldKey: string,
  raw: unknown,
): void {
  const before = state.context.storage.resolve(recordId, fieldKey);

  if (spec.selection === undefined) {
    const scalar = mergeScalar(state, spec, before, raw);
    const value = marshalOptimistic(state, spec, scalar);
    const storage = state.context.storage;
    if (
      storage.layers.length === 1 &&
      !before.link &&
      (value === null || typeof value !== 'object')
    ) {
      if (!before.found || !Object.is(before.value, value)) {
        storage.set(recordId, fieldKey, value, state.layer);
      }
      mark(state, recordId, fieldKey, before, { found: true, link: false, value });
    } else {
      storage.set(recordId, fieldKey, value, state.layer);
      mark(state, recordId, fieldKey, before);
    }
    return;
  }
  const value = raw;

  if (value === null) {
    state.context.storage.setLink(recordId, fieldKey, null, state.layer);
    mark(state, recordId, fieldKey, before);
    if (state.layer === state.context.storage.baseLayer()) {
      if (spec.list !== undefined) {
        state.context.lists.forgetSite(spec.list.name, recordId, fieldKey);
      } else if (
        before.found &&
        !before.link &&
        (isRecord(before.value) || Array.isArray(before.value))
      ) {
        forgetEmbeddedLists(state, spec.selection, recordId, fieldKey);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    writeArrayField(state, spec, recordId, fieldKey, value, before);
    return;
  }

  const single = asRecord(value);
  if (single === null) {
    state.context.storage.set(recordId, fieldKey, value, state.layer);
    mark(state, recordId, fieldKey, before);
    return;
  }

  const type = concreteType(spec, single);
  const id = recordIdFor(state.context.config, type, single);
  if (id === null && !needsRecord(spec)) {
    const selection = selectionForWrite(spec, type);
    const inlined = inlineComposite(state, selection, single, recordId, fieldKey);
    const merged = mergeInlineSingle(state, selection, before, inlined, type, recordId, fieldKey);
    state.context.storage.set(recordId, fieldKey, merged, state.layer);
    mark(state, recordId, fieldKey, before);
    return;
  }

  const target = id ?? `${type}:${recordId}:${fieldKey}`;
  state.context.storage.setLink(recordId, fieldKey, target, state.layer);
  mark(state, recordId, fieldKey, before);
  writeRecord(state, selectionForWrite(spec, type), target, single);
  recordConnectionList(state, spec, recordId, fieldKey, target, single);
}

function recordConnectionList(
  state: WriteState,
  spec: FieldSpec,
  parentId: RecordId,
  fieldKey: string,
  connectionId: RecordId,
  single: Readonly<Record<string, unknown>>,
): void {
  if (spec.list?.connection !== true) {
    return;
  }
  const site = {
    name: spec.list.name,
    parentId,
    fieldKey,
    connectionId,
    field: spec,
    variables: state.variables,
  };
  const pageIds = connectionNodeIds(state, spec, single, connectionId);
  const edgesName = responseKeyFor(spec.selection, 'edges');
  const edgesSpec = edgesName === undefined ? undefined : spec.selection?.fields?.[edgesName];
  const direction = edgesSpec === undefined ? null : mergeDirection(state, edgesSpec);
  state.context.lists.rememberConnection(site);
  seedMembership(state, spec, pageIds, direction, parentId);
  if (spec.pagination !== undefined) {
    const bounds = connectionPageBounds(state, spec, connectionId);
    state.context.lists.reconcilePage(spec.list.name, pageIds, bounds, state.layer, site);
  }
}

/** Writes a list value: an inline JSON array, or an array of links plus `@list` membership. */
function writeArrayField(
  state: WriteState,
  spec: FieldSpec,
  recordId: RecordId,
  fieldKey: string,
  value: readonly unknown[],
  before: ResolvedField,
): void {
  const elements: (
    | { readonly kind: 'null' }
    | {
        readonly kind: 'record';
        readonly single: Readonly<Record<string, unknown>>;
        readonly elementType: string;
        readonly id: RecordId | null;
      }
  )[] = [];
  for (const element of value) {
    if (element === null) {
      elements.push({ kind: 'null' });
      continue;
    }
    const single = asRecord(element);
    if (single === null) {
      continue;
    }
    const elementType = concreteType(spec, single);
    elements.push({
      kind: 'record',
      single,
      elementType,
      id: recordIdFor(state.context.config, elementType, single),
    });
  }
  const storedLinks = before.found && before.link && Array.isArray(before.value);
  const hasKeyedElement = elements.some((entry) => entry.kind === 'record' && entry.id !== null);
  const allNullsWithConfiguredKey =
    elements.length > 0 &&
    elements.every((entry) => entry.kind === 'null') &&
    state.context.config.keys?.[spec.type] !== undefined;
  const links = storedLinks || hasKeyedElement || allNullsWithConfiguredKey;
  const embedded =
    !links && (value.length > 0 || state.context.config.keys?.[spec.type] === undefined);

  if (embedded) {
    const inlined = value.map((element, index) => {
      const single = asRecord(element);
      if (single === null) {
        return element;
      }
      return inlineComposite(
        state,
        selectionForWrite(spec, concreteType(spec, single)),
        single,
        recordId,
        `${fieldKey}[${index}]`,
      );
    });
    const merged = mergeInlineArray(state, spec, before, inlined, recordId, fieldKey);
    state.context.storage.set(recordId, fieldKey, merged, state.layer);
    mark(state, recordId, fieldKey, before);
    if (spec.list !== undefined) {
      seedMembership(state, spec, [], null, recordId);
    }
    return;
  }

  const targets: (RecordId | null)[] = [];
  for (const entry of elements) {
    if (entry.kind === 'null') {
      targets.push(null);
      continue;
    }
    const target =
      entry.id ??
      `${entry.elementType}:${computeID(state.context.config, entry.elementType, entry.single)}`;
    targets.push(target);
    writeRecord(state, selectionForWrite(spec, entry.elementType), target, entry.single);
  }

  const merged = mergeLinkArray(state, spec, before, targets);
  state.context.storage.setLink(recordId, fieldKey, merged, state.layer);
  mark(state, recordId, fieldKey, before);

  if (spec.list !== undefined) {
    const mergedIds = merged.filter((id): id is RecordId => id !== null);
    const targetIds = targets.filter((id): id is RecordId => id !== null);
    const direction = mergeDirection(state, spec);
    seedMembership(state, spec, mergedIds, direction, recordId);
    if (spec.pagination?.method === 'offset') {
      const bounds = offsetPageBounds(state, spec, spec.list.name, targetIds.length, direction);
      state.context.lists.reconcilePage(spec.list.name, targetIds, bounds, state.layer);
    }
  }
}

/**
 * The value stored for one inlined composite: its selection's fields, with every **keyed**
 * descendant replaced by the id of the record it was written to (§4.5.1).
 *
 * The `links` table has no slot for a field no record holds, so the link lives inside the inlined
 * JSON; without it the record is never written and a fragment read there has nothing to subscribe to.
 */
function inlineComposite(
  state: WriteState,
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  ownerRecordId: RecordId,
  inlinePath: string,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (!Object.hasOwn(value, name)) {
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    const fullFieldKey = `${inlinePath}.${evaluateKey(spec.keyRaw, state.variables)}`;
    out[name] = inlineFieldValue(state, spec, value[name], ownerRecordId, fullFieldKey);
  }
  for (const [name, spread] of Object.entries(selection.fragments ?? {})) {
    if (spread.when !== undefined && !whenSatisfied(spread.when, state.variables)) {
      continue;
    }
    if (!isIncluded(spread, state.variables)) {
      continue;
    }
    const fragment = state.context.fragments.get(name);
    if (fragment !== undefined) {
      Object.assign(
        out,
        inlineComposite(spreadState(state, spread), fragment, value, ownerRecordId, inlinePath),
      );
    }
  }
  return out;
}

/** One field of an inlined composite: a leaf verbatim, an embedded value inline, a keyed one a link. */
function inlineFieldValue(
  state: WriteState,
  spec: FieldSpec,
  value: unknown,
  ownerRecordId: RecordId,
  fullFieldKey: string,
): unknown {
  if (spec.selection === undefined) {
    return marshalOptimistic(state, spec, value);
  }
  if (value === null) {
    if (state.layer === state.context.storage.baseLayer()) {
      if (spec.list !== undefined) {
        state.context.lists.forgetSite(spec.list.name, ownerRecordId, fullFieldKey);
      } else {
        forgetEmbeddedLists(state, spec.selection, ownerRecordId, fullFieldKey);
      }
    }
    return null;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const written = value.map((element, index) =>
      inlineElementValue(state, spec, element, ownerRecordId, `${fullFieldKey}[${index}]`),
    );
    if (spec.list !== undefined && !spec.list.connection) {
      const ids = written.filter((entry): entry is RecordId => typeof entry === 'string');
      seedMembership(state, spec, ids, mergeDirection(state, spec), ownerRecordId);
    }
    return written;
  }
  const single = asRecord(value);
  if (single === null) {
    return value;
  }
  const type = concreteType(spec, single);
  const id = recordIdFor(state.context.config, type, single);
  if (id === null && !needsRecord(spec)) {
    return inlineComposite(
      state,
      selectionForWrite(spec, type),
      single,
      ownerRecordId,
      fullFieldKey,
    );
  }
  const target = id ?? `${type}:${ownerRecordId}:${fullFieldKey}`;
  writeRecord(state, selectionForWrite(spec, type), target, single);
  recordConnectionList(state, spec, ownerRecordId, fullFieldKey, target, single);
  return target;
}

/** One element of an inlined array: keyed elements write records; unkeyed ones stay inline. */
function inlineElementValue(
  state: WriteState,
  spec: FieldSpec,
  element: unknown,
  ownerRecordId: RecordId,
  elementPath: string,
): unknown {
  if (element === null || typeof element !== 'object') {
    return element;
  }
  if (Array.isArray(element)) {
    return element.map((nested, index) =>
      inlineElementValue(state, spec, nested, ownerRecordId, `${elementPath}[${index}]`),
    );
  }
  const single = asRecord(element);
  if (single === null) {
    return element;
  }
  const type = concreteType(spec, single);
  const id = recordIdFor(state.context.config, type, single);
  if (id === null) {
    return inlineComposite(
      state,
      selectionForWrite(spec, type),
      single,
      ownerRecordId,
      elementPath,
    );
  }
  writeRecord(state, selectionForWrite(spec, type), id, single);
  return id;
}

/** Forgets `@list` sites nested inside an embedded wrapper that just became `null`. */
function forgetEmbeddedLists(
  state: WriteState,
  selection: SubscriptionSelection,
  ownerRecordId: RecordId,
  rootPath: string,
): void {
  for (const spec of Object.values(selection.fields ?? {})) {
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    if (spec.list !== undefined) {
      if (state.context.lists.parents(spec.list.name)?.includes(ownerRecordId)) {
        state.context.lists.forgetSite(spec.list.name, ownerRecordId, rootPath, true);
      }
      continue;
    }
    if (
      spec.selection !== undefined &&
      (state.context.config.keys?.[spec.type]?.length ?? 0) === 0
    ) {
      forgetEmbeddedLists(state, spec.selection, ownerRecordId, rootPath);
    }
    for (const branch of Object.values(spec.abstractFields ?? {})) {
      forgetEmbeddedLists(state, branch, ownerRecordId, rootPath);
    }
  }
  for (const [name, spread] of Object.entries(selection.fragments ?? {})) {
    if (spread.when !== undefined && !whenSatisfied(spread.when, state.variables)) {
      continue;
    }
    if (!isIncluded(spread, state.variables)) {
      continue;
    }
    const fragment = state.context.fragments.get(name);
    if (fragment !== undefined) {
      forgetEmbeddedLists(spreadState(state, spread), fragment, ownerRecordId, rootPath);
    }
  }
}

/**
 * Seeds `@list` membership from a written payload (§6.7).
 *
 * A non-paginated write (`direction === null`) for a single-parent list (or `SinglePage`) carries
 * the server's authoritative membership for that layer, so it replaces the stored ids and drops any
 * member the server no longer lists. Multi-parent lists (`@allLists` connections shared across
 * distinct parent records) and paginated writes (`direction === 'append'` or `'prepend'`) merge
 * into the base layer's stored membership without duplicating ids.
 *
 * The declaring field's arguments are resolved against this write's variables and remembered with
 * the registration: a mutation operation's `@when`/`@when_not` compares the mutation's own
 * variables against exactly these values (§6.7).
 */
function seedMembership(
  state: WriteState,
  spec: FieldSpec,
  ids: readonly RecordId[],
  direction: 'append' | 'prepend' | null = null,
  parentId?: RecordId,
): void {
  const list = spec.list;
  if (list === undefined) {
    return;
  }
  state.context.lists.register(list.name, list, resolveFilters(spec, state.variables));
  if (parentId !== undefined) {
    state.context.lists.rememberParent(list.name, parentId);
  }
  const parents = state.context.lists.parents(list.name);
  const singleParent =
    parentId === undefined ||
    parents === undefined ||
    (parents.length === 1 && parents[0] === parentId);
  if (direction === null && (singleParent || spec.pagination?.mode === 'SinglePage')) {
    state.context.lists.seed(list.name, [...ids], state.layer);
    return;
  }
  const base = state.context.storage.baseLayer();
  const stored = state.layer === base ? state.context.lists.ids(list.name, base) : [];
  if (direction === 'append') {
    const next = [...stored];
    for (const id of ids) {
      if (!next.includes(id)) {
        next.push(id);
      }
    }
    state.context.lists.seed(list.name, next, state.layer);
    return;
  }
  const next = [...ids];
  for (const id of stored) {
    if (!next.includes(id)) {
      next.push(id);
    }
  }
  state.context.lists.seed(list.name, next, state.layer);
}

function connectionPageBounds(
  state: WriteState,
  spec: FieldSpec,
  connectionId: RecordId,
): { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean } {
  const pageInfoKey = responseKeyFor(spec.selection, 'pageInfo') ?? 'pageInfo';
  const pageInfoSpec = spec.selection?.fields?.[pageInfoKey];
  const resolvedKey =
    pageInfoSpec === undefined ? pageInfoKey : evaluateKey(pageInfoSpec.keyRaw, state.variables);
  const resolved = state.context.storage.resolve(connectionId, resolvedKey, state.layer);
  if (!resolved.found) {
    return { hasNextPage: false, hasPreviousPage: false };
  }
  if (resolved.link && typeof resolved.value === 'string') {
    return {
      hasNextPage: state.context.storage.get(resolved.value, 'hasNextPage', state.layer) === true,
      hasPreviousPage:
        state.context.storage.get(resolved.value, 'hasPreviousPage', state.layer) === true,
    };
  }
  const info = asRecord(resolved.value);
  return {
    hasNextPage: info?.['hasNextPage'] === true,
    hasPreviousPage: info?.['hasPreviousPage'] === true,
  };
}

function offsetPageBounds(
  state: WriteState,
  spec: FieldSpec,
  listName: string,
  returnedCount: number,
  direction: 'append' | 'prepend' | null,
): { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean } {
  const limitVar = state.variables['limit'];
  const pageSize =
    typeof limitVar === 'number' && limitVar > 0 ? limitVar : (spec.pagination?.pageSize ?? 0);
  const offsetVar = state.variables['offset'];
  const offset = typeof offsetVar === 'number' && offsetVar > 0 ? offsetVar : 0;
  const pageHasNext = pageSize > 0 && returnedCount >= pageSize;
  const pageHasPrev = offset > 0;
  if (direction === null || spec.pagination?.mode === 'SinglePage') {
    return { hasNextPage: pageHasNext, hasPreviousPage: pageHasPrev };
  }
  const prior = state.context.lists.bounds(listName, state.layer);
  if (direction === 'append') {
    return {
      hasNextPage: pageHasNext,
      hasPreviousPage: prior?.hasPreviousPage ?? false,
    };
  }
  return {
    hasNextPage: prior?.hasNextPage ?? pageHasNext,
    hasPreviousPage: pageHasPrev,
  };
}

/**
 * The declaring field's `filters` with every artifact value resolved against the write's variables,
 * or `undefined` when the field declares none (which leaves the manager's stored filters alone).
 */
function resolveFilters(
  spec: FieldSpec,
  variables: Variables,
): Readonly<Record<string, unknown>> | undefined {
  if (spec.filters === undefined) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(spec.filters)) {
    out[name] = evaluateValue(value, variables);
  }
  return out;
}

/** The membership ids of a connection list: one per `edges[].node` (§7.4). */
function connectionNodeIds(
  state: WriteState,
  spec: FieldSpec,
  connection: Readonly<Record<string, unknown>>,
  connectionId: RecordId,
): RecordId[] {
  const edgesName = responseKeyFor(spec.selection, 'edges');
  if (edgesName === undefined) {
    return [];
  }
  const edges = connection[edgesName];
  if (!Array.isArray(edges)) {
    return [];
  }
  const edgesField = spec.selection?.fields?.[edgesName];
  const nodeName = responseKeyFor(edgesField?.selection, 'node');
  if (nodeName === undefined) {
    return [];
  }
  const nodeSpec = edgesField?.selection?.fields?.[nodeName];
  const ids: RecordId[] = [];
  for (const edge of edges) {
    const node = asRecord(asRecord(edge)?.[nodeName]);
    if (node === null) {
      continue;
    }
    const type =
      nodeSpec !== undefined &&
      nodeSpec.abstractFields !== undefined &&
      typeof node['__typename'] === 'string'
        ? node['__typename']
        : (nodeSpec?.type ?? spec.list?.type ?? spec.type);
    ids.push(recordIdFor(state.context.config, type, node) ?? connectionId);
  }
  return ids;
}

/**
 * The selection to write into a target record: for an abstract field, the base selection merged with
 * the branch that matched the payload's concrete type (§3.2).
 */
export function selectionForWrite(spec: FieldSpec, type: string): SubscriptionSelection {
  const base = spec.selection ?? {};
  const branch = spec.abstractFields?.[type];
  if (branch === undefined) {
    return base;
  }
  return {
    fields: { ...base.fields, ...branch.fields },
    fragments: { ...base.fragments, ...branch.fragments },
    abstractFields: { ...base.abstractFields, ...branch.abstractFields },
  };
}

/** The concrete type of a payload: the `__typename` for an abstract selection, else the field type. */
export function concreteType(spec: FieldSpec, value: Readonly<Record<string, unknown>>): string {
  if (spec.abstractFields !== undefined) {
    const typename = value['__typename'];
    if (typeof typename === 'string') {
      return typename;
    }
  }
  return spec.type;
}

/** `true` when the field must be addressable as a record whatever its element type is. */
function needsRecord(spec: FieldSpec): boolean {
  return spec.pagination !== undefined || spec.list !== undefined;
}

/** The merge direction this write applies to a field, or `null` when there is none (§6.8). */
function mergeDirection(state: WriteState, spec: FieldSpec): 'append' | 'prepend' | null {
  if (spec.updates === undefined || state.applyUpdates.length === 0) {
    return null;
  }
  return spec.updates.find((entry) => state.applyUpdates.includes(entry)) ?? null;
}

/** A scalar with `append` moves forward; one with `prepend` keeps the older value (pageInfo). */
function mergeScalar(
  state: WriteState,
  spec: FieldSpec,
  before: ResolvedField,
  value: unknown,
): unknown {
  const direction = mergeDirection(state, spec);
  if (direction === null || !before.found) {
    return value;
  }
  return direction === 'append' ? value : (before.value ?? value);
}

const KEY_LIKE_FIELDS = ['id', 'slug', 'key', 'uuid', 'uid', 'code', 'name'] as const;

function mergeInlineSingle(
  state: WriteState,
  selection: SubscriptionSelection,
  before: ResolvedField,
  incoming: Readonly<Record<string, unknown>>,
  type: string,
  recordId: RecordId,
  fieldKey: string,
): Readonly<Record<string, unknown>> {
  if (!before.found || before.link || !isRecord(before.value)) {
    return incoming;
  }
  const previous = before.value;
  if (!sameTypename(previous, incoming)) {
    return incoming;
  }
  const selected = selectedFieldNames(state, selection);
  const mergeAllowed = state.context.mergeTypes.has(type);
  if (!mergeAllowed && hasSelectionMismatch(previous, incoming, selected)) {
    warnEmbeddedSelectionMismatch(type, recordId, fieldKey);
  }
  if (!mergeAllowed && !overlappingScalarsAgree(previous, incoming)) {
    return incoming;
  }
  return mergeInlineRecords(state, selection, previous, incoming, selected);
}

/** Merges an inlined array with the array already stored in the same place. */
function mergeInlineArray(
  state: WriteState,
  spec: FieldSpec,
  before: ResolvedField,
  value: readonly unknown[],
  recordId: RecordId,
  fieldKey: string,
): readonly unknown[] {
  if (!before.found || before.link || !Array.isArray(before.value)) {
    return value;
  }
  const previous = before.value;
  const direction = mergeDirection(state, spec);
  if (direction !== null) {
    return direction === 'append' ? [...previous, ...value] : [...value, ...previous];
  }
  const selection = spec.selection ?? {};
  const outcome = mergeInlineArrayElements(state, selection, previous, value);
  if (outcome.selectionMismatch && !state.context.mergeTypes.has(spec.type)) {
    warnEmbeddedSelectionMismatch(spec.type, recordId, fieldKey);
  }
  return outcome.merged;
}

function mergeInlineArrayElements(
  state: WriteState,
  selection: SubscriptionSelection,
  previous: readonly unknown[],
  incoming: readonly unknown[],
): { readonly merged: readonly unknown[]; readonly selectionMismatch: boolean } {
  if (previous.length === 0 || incoming.length === 0) {
    return { merged: incoming, selectionMismatch: false };
  }

  const selected = selectedFieldNames(state, selection);
  const keyField = findUniqueKeyLikeField(previous, incoming);
  if (keyField !== null) {
    const byKey = new Map<string | number, Readonly<Record<string, unknown>>>();
    for (const item of previous) {
      if (isRecord(item)) {
        const key = item[keyField];
        if (typeof key === 'string' || typeof key === 'number') {
          byKey.set(key, item);
        }
      }
    }
    let selectionMismatch = false;
    const merged = incoming.map((item) => {
      if (!isRecord(item)) {
        return item;
      }
      const key = item[keyField];
      const match = typeof key === 'string' || typeof key === 'number' ? byKey.get(key) : undefined;
      if (match === undefined || !sameTypename(match, item)) {
        return item;
      }
      if (hasSelectionMismatch(match, item, selected)) {
        selectionMismatch = true;
      }
      return mergeInlineRecords(state, selection, match, item, selected);
    });
    return { merged, selectionMismatch };
  }

  if (previous.length === incoming.length) {
    let selectionMismatch = false;
    let canMergePositionally = true;
    const fingerprints = new Set<string>();
    let recordCount = 0;

    for (let index = 0; index < incoming.length; index += 1) {
      const prior = previous[index];
      const item = incoming[index];
      if (prior === null && item === null) {
        continue;
      }
      if (!isRecord(prior) || !isRecord(item) || !sameTypename(prior, item)) {
        canMergePositionally = false;
        continue;
      }
      recordCount += 1;
      if (hasSelectionMismatch(prior, item, selected)) {
        selectionMismatch = true;
      }
      const fingerprint = agreeingScalarFingerprint(prior, item);
      if (fingerprint === null) {
        canMergePositionally = false;
        continue;
      }
      if (fingerprints.has(fingerprint)) {
        canMergePositionally = false;
      }
      fingerprints.add(fingerprint);
    }

    if (!canMergePositionally || recordCount === 0) {
      return { merged: incoming, selectionMismatch };
    }

    const merged = incoming.map((item, index) => {
      const prior = previous[index];
      if (!isRecord(prior) || !isRecord(item)) {
        return item;
      }
      return mergeInlineRecords(state, selection, prior, item, selected);
    });
    return { merged, selectionMismatch };
  }

  const samplePrevious = previous.find((entry) => isRecord(entry));
  const sampleIncoming = incoming.find((entry) => isRecord(entry));
  const selectionMismatch =
    samplePrevious !== undefined &&
    sampleIncoming !== undefined &&
    sameTypename(samplePrevious, sampleIncoming) &&
    hasSelectionMismatch(samplePrevious, sampleIncoming, selected);

  return { merged: incoming, selectionMismatch };
}

function mergeInlineRecords(
  state: WriteState,
  selection: SubscriptionSelection,
  previous: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
  selected: ReadonlySet<string>,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(previous)) {
    if (!selected.has(key)) {
      out[key] = value;
    }
  }
  const fields = selection.fields ?? {};
  for (const [key, value] of Object.entries(incoming)) {
    const prior = previous[key];
    const nestedField = fields[key];
    const nestedSelection = nestedField?.selection;
    const nestedMergeAllowed =
      nestedField !== undefined && state.context.mergeTypes.has(nestedField.type);
    if (
      nestedSelection !== undefined &&
      isRecord(prior) &&
      isRecord(value) &&
      sameTypename(prior, value) &&
      (nestedMergeAllowed || overlappingScalarsAgree(prior, value))
    ) {
      out[key] = mergeInlineRecords(
        state,
        nestedSelection,
        prior,
        value,
        selectedFieldNames(state, nestedSelection),
      );
    } else if (nestedSelection !== undefined && Array.isArray(prior) && Array.isArray(value)) {
      out[key] = mergeInlineArrayElements(state, nestedSelection, prior, value).merged;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function selectedFieldNames(
  state: WriteState,
  selection: SubscriptionSelection,
): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (current: SubscriptionSelection, currentState: WriteState): void => {
    for (const [name, spec] of Object.entries(current.fields ?? {})) {
      if (isIncluded(spec, currentState.variables)) {
        names.add(name);
      }
    }
    for (const [name, spread] of Object.entries(current.fragments ?? {})) {
      if (spread.when !== undefined && !whenSatisfied(spread.when, currentState.variables)) {
        continue;
      }
      if (!isIncluded(spread, currentState.variables)) {
        continue;
      }
      const fragment = currentState.context.fragments.get(name);
      if (fragment !== undefined) {
        visit(fragment, spreadState(currentState, spread));
      }
    }
  };
  visit(selection, state);
  return names;
}

function findUniqueKeyLikeField(
  previous: readonly unknown[],
  incoming: readonly unknown[],
): string | null {
  for (const field of KEY_LIKE_FIELDS) {
    if (hasUniquePrimitiveKey(previous, field) && hasUniquePrimitiveKey(incoming, field)) {
      return field;
    }
  }
  return null;
}

function hasUniquePrimitiveKey(items: readonly unknown[], field: string): boolean {
  const seen = new Set<string | number>();
  let recordCount = 0;
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    recordCount += 1;
    const value = item[field];
    if (typeof value !== 'string' && typeof value !== 'number') {
      return false;
    }
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
  }
  return recordCount > 0;
}

function sameTypename(
  previous: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
): boolean {
  const left = previous['__typename'];
  const right = incoming['__typename'];
  return typeof left !== 'string' || typeof right !== 'string' || left === right;
}

function overlappingScalarsAgree(
  previous: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
): boolean {
  for (const [key, value] of Object.entries(incoming)) {
    if (key === '__typename' || !Object.hasOwn(previous, key)) {
      continue;
    }
    const prior = previous[key];
    const incomingIsScalar = value === null || typeof value !== 'object';
    const priorIsScalar = prior === null || typeof prior !== 'object';
    if (incomingIsScalar && priorIsScalar && !Object.is(prior, value)) {
      return false;
    }
  }
  return true;
}

function agreeingScalarFingerprint(
  previous: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
): string | null {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(incoming)) {
    if (key === '__typename' || !Object.hasOwn(previous, key)) {
      continue;
    }
    const prior = previous[key];
    const incomingIsScalar = value === null || typeof value !== 'object';
    const priorIsScalar = prior === null || typeof prior !== 'object';
    if (!incomingIsScalar || !priorIsScalar) {
      continue;
    }
    if (!Object.is(prior, value)) {
      return null;
    }
    entries.push([key, encodeScalarIdentity(value)]);
  }
  if (entries.length === 0) {
    return null;
  }
  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify(entries);
}

function encodeScalarIdentity(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return 'number:NaN';
    }
    return Object.is(value, -0) ? 'number:-0' : `number:${value}`;
  }
  if (typeof value === 'string') {
    return `string:${value}`;
  }
  if (typeof value === 'boolean') {
    return `boolean:${value}`;
  }
  if (typeof value === 'bigint') {
    return `bigint:${value}`;
  }
  return `other:${JSON.stringify(value)}`;
}

function hasSelectionMismatch(
  previous: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
  selected: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(previous)) {
    if (key !== '__typename' && !selected.has(key)) {
      return true;
    }
  }
  for (const key of Object.keys(incoming)) {
    if (key !== '__typename' && !Object.hasOwn(previous, key)) {
      return true;
    }
  }
  return false;
}

function warnEmbeddedSelectionMismatch(type: string, recordId: RecordId, fieldKey: string): void {
  if (!DEV) return;
  devWarn(
    `Two selections wrote different fields into the embedded "${type}" value at ${recordId}.${fieldKey}.`,
    `Configure keys for "${type}" in flamme.config.ts (or @key on the schema type) so each instance is normalized as a record.`,
  );
}

/** Merges a link array with the ids already stored, honouring the field's direction metadata. */
function mergeLinkArray(
  state: WriteState,
  spec: FieldSpec,
  before: ResolvedField,
  targets: readonly (RecordId | null)[],
): (RecordId | null)[] {
  const direction = mergeDirection(state, spec);
  if (direction === null || !before.found || !before.link || !Array.isArray(before.value)) {
    return [...targets];
  }
  const previous = before.value.filter(
    (entry): entry is RecordId | null => typeof entry === 'string' || entry === null,
  );
  return direction === 'append' ? [...previous, ...targets] : [...targets, ...previous];
}

/** Marshals optimistic scalar leaves back to wire format so storage stays JSON-safe. */
function marshalOptimistic(state: WriteState, spec: FieldSpec, value: unknown): unknown {
  if (!state.optimistic || state.scalars === undefined) {
    return value;
  }
  return marshalScalarValue(value, spec.type, spec.modifiers, state.scalars);
}

/**
 * Records one written field. A field whose value did not change is written but is *not* reported as
 * a change: that is what keeps a mutation payload that re-states `id`/`__typename` from dirtying
 * every key that selects them, and it is what the §6.12 worked example asserts (the `ToggleFavorite`
 * payload writes `Species:1.id` and only the key that selected `favorite` is dirty).
 */
function mark(
  state: WriteState,
  recordId: RecordId,
  fieldKey: string,
  before: ResolvedField,
  after = state.context.storage.resolve(recordId, fieldKey),
): void {
  state.fields.add(fieldKey);
  if (
    !before.found ||
    !after.found ||
    before.link !== after.link ||
    !sameValue(before.value, after.value)
  ) {
    state.changes.set(`${recordId}\u0000${fieldKey}`, [recordId, fieldKey]);
  }
  state.context.stale.markFresh(recordId, fieldKey, state.layer.id);
}

/** `Object.is`, with a shallow comparison for the link arrays the storage copies on write. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((entry, index) => Object.is(entry, right[index]))
    );
  }
  return false;
}

/** Records one touched record for the GC and the result's `records` list. */
function touch(state: WriteState, recordId: RecordId): void {
  if (!state.records.has(recordId)) {
    state.records.add(recordId);
    state.context.gc?.touch(recordId);
  }
}
