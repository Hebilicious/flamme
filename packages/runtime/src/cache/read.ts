/**
 * `read`: the selection walker (§6.4, §6.5, D3).
 *
 * One function walks a selection against the storage and produces both the value graph and the
 * `(record, field)` pairs it resolved, because the subscription registry needs the pairs for
 * field-level invalidation and the two must never disagree about what a read touched. Masking,
 * structural sharing and loading frames are all decided here, per field, in one pass.
 */
import type {
  DirectiveSpec,
  FieldSpec,
  FragmentReference,
  GraphQLValue,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { CacheLayer, ReadOptions, ReadResult } from '../cache.js';
import { markLoadingFrame, PendingValue } from '../loading.js';
import { fragmentKey } from '../mask.js';
import type { FieldRef, ReadContext } from './internal.js';
import { asRecord, evaluateKey, isRecord, keyFieldsForType } from './keys.js';
import { LIST_IDS_FIELD, listRecordId } from './lists.js';

/** The mutable state of one read; `refs` is the field list the registry indexes. */
interface ReadState {
  readonly context: ReadContext;
  readonly mask: boolean;
  readonly variables: Variables;
  readonly top: CacheLayer | undefined;
  readonly refs: FieldRef[];
  partial: boolean;
  stale: boolean;
}

/** The value of one field plus whether it was absent (which is what `partial` means). */
interface FieldValue {
  readonly missing: boolean;
  readonly value: unknown;
}

const MISSING: FieldValue = { missing: true, value: undefined };

/** Walks a selection against the storage and returns the masked value plus the resolved fields. */
export function readSelection(context: ReadContext, options: ReadOptions): ReadResult<unknown> {
  const parent = options.parent ?? '_ROOT_';
  const state = createState(context, options);

  if (options.loading === true) {
    const frame = buildFrame(state, options.selection, parent, true);
    return {
      data: frame,
      partial: false,
      stale: false,
      hasData: frame !== null,
      readFields: fieldKeys(state.refs),
    };
  }

  const outcome = readRecord(state, options.selection, parent, options.previous);
  return {
    data: outcome,
    partial: state.partial,
    stale: state.stale,
    hasData: outcome !== null,
    readFields: fieldKeys(state.refs),
  };
}

/** The subscription registry's reader: the same walk, with the field pairs the index needs. */
export function readForSubscription(
  context: ReadContext,
  options: {
    readonly selection: SubscriptionSelection;
    readonly parent: RecordId;
    readonly variables: Variables;
    readonly previous?: unknown;
  },
): { data: unknown; refs: readonly FieldRef[] } {
  const parent = options.parent;
  const state = createState(context, options);
  const data = readRecord(state, options.selection, parent, options.previous);
  return { data, refs: state.refs };
}

/**
 * Reads one record: the parent's own visible fields in selection order, the ` $fragments` marker,
 * and structurally shared containers (§6.5).
 */
function readRecord(
  state: ReadState,
  selection: SubscriptionSelection,
  recordId: RecordId,
  previous: unknown,
): Record<string, unknown> | null {
  if (!state.context.storage.hasRecord(recordId, state.top)) {
    // A missing record still resolves *which* fields the selection reads. Returning without the
    // refs (the pre-fix behaviour) dropped the key from the registry's reverse index, so a later
    // write of the record could never dirty it again (C1): the index has to outlive the data.
    pushSelectionRefs(state, selection, recordId);
    state.partial = true;
    return null;
  }

  const out: Record<string, unknown> = {};
  let found = 0;

  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (state.mask && spec.visible !== true) {
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    const fieldKey = evaluateKey(spec.keyRaw, state.variables);
    state.refs.push([recordId, fieldKey]);
    markStale(state, recordId, fieldKey);

    const result = readField(state, spec, recordId, fieldKey, previousValue(previous, name));
    if (result.missing) {
      state.partial = true;
      if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    found += 1;
    out[name] = result.value;
  }

  // The marker is the **masked** read's channel to a child fragment (§3.5, §6.4): an unmasked read
  // inlines the spread's fields instead (`$unmasked` declares no marker), so it must not carry one.
  if (state.mask && selection.fragments !== undefined && Object.keys(selection.fragments).length > 0) {
    out[fragmentKey] = reuseMarker(
      previousValue(previous, fragmentKey),
      buildMarker(selection, recordId, state.variables, false),
    );
    found += 1;
  }

  if (found === 0) {
    return null;
  }
  return reuse(previous, out);
}

/**
 * The `(record, field)` pairs a selection reads from one record, for a record that is not there yet.
 *
 * Masking and `@include`/`@skip` are honoured exactly as the value walk honours them, so the index a
 * missing record leaves behind is the index a present one would have produced (C1).
 */
function pushSelectionRefs(
  state: ReadState,
  selection: SubscriptionSelection,
  recordId: RecordId,
): void {
  for (const spec of Object.values(selection.fields ?? {})) {
    if (state.mask && spec.visible !== true) {
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    if (spec.list !== undefined) {
      state.refs.push([listRecordId(spec.list.name), LIST_IDS_FIELD]);
      continue;
    }
    state.refs.push([recordId, evaluateKey(spec.keyRaw, state.variables)]);
  }
}

/** One field: a list, an inline embedded value, a link, or a scalar. */
function readField(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId,
  fieldKey: string,
  previous: unknown,
): FieldValue {
  if (spec.list !== undefined && !spec.list.connection) {
    return readListField(state, spec, previous);
  }

  const resolved = state.context.storage.resolve(recordId, fieldKey, state.top);
  if (!resolved.found) {
    return MISSING;
  }

  if (!resolved.link) {
    // an inlined embedded value (or a scalar): a plain JSON object, array or primitive
    const value = resolved.value;
    if (spec.selection === undefined) {
      // A stored array/object is handed out as a frozen copy, never as the cache's own value: a
      // component that mutates what it was given would otherwise rewrite the cache with no write
      // and no invalidation (`review-slice34-adversarial.md` M8). Identity is preserved across
      // reads through `previous`, so structural sharing (§6.5 rule 1) still holds.
      return { missing: false, value: copyLeaf(value, previous) };
    }
    return { missing: false, value: readInline(state, spec, value, previous) };
  }

  if (!isLinkValue(resolved.value)) {
    return { missing: false, value: null };
  }
  const link = resolved.value;
  if (link === null) {
    return { missing: false, value: null };
  }
  if (spec.selection === undefined) {
    // a link to a keyed record read without a sub-selection is a plain reference; an id *array*
    // (an inline `[String!]` field) is copied for the same reason as above
    return { missing: false, value: copyLeaf(link, previous) };
  }
  if (isStringArray(link)) {
    const elements = link.map((target, index) =>
      readRecord(state, selectionFor(state, spec, target), target, previousValue(previous, index)),
    );
    return { missing: false, value: reuseArray(previous, elements) };
  }

  const target = readRecord(state, selectionFor(state, spec, link), link, previous);
  return { missing: false, value: target === null ? null : freeze(target) };
}

/** `true` when a resolved link value is a record id, a record id array or `null`. */
function isLinkValue(value: unknown): value is string | readonly string[] | null {
  return (
    typeof value === 'string' ||
    value === null ||
    (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
  );
}

/** `Array.isArray` narrowed to a string array (the storage's link-array shape). */
function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value);
}

/** A `@list` field reads its membership array, not the payload's stale link array (§6.7). */
function readListField(state: ReadState, spec: FieldSpec, previous: unknown): FieldValue {
  const list = spec.list;
  if (list === undefined) {
    return MISSING;
  }
  state.refs.push([listRecordId(list.name), LIST_IDS_FIELD]);
  const ids = state.context.lists.ids(list.name);
  const elements = ids.map((id, index) =>
    readRecord(state, selectionFor(state, spec, id), id, previousValue(previous, index)),
  );
  return { missing: false, value: reuseArray(previous, elements) };
}

/** Reads an inlined embedded value, descending with the same selection and variable state. */
function readInline(state: ReadState, spec: FieldSpec, value: unknown, previous: unknown): unknown {
  if (Array.isArray(value)) {
    const elements = value.map((entry, index) =>
      entry !== null && typeof entry === 'object'
        ? readInline(state, spec, entry, previousValue(previous, index))
        : entry,
    );
    return reuseArray(previous, elements);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!isRecord(value)) {
    return value;
  }
  return freeze(readInlineObject(state, spec.selection ?? {}, value, previous));
}

/** The record-less twin of `readRecord`: masked fields over an inlined object (§6.4). */
function readInlineObject(
  state: ReadState,
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  previous: unknown,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let found = 0;
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (state.mask && spec.visible !== true) {
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    if (!(name in value)) {
      state.partial = true;
      if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    const raw = value[name];
    const field = readInline(state, spec, raw, previousValue(previous, name));
    found += 1;
    out[name] = field;
  }
  // No ` $fragments` marker here: an inlined object is not addressable as a record, so a reference
  // has no `parent` to point at. The compiler stops promising one at such a position (K1), and the
  // fragment's fields stay readable through the unmasked read, which inlines the spread (§6.4).
  if (found === 0) {
    // an inlined selection that resolved nothing reads as an empty object; `reuse` keeps its
    // identity stable across reads so every enclosing container keeps its own (§6.5 rule 1)
    return reuse(previous, {});
  }
  return reuse(previous, out);
}

/** A loading frame: placeholders instead of stored values, marked with the runtime symbol (D3). */
function buildFrame(
  state: ReadState,
  selection: SubscriptionSelection,
  recordId: RecordId | null,
  addressable: boolean,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let found = 0;
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (state.mask && spec.visible !== true) {
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    const fieldKey = recordId === null ? spec.keyRaw : evaluateKey(spec.keyRaw, state.variables);
    // a frame for a composite belongs to the *target* record, which is where a child fragment
    // subscribes: `species`'s frame carries the `Species:1` reference (§4.5.1, D3)
    const target = frameTarget(state, spec, recordId, fieldKey);

    if (spec.loading === undefined) {
      // a field outside the loading subtree keeps its stored value in the frame
      if (recordId === null) {
        continue;
      }
      state.refs.push([recordId, fieldKey]);
      const stored = readField(state, spec, recordId, fieldKey, undefined);
      if (stored.missing) {
        state.partial = true;
        continue;
      }
      out[name] = stored.value;
      found += 1;
      continue;
    }
    out[name] = placeholder(state, spec, target.id, addressable && target.addressable);
    found += 1;
  }

  if (state.mask && selection.fragments !== undefined && Object.keys(selection.fragments).length > 0) {
    // §7.1/§8.7: a frame keeps its `FragmentRef`s so it is assignable to a child's `$key`; a
    // composite the compiler does not promise a reference for keeps the key count the generated
    // frame type has and carries no marker (K1/K1c).
    const marker = buildMarker(selection, recordId, state.variables, true);
    if (addressable && Object.keys(marker).length > 0) {
      out[fragmentKey] = marker;
    }
    found += 1;
  }
  if (found === 0) {
    return null;
  }
  markLoadingFrame(out);
  return freeze(out);
}

/** Where a nested frame stands: the link target when the field is a record, else the parent. */
function frameTarget(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId | null,
  fieldKey: string,
): { readonly id: RecordId | null; readonly addressable: boolean } {
  if (recordId === null || spec.selection === undefined) {
    return { id: recordId, addressable: false };
  }
  const link = state.context.storage.getLink(recordId, fieldKey, state.top);
  if (typeof link === 'string') {
    return { id: link, addressable: true };
  }
  if (state.context.storage.has(recordId, fieldKey, state.top)) {
    // an inlined (embedded) value has no record of its own, and neither does anything below it
    return { id: recordId, addressable: false };
  }
  // nothing written yet: the artifact's key configuration is the only signal the runtime has
  return {
    id: recordId,
    addressable: keyFieldsForType(state.context.config, spec.type).length > 0,
  };
}

/** One placeholder: `PendingValue`, or `depth` nested arrays of `count` of them (§7.2). */
function placeholder(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId | null,
  addressable: boolean,
): unknown {
  const meta = spec.loading?.list;
  const continues = spec.loading?.kind === 'continue' && spec.selection !== undefined;
  const build = (): unknown => {
    if (!continues) {
      return PendingValue;
    }
    return buildFrame(state, spec.selection ?? {}, recordId, addressable);
  };

  if (meta === undefined) {
    return build();
  }
  let nested: unknown = build;
  for (let level = 0; level < meta.depth; level += 1) {
    const inner = nested;
    nested = Array.from({ length: meta.count }, () => (typeof inner === 'function' ? inner() : inner));
  }
  return typeof nested === 'function' ? nested() : nested;
}

/**
 * ` $fragments`: one `{ parent, variables }` reference per spread, **flat**, keyed by
 * fragment name. This is the shape the generated types declare (`{ Name: FragmentRef }`,
 * §3.2/§9.2) and the path `useFragment` reads: `reference[' $fragments'][Name]` (§8.4).
 * A loading frame signals itself with `' $loadingFrame': true` on the composite, not
 * with a wrapper object here.
 */
function buildMarker(
  selection: SubscriptionSelection,
  recordId: RecordId | null,
  variables: Variables,
  loading: boolean,
): Record<string, FragmentReference> {
  const refs: Record<string, FragmentReference> = {};
  for (const [name, spec] of Object.entries(selection.fragments ?? {})) {
    if (loading && spec.loading !== true) {
      continue;
    }
    if (recordId === null) {
      continue;
    }
    refs[name] = { parent: recordId, variables: evaluateArguments(spec.arguments, variables) };
  }
  return refs;
}

/** `true` when a value is a flat marker previously built by this module. */
function isMarker(value: unknown): value is Record<string, FragmentReference> {
  return isRecord(value) && Object.values(value).every((entry) => isFragmentRefLike(entry));
}

/** Structural check for one `{ parent, variables }` entry of a flat marker. */
function isFragmentRefLike(value: unknown): boolean {
  return (
    isRecord(value) && typeof value['parent'] === 'string' && isRecord(value['variables'])
  );
}

/** Reuses the previous marker when its references are unchanged, so parents keep identity. */
function reuseMarker(
  previous: unknown,
  next: Record<string, FragmentReference>,
): Record<string, FragmentReference> {
  if (!isMarker(previous)) {
    return freeze(next);
  }
  const beforeNames = Object.keys(previous);
  const nextNames = Object.keys(next);
  if (beforeNames.length !== nextNames.length) {
    return freeze(next);
  }
  for (const name of nextNames) {
    const left = previous[name];
    const right = next[name];
    if (
      left === undefined ||
      right === undefined ||
      left.parent !== right.parent ||
      !sameVariables(left.variables, right.variables)
    ) {
      return freeze(next);
    }
  }
  return previous;
}

/** Shallow `Object.is` over a variables record. */
function sameVariables(left: Variables, right: Variables): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => Object.is(left[key], right[key]));
}

/** Evaluates a spread's artifact arguments against the parent's variables (§6.4). */
export function evaluateArguments(
  args: Readonly<Record<string, GraphQLValue>>,
  variables: Variables,
): Variables {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(args)) {
    out[name] = evaluateValue(value, variables);
  }
  return out;
}

function evaluateValue(value: GraphQLValue, variables: Variables): unknown {
  switch (value.kind) {
    case 'Variable':
      return variables[value.name];
    case 'IntValue':
    case 'FloatValue':
      return Number(value.value);
    case 'StringValue':
    case 'EnumValue':
      return value.value;
    case 'BooleanValue':
      return value.value;
    case 'NullValue':
      return null;
    case 'ListValue':
      return value.values.map((entry) => evaluateValue(entry, variables));
    case 'ObjectValue': {
      const out: Record<string, unknown> = {};
      for (const [name, entry] of Object.entries(value.fields)) {
        out[name] = evaluateValue(entry, variables);
      }
      return out;
    }
    default:
      return null;
  }
}

/** `@include`/`@skip`, evaluated against the read's variables (§6.4). */
function isIncluded(spec: FieldSpec, variables: Variables): boolean {
  for (const directive of spec.directives ?? []) {
    const when = directiveIf(directive, variables);
    if (when === null) {
      continue;
    }
    if (directive.name === 'include' && !when) {
      return false;
    }
    if (directive.name === 'skip' && when) {
      return false;
    }
  }
  return true;
}

function directiveIf(directive: DirectiveSpec, variables: Variables): boolean | null {
  const argument = directive.arguments['if'];
  if (argument === undefined) {
    return null;
  }
  const value = evaluateValue(argument, variables);
  return typeof value === 'boolean' ? value : null;
}

/** The concrete selection for a target record: the abstract branch's fields are merged in (§3.2). */
function selectionFor(state: ReadState, spec: FieldSpec, recordId: RecordId): SubscriptionSelection {
  const base = spec.selection ?? {};
  const branches = spec.abstractFields;
  if (branches === undefined) {
    return base;
  }
  const typename = state.context.storage.get(recordId, '__typename', state.top);
  const branch = typeof typename === 'string' ? branches[typename] : undefined;
  if (branch === undefined) {
    return base;
  }
  return mergeSelections(base, branch);
}

function mergeSelections(
  base: SubscriptionSelection,
  extra: SubscriptionSelection,
): SubscriptionSelection {
  return {
    fields: { ...base.fields, ...extra.fields },
    fragments: { ...base.fragments, ...extra.fragments },
    abstractFields: { ...base.abstractFields, ...extra.abstractFields },
  };
}

/** Reuses the previous object when every value in it is `Object.is`-equal (§6.5 rule 1). */
function reuse(previous: unknown, out: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(previous)) {
    return freeze(out);
  }
  const beforeKeys = Object.keys(previous);
  const afterKeys = Object.keys(out);
  if (beforeKeys.length !== afterKeys.length) {
    return freeze(out);
  }
  for (const key of afterKeys) {
    if (!Object.is(previous[key], out[key])) {
      return freeze(out);
    }
  }
  return previous;
}

/** Reuses the previous array when it has the same shape and every element is identical (§6.5). */
function reuseArray(previous: unknown, elements: readonly unknown[]): unknown {  if (Array.isArray(previous) && previous.length === elements.length) {
    let identical = true;
    for (let index = 0; index < elements.length; index += 1) {
      if (!Object.is(previous[index], elements[index])) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return previous;
    }
  }
  return freeze([...elements]);
}

function previousValue(previous: unknown, key: string | number): unknown {
  if (typeof key === 'number') {
    return Array.isArray(previous) ? previous[key] : undefined;
  }
  return isRecord(previous) ? previous[key] : undefined;
}

/** Freezes a container once; nested values freeze themselves as they are built. */
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
  }
  return value;
}

function markStale(state: ReadState, recordId: RecordId, field: string): void {
  if (state.context.stale.isStale(recordId, field, state.context.staleTime)) {
    state.stale = true;
  }
}

function fieldKeys(refs: readonly FieldRef[]): readonly string[] {
  const keys = new Set<string>();
  for (const [, field] of refs) {
    keys.add(field);
  }
  return [...keys];
}

function createState(
  context: ReadContext,
  options: {
    readonly mask?: boolean;
    readonly variables?: Variables;
    readonly layer?: CacheLayer;
  },
): ReadState {
  return {
    context,
    mask: options.mask ?? true,
    variables: options.variables ?? {},
    top: options.layer,
    refs: [],
    partial: false,
    stale: false,
  };
}

/**
 * A stored leaf value, copied and frozen when it is an object or an array.
 *
 * Scalars pass through. A composite is shared only when the read's `previous` snapshot already
 * holds an identical one, which is what keeps an unchanged row's identity (and therefore a
 * component's re-render count) stable across reads while never exposing the cache's own object.
 */
function copyLeaf(value: unknown, previous: unknown): unknown {
  if (Object.is(previous, value)) {
    return previous;
  }
  if (Array.isArray(value)) {
    return reuseArray(previous, value);
  }
  const current = asRecord(value);
  if (current === null) {
    // a scalar, a `Pending`, or a value the storage holds as-is: nothing to copy
    return value;
  }
  const previousRecord = asRecord(previous);
  if (previousRecord !== null) {
    const keys = Object.keys(current);
    if (
      keys.length === Object.keys(previousRecord).length &&
      keys.every((key) => Object.is(previousRecord[key], current[key]))
    ) {
      return previous;
    }
  }
  // a fresh plain record: a caller mutating it can never reach the stored object
  return freeze({ ...current });
}
