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
import type {
  EmbeddedMergeCapability,
  ListsCapability,
  ListsWriteHelpers,
  ScalarsCapability,
} from '../capabilities.js';
import { isIncluded, whenSatisfied } from '../directives.js';
import type { ScalarCodecs } from '../scalars.js';
import type { FieldRef, WriteContext, WriteOutcome } from './internal.js';
import { evaluateArguments } from './read.js';
import { asRecord, computeID, evaluateKey, isRecord, recordIdFor } from './keys.js';
import type { ResolvedField } from './core-storage.js';

declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;
declare const FLAMME_CAP_EMBEDDED_MERGE: boolean | undefined;
declare const FLAMME_CAP_ABSTRACT: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;

const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;
const CAP_EMBEDDED_MERGE: boolean =
  typeof FLAMME_CAP_EMBEDDED_MERGE === 'undefined' || FLAMME_CAP_EMBEDDED_MERGE;
const CAP_ABSTRACT: boolean = typeof FLAMME_CAP_ABSTRACT === 'undefined' || FLAMME_CAP_ABSTRACT;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
const CAP_INLINE: boolean = CAP_EMBEDDED_MERGE || CAP_ABSTRACT;

/** Per-write mutable state: the layer to write into, the merge directions and the touched sets. */
interface WriteState {
  readonly context: WriteContext;
  readonly lists: ListsCapability | null;
  readonly scalarsCap: ScalarsCapability | null;
  readonly embeddedMerge: EmbeddedMergeCapability | null;
  readonly variables: Variables;
  readonly layer: CacheLayer;
  readonly optimistic: boolean;
  readonly scalars: ScalarCodecs | undefined;
  readonly applyUpdates: readonly ('append' | 'prepend')[];
  readonly records: Set<RecordId>;
  readonly fields: Set<string>;
  readonly changes: FieldRef[];
}

/** Walks a payload and a selection together, writing every field they agree on. */
export function writeSelection(context: WriteContext, options: WriteOptions): WriteOutcome {
  const scalarsCap = CAP_SCALARS ? (context.capabilities?.scalars ?? null) : null;
  const state: WriteState = {
    context,
    lists: CAP_LISTS ? (context.capabilities?.lists ?? null) : null,
    scalarsCap,
    embeddedMerge: CAP_EMBEDDED_MERGE ? (context.capabilities?.embeddedMerge ?? null) : null,
    variables: options.variables ?? {},
    layer: options.layer ?? context.storage.baseLayer(),
    optimistic: options.optimistic === true,
    scalars:
      scalarsCap === null ? undefined : scalarsCap.merge(options.scalars, context.config.scalars),
    applyUpdates: options.applyUpdates ?? [],
    records: new Set(),
    fields: new Set(),
    changes: [],
  };

  writeRecord(state, options.selection, options.parent ?? '_ROOT_', options.data);

  return {
    records: [...state.records],
    fields: [...state.fields],
    changes: state.changes,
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

  if (CAP_FRAGMENTS) {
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
  }

  if (CAP_ABSTRACT && selection.abstractFields !== undefined) {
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

function listsWriteHelpers(state: WriteState): ListsWriteHelpers {
  return {
    context: state.context,
    variables: state.variables,
    layer: state.layer,
    applyUpdates: state.applyUpdates,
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
    const scalar =
      CAP_LISTS &&
      state.lists !== null &&
      spec.updates !== undefined &&
      state.applyUpdates.length > 0
        ? state.lists.mergeScalar(listsWriteHelpers(state), spec, before, raw)
        : raw;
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
    if (CAP_LISTS && state.lists !== null && state.layer === state.context.storage.baseLayer()) {
      if (spec.list !== undefined) {
        state.lists.forgetSite(listsWriteHelpers(state), spec.list.name, recordId, fieldKey);
      } else if (
        before.found &&
        !before.link &&
        (isRecord(before.value) || Array.isArray(before.value))
      ) {
        state.lists.forgetEmbeddedLists(
          listsWriteHelpers(state),
          spec.selection,
          recordId,
          fieldKey,
        );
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
  if (CAP_INLINE && id === null && !needsRecord(spec)) {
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
  if (CAP_LISTS && state.lists !== null && spec.list?.connection === true) {
    state.lists.recordConnectionList(
      listsWriteHelpers(state),
      spec,
      recordId,
      fieldKey,
      target,
      single,
    );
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
  const entries: (null | {
    readonly single: Readonly<Record<string, unknown>>;
    readonly type: string;
    readonly id: RecordId | null;
  })[] = [];
  let hasKeyed = false;
  let allNull = value.length > 0;
  for (const element of value) {
    if (element === null) {
      entries.push(null);
      continue;
    }
    allNull = false;
    const single = asRecord(element);
    if (single === null) continue;
    const type = concreteType(spec, single);
    const id = recordIdFor(state.context.config, type, single);
    if (id !== null) hasKeyed = true;
    entries.push({ single, type, id });
  }
  const hasConfiguredKey = state.context.config.keys?.[spec.type] !== undefined;
  const links =
    (before.found && before.link && Array.isArray(before.value)) ||
    hasKeyed ||
    (allNull && hasConfiguredKey);

  if (CAP_INLINE && !links && (value.length > 0 || !hasConfiguredKey)) {
    const inlined = value.map((element, index) => {
      const single = asRecord(element);
      return single === null
        ? element
        : inlineComposite(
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
    if (CAP_LISTS && state.lists !== null && spec.list !== undefined) {
      state.lists.seedMembership(listsWriteHelpers(state), spec, [], null, recordId);
    }
    return;
  }

  const targets: (RecordId | null)[] = [];
  for (const entry of entries) {
    if (entry === null) {
      targets.push(null);
      continue;
    }
    const target =
      entry.id ?? `${entry.type}:${computeID(state.context.config, entry.type, entry.single)}`;
    targets.push(target);
    writeRecord(state, selectionForWrite(spec, entry.type), target, entry.single);
  }

  let merged: (RecordId | null)[];
  if (
    CAP_LISTS &&
    state.lists !== null &&
    spec.updates !== undefined &&
    state.applyUpdates.length > 0
  ) {
    merged = state.lists.mergeLinkArray(listsWriteHelpers(state), spec, before, targets);
  } else if (CAP_PAGINATE && spec.updates !== undefined && state.applyUpdates.length > 0) {
    const dir = pageMergeDirection(spec, state.applyUpdates);
    const prev = before.found && before.link && Array.isArray(before.value) ? before.value : null;
    merged =
      dir === null || prev === null
        ? targets
        : dir === 'append'
          ? [...prev, ...targets]
          : [...targets, ...prev];
  } else {
    merged = targets;
  }
  state.context.storage.setLink(recordId, fieldKey, merged, state.layer);
  mark(state, recordId, fieldKey, before);

  if (CAP_LISTS && state.lists !== null && spec.list !== undefined) {
    const helpers = listsWriteHelpers(state);
    const mergedIds = merged.filter((id): id is RecordId => id !== null);
    const targetIds = targets.filter((id): id is RecordId => id !== null);
    const direction = state.lists.mergeDirection(helpers, spec);
    state.lists.seedMembership(helpers, spec, mergedIds, direction, recordId);
    state.lists.reconcileOffsetPage(helpers, spec, targetIds, direction);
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
    if (CAP_LISTS && state.lists !== null && state.layer === state.context.storage.baseLayer()) {
      if (spec.list !== undefined) {
        state.lists.forgetSite(
          listsWriteHelpers(state),
          spec.list.name,
          ownerRecordId,
          fullFieldKey,
        );
      } else {
        state.lists.forgetEmbeddedLists(
          listsWriteHelpers(state),
          spec.selection,
          ownerRecordId,
          fullFieldKey,
        );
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
    if (CAP_LISTS && state.lists !== null && spec.list !== undefined && !spec.list.connection) {
      const helpers = listsWriteHelpers(state);
      const ids = written.filter((entry): entry is RecordId => typeof entry === 'string');
      state.lists.seedMembership(
        helpers,
        spec,
        ids,
        state.lists.mergeDirection(helpers, spec),
        ownerRecordId,
      );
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
  if (CAP_LISTS && state.lists !== null && spec.list?.connection === true) {
    state.lists.recordConnectionList(
      listsWriteHelpers(state),
      spec,
      ownerRecordId,
      fullFieldKey,
      target,
      single,
    );
  }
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

/**
 * The selection to write into a target record: for an abstract field, the base selection merged with
 * the branch that matched the payload's concrete type (§3.2).
 */
export function selectionForWrite(spec: FieldSpec, type: string): SubscriptionSelection {
  const base = spec.selection ?? {};
  if (!CAP_ABSTRACT) {
    return base;
  }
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
  if (CAP_ABSTRACT && spec.abstractFields !== undefined) {
    const typename = value['__typename'];
    if (typeof typename === 'string') {
      return typename;
    }
  }
  return spec.type;
}

/** `true` when the field must be addressable as a record whatever its element type is. */
function needsRecord(spec: FieldSpec): boolean {
  return (CAP_PAGINATE && spec.pagination !== undefined) || (CAP_LISTS && spec.list !== undefined);
}

function mergeInlineSingle(
  state: WriteState,
  selection: SubscriptionSelection,
  before: ResolvedField,
  incoming: Readonly<Record<string, unknown>>,
  type: string,
  recordId: RecordId,
  fieldKey: string,
): Readonly<Record<string, unknown>> {
  if (!CAP_EMBEDDED_MERGE || state.embeddedMerge === null) {
    return incoming;
  }
  return state.embeddedMerge.mergeSingle(
    {
      variables: state.variables,
      fragments: state.context.fragments,
      mergeTypes: state.context.mergeTypes,
    },
    selection,
    before,
    incoming,
    type,
    recordId,
    fieldKey,
  );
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
  const direction =
    CAP_LISTS && state.lists !== null && spec.updates !== undefined && state.applyUpdates.length > 0
      ? state.lists.mergeDirection(listsWriteHelpers(state), spec)
      : CAP_PAGINATE
        ? pageMergeDirection(spec, state.applyUpdates)
        : null;
  if (direction !== null) {
    return direction === 'append' ? [...previous, ...value] : [...value, ...previous];
  }
  if (!CAP_EMBEDDED_MERGE || state.embeddedMerge === null) {
    return value;
  }
  return state.embeddedMerge.mergeArray(
    {
      variables: state.variables,
      fragments: state.context.fragments,
      mergeTypes: state.context.mergeTypes,
    },
    spec,
    previous,
    value,
    recordId,
    fieldKey,
  );
}

function pageMergeDirection(
  spec: FieldSpec,
  applyUpdates: readonly ('append' | 'prepend')[],
): 'append' | 'prepend' | null {
  if (spec.updates === undefined || applyUpdates.length === 0) {
    return null;
  }
  for (const dir of applyUpdates) {
    if (spec.updates.includes(dir)) {
      return dir;
    }
  }
  return null;
}

/** Marshals optimistic scalar leaves back to wire format so storage stays JSON-safe. */
function marshalOptimistic(state: WriteState, spec: FieldSpec, value: unknown): unknown {
  if (
    !CAP_SCALARS ||
    !state.optimistic ||
    state.scalarsCap === null ||
    state.scalars === undefined
  ) {
    return value;
  }
  return state.scalarsCap.marshal(value, spec.type, spec.modifiers, state.scalars);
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
    state.changes.push([recordId, fieldKey]);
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
