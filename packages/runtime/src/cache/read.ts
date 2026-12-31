/**
 * `read`: the selection walker (§6.4, §6.5, D3).
 *
 * One function walks a selection against the storage and produces both the value graph and the
 * `(record, field)` pairs it resolved, because the subscription registry needs the pairs for
 * field-level invalidation and the two must never disagree about what a read touched. Masking,
 * structural sharing and loading frames are all decided here, per field, in one pass.
 */
import type {
  FieldSpec,
  FragmentAliasSpec,
  FragmentReference,
  FragmentSpec,
  GraphQLValue,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { CacheLayer, ReadOptions, ReadResult } from '../cache.js';
import { evaluateValue, isDeferActive, isIncluded, whenSatisfied } from '../directives.js';
import { markLoadingFrame, PendingValue } from '../loading.js';
import { fragmentKey } from '../mask.js';
import { isClientDeferredReference, markClientDeferredReference } from '../deferred-lite.js';
import { REQUIRED_MISSING_TYPENAME, warnRequiredMissing } from '../required.js';
import { mergeScalars, unmarshalScalarValue, type ScalarCodecs } from '../scalars.js';
import type { FieldRef, ReadContext } from './internal.js';
import { evaluateKey, isRecord, keyFieldsForType } from './keys.js';
import { LIST_IDS_FIELD, listRecordId, opaqueListID } from './list-keys.js';

/** The mutable state of one read, including how to collect dependencies. */
interface ReadState {
  readonly context: ReadContext;
  readonly mask: boolean;
  readonly includeFragments: boolean;
  readonly checkFetch: boolean;
  readonly partialDocument: boolean;
  readonly deferredRequestId: number | undefined;
  readonly path: (string | number)[];
  readonly variables: Variables;
  readonly top: CacheLayer | undefined;
  readonly baseLayer: CacheLayer | undefined;
  readonly scalars: ScalarCodecs | undefined;
  readonly track: (record: RecordId, field: string) => void;
  lastPlanSelection?: SubscriptionSelection;
  lastPlan?: MaskedCheckPlan;
  lastSpreadsCovered: boolean;
  /**
   * How many levels below a connection field this read is, or `null` outside one.
   *
   * Houdini's `stepsFromConnection` (`cache/index.ts:1317-1336`): a connection field resets the
   * counter to 0, every descent increments it, and at 2 it stops counting. A `cursor` exactly one
   * step inside a connection is a compiler-injected value that a locally inserted edge never has,
   * so a missing one is not partial data.
   */
  stepsFromConnection: number | null;
  partial: boolean;
  fetchPartial: boolean;
  stale: boolean;
  missingField?: string;
  unannotatedMissing: boolean;
  optimisticTouched: boolean;
}

/** The value of one field plus whether it was absent (which is what `partial` means). */
interface FieldValue {
  readonly missing: boolean;
  readonly value: unknown;
  /** The value is null because a `@required` descendant collapsed, not because the cache holds null. */
  readonly cascaded?: boolean;
  /** Response path of a `@required` field whose stored `null` caused this cascade. */
  readonly requiredNullPath?: readonly (string | number)[];
}

/**
 * One record read: the value, and whether a `@required` field of this record was null or missing
 * (which the caller turns into a null at the nearest nullable position).
 */
interface RecordRead {
  readonly value: Record<string, unknown> | null;
  readonly cascaded: boolean;
  readonly requiredNullPath?: readonly (string | number)[];
}

const MISSING: FieldValue = { missing: true, value: undefined };

function cascadedField(requiredNullPath?: readonly (string | number)[]): FieldValue {
  return requiredNullPath === undefined
    ? { missing: false, value: null, cascaded: true }
    : { missing: false, value: null, cascaded: true, requiredNullPath };
}

/** Walks a selection against the storage and returns the masked value plus the resolved fields. */
export function readSelection(context: ReadContext, options: ReadOptions): ReadResult<unknown> {
  const parent = options.parent ?? '_ROOT_';
  const flatScalar = options.loading !== true && options.selection.scalarKeys !== undefined;
  const fields: Set<string> | string[] = flatScalar ? [] : new Set<string>();
  const state = createState(
    context,
    options,
    Array.isArray(fields) ? (_, field) => fields.push(field) : (_, field) => fields.add(field),
  );

  if (options.loading === true) {
    const frame = buildFrame(state, options.selection, parent, true);
    return {
      data: frame,
      partial: false,
      stale: false,
      hasData: frame !== null,
      readFields: Array.isArray(fields) ? fields : [...fields],
    };
  }

  const outcome = readRecord(state, options.selection, parent, options.previous);
  return {
    data: outcome.value,
    partial: state.partial,
    ...(options.checkFetch === true || state.fetchPartial
      ? { fetchPartial: state.partial || state.fetchPartial }
      : {}),
    stale: state.stale,
    hasData: outcome.value !== null,
    readFields: Array.isArray(fields) ? fields : [...fields],
    ...(outcome.requiredNullPath === undefined
      ? {}
      : { requiredNullPath: outcome.requiredNullPath }),
    ...(state.missingField === undefined ? {} : { missingField: state.missingField }),
    ...(state.unannotatedMissing ? { unannotatedMissing: true } : {}),
    ...(state.optimisticTouched ? { optimisticTouched: true } : {}),
  };
}

/** One-shot reads need neither a dependency index nor a loading frame. */
export function readData<T>(
  context: ReadContext,
  options: ReadOptions,
): Pick<
  ReadResult<T>,
  'data' | 'partial' | 'fetchPartial' | 'stale' | 'requiredNullPath' | 'missingField'
> {
  const state = createState(context, options, () => {});
  const outcome = readRecord(
    state,
    options.selection,
    options.parent ?? '_ROOT_',
    options.previous,
  );
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- T is the generated result of this selection
    data: outcome.value as T | null,
    partial: state.partial,
    ...(options.checkFetch === true || state.fetchPartial
      ? { fetchPartial: state.partial || state.fetchPartial }
      : {}),
    stale: state.stale,
    ...(outcome.requiredNullPath === undefined
      ? {}
      : { requiredNullPath: outcome.requiredNullPath }),
    ...(state.missingField === undefined ? {} : { missingField: state.missingField }),
    ...(state.unannotatedMissing ? { unannotatedMissing: true } : {}),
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
    readonly scalars?: ScalarCodecs;
  },
): { data: unknown; refs: readonly FieldRef[]; stale: boolean } {
  const parent = options.parent;
  const refs: FieldRef[] = [];
  const state = createState(context, options, (record, field) => refs.push([record, field]));
  const data = readRecord(state, options.selection, parent, options.previous).value;
  return { data, refs, stale: state.stale };
}

const hiddenOrFragmentCache = new WeakMap<SubscriptionSelection, boolean>();

function hasHiddenOrFragments(selection: SubscriptionSelection): boolean {
  const cached = hiddenOrFragmentCache.get(selection);
  if (cached !== undefined) {
    return cached;
  }
  let result = false;
  if (
    (selection.fragments !== undefined && Object.keys(selection.fragments).length > 0) ||
    (selection.fragmentAliases !== undefined && Object.keys(selection.fragmentAliases).length > 0)
  ) {
    result = true;
  }
  if (!result && selection.fields !== undefined) {
    for (const name in selection.fields) {
      if (!Object.hasOwn(selection.fields, name)) {
        continue;
      }
      const spec = selection.fields[name]!;
      if ((name !== '__typename' && spec.visible !== true) || spec.defer !== undefined) {
        result = true;
        break;
      }
      if (spec.selection !== undefined && hasHiddenOrFragments(spec.selection)) {
        result = true;
        break;
      }
      if (spec.abstractFields !== undefined) {
        for (const branch of Object.values(spec.abstractFields)) {
          if (hasHiddenOrFragments(branch)) {
            result = true;
            break;
          }
        }
        if (result) {
          break;
        }
      }
    }
  }
  if (!result && selection.abstractFields !== undefined) {
    for (const branch of Object.values(selection.abstractFields)) {
      if (hasHiddenOrFragments(branch)) {
        result = true;
        break;
      }
    }
  }
  hiddenOrFragmentCache.set(selection, result);
  return result;
}

function checkRecordComplete(
  context: ReadContext,
  selection: SubscriptionSelection,
  recordId: RecordId,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  if (!context.storage.hasRecord(recordId, top)) {
    return false;
  }

  selection = resolveRootAbstract(context.storage, selection, recordId, top);

  const fields = selection.fields;
  if (selection.scalarKeys !== undefined && stepsFromConnection !== 1) {
    for (let index = 0; index < selection.scalarKeys.length; index += 1) {
      const key = selection.scalarKeys[index]!;
      if (key === '__typename' && fields?.[key]?.visible !== true) {
        continue;
      }
      if (!context.storage.has(recordId, key, top)) {
        return false;
      }
    }
  } else if (fields !== undefined) {
    for (const name in fields) {
      if (!Object.hasOwn(fields, name)) {
        continue;
      }
      const spec = fields[name]!;
      if (name === '__typename' && spec.visible !== true) {
        continue;
      }
      if (!isIncluded(spec, variables)) {
        continue;
      }
      if (!checkFieldComplete(context, spec, recordId, variables, top, stepsFromConnection)) {
        return false;
      }
    }
  }

  return checkSpreadsComplete(context, selection, recordId, variables, top, stepsFromConnection);
}

/** Reads known `@list` member ids without forcing `ListManager` initialization in cold browser-prod reads. */
function readKnownListIds(
  context: ReadContext,
  name: string,
  top?: CacheLayer,
): readonly RecordId[] | null {
  const lists = context.listsIfLoaded === undefined ? context.lists : context.listsIfLoaded;
  if (lists !== null) {
    return lists.knownIds(name, top);
  }
  const resolved = context.storage.resolve(listRecordId(name), LIST_IDS_FIELD, top);
  if (!resolved.found || !Array.isArray(resolved.value)) {
    return null;
  }
  const ids: RecordId[] = [];
  for (const entry of resolved.value) {
    if (typeof entry === 'string') {
      ids.push(entry);
    }
  }
  return ids;
}

function checkFieldComplete(
  context: ReadContext,
  spec: FieldSpec,
  recordId: RecordId,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const nextStep = nextSteps(stepsFromConnection, spec);
  if (spec.list !== undefined && !spec.list.connection) {
    const ids = readKnownListIds(context, spec.list.name, top);
    if (ids === null) {
      return false;
    }
    if (spec.selection !== undefined || spec.abstractFields !== undefined) {
      for (let index = 0; index < ids.length; index += 1) {
        const id = ids[index]!;
        if (!checkLinkedComplete(context, spec, id, variables, top, nextStep)) {
          return false;
        }
      }
    }
    return true;
  }

  const fieldKey = evaluateKey(spec.keyRaw, variables);
  const resolved = context.storage.resolve(recordId, fieldKey, top);
  if (!resolved.found) {
    return fieldKey === 'cursor' && stepsFromConnection === 1;
  }
  if (spec.selection === undefined && spec.abstractFields === undefined) {
    return true;
  }
  const value = resolved.value;
  if (value === null) {
    return true;
  }
  if (Array.isArray(value)) {
    return checkArrayComplete(context, spec, value, variables, top, nextStep);
  }
  if (resolved.link) {
    return (
      typeof value !== 'string' ||
      checkLinkedComplete(context, spec, value, variables, top, nextStep)
    );
  }
  return !isRecord(value) || checkInlineComplete(context, spec, value, variables, top, nextStep);
}

function isPlainMaskedField(spec: FieldSpec): boolean {
  return (
    spec.selection === undefined &&
    spec.abstractFields === undefined &&
    spec.directives === undefined &&
    spec.list === undefined &&
    spec.defer === undefined &&
    spec.keyRaw !== 'cursor' &&
    !spec.keyRaw.includes('$')
  );
}

const coveredSpreadCache = new WeakMap<
  SubscriptionSelection,
  WeakMap<SubscriptionSelection, boolean>
>();

interface MaskedCheckPlan {
  readonly plainMaskedKeys: readonly string[];
  readonly hasComplexMasked: boolean;
  readonly hasFragments: boolean;
  readonly hasAliases: boolean;
}

const maskedPlanCache = new WeakMap<SubscriptionSelection, MaskedCheckPlan>();

function getMaskedCheckPlan(selection: SubscriptionSelection): MaskedCheckPlan {
  const cached = maskedPlanCache.get(selection);
  if (cached !== undefined) {
    return cached;
  }
  const plainMaskedKeys: string[] = [];
  let hasComplexMasked = false;
  const fields = selection.fields;
  if (fields !== undefined) {
    for (const name in fields) {
      if (!Object.hasOwn(fields, name) || name === '__typename') {
        continue;
      }
      const spec = fields[name]!;
      if (spec.visible === true) {
        continue;
      }
      if (isPlainMaskedField(spec)) {
        plainMaskedKeys.push(spec.keyRaw);
      } else {
        hasComplexMasked = true;
      }
    }
  }
  const plan: MaskedCheckPlan = {
    plainMaskedKeys,
    hasComplexMasked,
    hasFragments: selection.fragments !== undefined && Object.keys(selection.fragments).length > 0,
    hasAliases:
      selection.fragmentAliases !== undefined && Object.keys(selection.fragmentAliases).length > 0,
  };
  maskedPlanCache.set(selection, plan);
  return plan;
}

const allSpreadsCoveredCache = new WeakMap<
  ReadonlyMap<string, SubscriptionSelection>,
  WeakMap<SubscriptionSelection, { readonly version: number; readonly covered: boolean }>
>();

function allSpreadsCovered(context: ReadContext, selection: SubscriptionSelection): boolean {
  if (selection.fragmentAliases !== undefined) {
    return false;
  }
  const spreads = selection.fragments;
  if (spreads === undefined) {
    return true;
  }
  const version = context.fragmentsVersion;
  let bySelection:
    | WeakMap<SubscriptionSelection, { readonly version: number; readonly covered: boolean }>
    | undefined;
  if (version !== undefined) {
    bySelection = allSpreadsCoveredCache.get(context.fragments);
    const cached = bySelection?.get(selection);
    if (cached !== undefined && cached.version === version) {
      return cached.covered;
    }
  }
  let covered = true;
  for (const name in spreads) {
    if (!Object.hasOwn(spreads, name)) {
      continue;
    }
    const spread = spreads[name]!;
    if (
      spread.when !== undefined ||
      spread.directives !== undefined ||
      spread.defer !== undefined
    ) {
      covered = false;
      break;
    }
    const fragment = context.fragments.get(name);
    if (fragment !== undefined && !isSpreadCoveredByFields(selection, fragment, spread)) {
      covered = false;
      break;
    }
  }
  if (version !== undefined) {
    if (bySelection === undefined) {
      bySelection = new WeakMap();
      allSpreadsCoveredCache.set(context.fragments, bySelection);
    }
    bySelection.set(selection, { version, covered });
  }
  return covered;
}

function isSpreadCoveredByFields(
  selection: SubscriptionSelection,
  fragment: SubscriptionSelection,
  spread: FragmentSpec,
): boolean {
  let inner = coveredSpreadCache.get(selection);
  const cached = inner?.get(fragment);
  if (cached !== undefined) {
    return cached;
  }
  let covered =
    spread.unbound === undefined &&
    fragment.fragments === undefined &&
    fragment.fragmentAliases === undefined &&
    fragment.abstractFields === undefined &&
    Object.keys(spread.arguments).length === 0;
  if (covered) {
    const parentFields = selection.fields;
    const fragFields = fragment.fields;
    if (fragFields !== undefined) {
      for (const name in fragFields) {
        if (!Object.hasOwn(fragFields, name) || name === '__typename') {
          continue;
        }
        const fragSpec = fragFields[name]!;
        const parentSpec = parentFields?.[name];
        if (
          parentSpec === undefined ||
          parentSpec.keyRaw !== fragSpec.keyRaw ||
          fragSpec.selection !== undefined ||
          fragSpec.abstractFields !== undefined ||
          fragSpec.directives !== undefined
        ) {
          covered = false;
          break;
        }
      }
    }
  }
  if (inner === undefined) {
    inner = new WeakMap();
    coveredSpreadCache.set(selection, inner);
  }
  inner.set(fragment, covered);
  return covered;
}

function loadStatePlan(state: ReadState, selection: SubscriptionSelection): MaskedCheckPlan {
  const plan = getMaskedCheckPlan(selection);
  state.lastPlanSelection = selection;
  state.lastPlan = plan;
  state.lastSpreadsCovered =
    !(plan.hasFragments || plan.hasAliases) || allSpreadsCovered(state.context, selection);
  return plan;
}

function selectionHasUnannotatedVisibleField(selection: SubscriptionSelection): boolean {
  const fields = selection.fields;
  if (fields === undefined) {
    return true;
  }
  for (const name in fields) {
    if (!Object.hasOwn(fields, name)) {
      continue;
    }
    const spec = fields[name]!;
    if (spec.visible === true && spec.loading === undefined) {
      return true;
    }
  }
  return false;
}

function checkSpreadsComplete(
  context: ReadContext,
  selection: SubscriptionSelection,
  recordId: RecordId,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const spreads = selection.fragments;
  if (spreads !== undefined) {
    for (const name in spreads) {
      if (!Object.hasOwn(spreads, name)) {
        continue;
      }
      const spread = spreads[name]!;
      if (spread.when !== undefined && !whenSatisfied(spread.when, variables)) {
        continue;
      }
      if (!isIncluded(spread, variables)) {
        continue;
      }
      const fragment = context.fragments.get(name);
      if (fragment === undefined) {
        continue;
      }
      if (isSpreadCoveredByFields(selection, fragment, spread)) {
        continue;
      }
      const childVars = spreadVariables(variables, spread);
      if (!checkRecordComplete(context, fragment, recordId, childVars, top, stepsFromConnection)) {
        return false;
      }
    }
  }

  const aliases = selection.fragmentAliases;
  if (aliases !== undefined) {
    for (const alias in aliases) {
      if (!Object.hasOwn(aliases, alias)) {
        continue;
      }
      const spec = aliases[alias]!;
      if (!isIncluded(spec, variables)) {
        continue;
      }
      const fragment = context.fragments.get(spec.fragment);
      if (fragment === undefined) {
        continue;
      }
      const childVars = spreadVariables(variables, spec);
      if (!checkRecordComplete(context, fragment, recordId, childVars, top, stepsFromConnection)) {
        return false;
      }
    }
  }

  return true;
}

function checkLinkedComplete(
  context: ReadContext,
  spec: FieldSpec,
  recordId: RecordId,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const branches = spec.abstractFields;
  if (branches !== undefined) {
    const typename = context.storage.get(recordId, '__typename', top);
    if (typeof typename === 'string') {
      const branch = branches[typename] ?? branches['%other'];
      if (branch !== undefined) {
        return checkRecordComplete(context, branch, recordId, variables, top, stepsFromConnection);
      }
    }
  }
  if (spec.selection !== undefined) {
    return checkRecordComplete(
      context,
      spec.selection,
      recordId,
      variables,
      top,
      stepsFromConnection,
    );
  }
  return true;
}

function checkArrayComplete(
  context: ReadContext,
  spec: FieldSpec,
  value: readonly unknown[],
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (entry === null) {
      continue;
    }
    if (typeof entry === 'string') {
      if (!checkLinkedComplete(context, spec, entry, variables, top, stepsFromConnection)) {
        return false;
      }
      continue;
    }
    if (Array.isArray(entry)) {
      if (!checkArrayComplete(context, spec, entry, variables, top, stepsFromConnection)) {
        return false;
      }
      continue;
    }
    if (
      isRecord(entry) &&
      !checkInlineComplete(context, spec, entry, variables, top, stepsFromConnection)
    ) {
      return false;
    }
  }
  return true;
}

function checkInlineComplete(
  context: ReadContext,
  spec: FieldSpec,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const branches = spec.abstractFields;
  if (branches !== undefined) {
    const typename = value['__typename'];
    if (typeof typename === 'string') {
      const branch = branches[typename] ?? branches['%other'];
      if (branch !== undefined) {
        return checkInlineObjectComplete(
          context,
          branch,
          value,
          variables,
          top,
          stepsFromConnection,
        );
      }
    }
  }
  if (spec.selection !== undefined) {
    return checkInlineObjectComplete(
      context,
      spec.selection,
      value,
      variables,
      top,
      stepsFromConnection,
    );
  }
  return true;
}

function checkInlineObjectComplete(
  context: ReadContext,
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const fields = selection.fields;
  if (fields !== undefined) {
    for (const name in fields) {
      if (!Object.hasOwn(fields, name)) {
        continue;
      }
      const spec = fields[name]!;
      if (name === '__typename' && spec.visible !== true) {
        continue;
      }
      if (!isIncluded(spec, variables)) {
        continue;
      }
      if (
        !checkInlineFieldComplete(context, name, spec, value, variables, top, stepsFromConnection)
      ) {
        return false;
      }
    }
  }
  return true;
}

function checkInlineFieldComplete(
  context: ReadContext,
  name: string,
  spec: FieldSpec,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  if (!(name in value)) {
    return stepsFromConnection === 1 && evaluateKey(spec.keyRaw, variables) === 'cursor';
  }
  if (spec.selection === undefined && spec.abstractFields === undefined) {
    return true;
  }
  const entry = value[name];
  if (entry === null) {
    return true;
  }
  const nextStep = nextSteps(stepsFromConnection, spec);
  if (typeof entry === 'string') {
    return checkLinkedComplete(context, spec, entry, variables, top, nextStep);
  }
  if (Array.isArray(entry)) {
    return checkArrayComplete(context, spec, entry, variables, top, nextStep);
  }
  return !isRecord(entry) || checkInlineComplete(context, spec, entry, variables, top, nextStep);
}

/** Derives child variables for a fragment spread or alias, clearing unbound fragment arguments. */
export function spreadVariables(
  variables: Variables,
  spread: Pick<FragmentSpec | FragmentAliasSpec, 'arguments' | 'defaults' | 'unbound'>,
): Variables {
  const unbound = spread.unbound ?? [];
  if (Object.keys(spread.arguments).length === 0 && unbound.length === 0) {
    return variables;
  }
  const cleared = Object.fromEntries(unbound.map((name) => [name, undefined]));
  return {
    ...variables,
    ...cleared,
    ...evaluateArguments(spread.arguments, variables, spread.defaults),
  };
}

/**
 * Resolves every `(record, field)` pair owned by a selection, including masked fields selected
 * through spread fragments and registered fragment spreads with bound arguments.
 */
export function collectFieldRefs(
  context: ReadContext,
  options: {
    readonly selection: SubscriptionSelection;
    readonly parent: RecordId;
    readonly variables: Variables;
  },
): readonly FieldRef[] {
  const refs: FieldRef[] = [];
  const seen = new Set<string>();
  const state = createState(
    context,
    { ...options, mask: false, includeFragments: true },
    (record, field) => {
      const key = `${record}\0${field}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push([record, field]);
      }
    },
  );
  readRecord(state, options.selection, options.parent, undefined);
  return refs;
}

/**
 * Reads one record: the parent's own visible fields in selection order, the ` $fragments` marker,
 * and structurally shared containers (§6.5).
 *
 * `cascaded` is `true` when one of the record's own `@required` fields was null or missing: the
 * compiler marked the field that reads this record nullable, so the caller stops the null there
 * (or poisons an abstract value), which is the "null bubbles to the nearest nullable ancestor"
 * rule of `@required`.
 */
function readRecord(
  state: ReadState,
  selection: SubscriptionSelection,
  recordId: RecordId,
  previous: unknown,
  stamp?: string,
): RecordRead {
  const baseLayer = state.baseLayer;
  const baseFields = baseLayer?.fields.get(recordId);
  let baseLinks: Map<string, unknown> | undefined;
  let baseLinksLoaded = false;
  const hasRecord =
    baseLayer !== undefined
      ? baseFields !== undefined ||
        ((baseLinksLoaded = true), (baseLinks = baseLayer.links.get(recordId)) !== undefined)
      : state.context.storage.hasRecord(recordId, state.top);
  if (!hasRecord) {
    if (
      baseLayer === undefined &&
      !state.optimisticTouched &&
      recordId !== '_ROOT_' &&
      state.context.storage.hasOptimisticOverlay(recordId, state.top)
    ) {
      state.optimisticTouched = true;
    }
    pushSelectionRefs(state, selection, recordId);
    state.partial = true;
    if (selectionHasUnannotatedVisibleField(selection)) {
      state.unannotatedMissing = true;
    }
    return { value: null, cascaded: false };
  }
  if (
    baseLayer === undefined &&
    !state.optimisticTouched &&
    recordId !== '_ROOT_' &&
    !state.context.storage.hasRecord(recordId, state.context.storage.baseLayer()) &&
    state.context.storage.hasOptimisticOverlay(recordId, state.top)
  ) {
    state.optimisticTouched = true;
  }

  selection = resolveRootAbstract(state.context.storage, selection, recordId, state.top);

  const out: Record<string, unknown> = {};
  let found = 0;
  let cascade = false;
  let requiredNullPath: readonly (string | number)[] | undefined;
  const stepsHere = state.stepsFromConnection;

  const fields = selection.fields;
  const plan =
    state.mask && state.checkFetch
      ? state.lastPlanSelection === selection
        ? state.lastPlan
        : loadStatePlan(state, selection)
      : undefined;
  const spreadsCovered = state.lastSpreadsCovered;
  const checkComplexMasked = plan !== undefined && plan.hasComplexMasked;
  if (selection.scalarKeys !== undefined && stepsHere !== 1) {
    for (const key of selection.scalarKeys) {
      if (state.mask && fields![key]!.visible !== true) {
        if (
          state.checkFetch &&
          !state.fetchPartial &&
          key !== '__typename' &&
          !state.context.storage.has(recordId, key, state.top)
        ) {
          state.fetchPartial = true;
        }
        continue;
      }
      state.track(recordId, key);
      markStale(state, recordId, key);
      const resolved = state.context.storage.resolve(recordId, key, state.top);
      if (resolved.optimistic === true) {
        state.optimisticTouched = true;
      }
      if (resolved.found) {
        out[key] = unmarshalField(
          state,
          fields![key]!,
          resolved.value,
          previousValue(previous, key),
        );
        found += 1;
      } else {
        const spec = fields![key]!;
        if (
          spec.defer !== undefined &&
          spec.defer.kind === 'fragment' &&
          isDeferActive(spec.defer, state.variables)
        ) {
          state.fetchPartial = true;
          continue;
        }
        state.partial = true;
        state.missingField ??= key;
        if (spec.loading === undefined) {
          state.unannotatedMissing = true;
        }
        if (!state.mask) out[key] = null;
      }
    }
  } else {
    for (const name in fields) {
      if (!Object.hasOwn(fields, name)) {
        continue;
      }
      const spec = fields[name]!;
      if (state.mask && spec.visible !== true) {
        if (
          checkComplexMasked &&
          !state.fetchPartial &&
          name !== '__typename' &&
          !isPlainMaskedField(spec) &&
          isIncluded(spec, state.variables) &&
          !checkFieldComplete(state.context, spec, recordId, state.variables, state.top, stepsHere)
        ) {
          state.fetchPartial = true;
        }
        continue;
      }
      if (!isIncluded(spec, state.variables)) {
        continue;
      }
      const fieldKey = evaluateKey(spec.keyRaw, state.variables);
      state.track(recordId, fieldKey);
      markStale(state, recordId, fieldKey);

      const embeddedCursor = fieldKey === 'cursor' && stepsHere === 1;
      state.stepsFromConnection = nextSteps(stepsHere, spec);
      if (state.deferredRequestId !== undefined) {
        state.path.push(name);
      }
      const result = readField(state, spec, recordId, fieldKey, previousValue(previous, name));
      if (state.deferredRequestId !== undefined) {
        state.path.pop();
      }
      state.stepsFromConnection = stepsHere;
      if (result.missing && embeddedCursor) {
        if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (result.missing) {
        if (
          spec.defer !== undefined &&
          spec.defer.kind === 'fragment' &&
          isDeferActive(spec.defer, state.variables)
        ) {
          state.fetchPartial = true;
          continue;
        }
        state.partial = true;
        state.missingField ??= name;
        if (spec.loading === undefined) {
          state.unannotatedMissing = true;
        }
        if (spec.required === true && !state.partialDocument) {
          warnRequiredMissing(recordId, name);
          cascade = true;
        } else if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (result.cascaded === true) {
        if (spec.abstractHasRequired === true) {
          out[name] = poison();
          found += 1;
          continue;
        }
        if (spec.nullable !== true) {
          cascade = true;
          if (result.requiredNullPath !== undefined) {
            requiredNullPath ??= [name, ...result.requiredNullPath];
          }
          continue;
        }
        out[name] = result.value;
        found += 1;
        continue;
      }
      if (result.value === null && spec.required === true) {
        warnRequiredMissing(recordId, name);
        cascade = true;
        requiredNullPath ??= [name];
        continue;
      }
      found += 1;
      out[name] = result.value;
    }
  }

  if (stamp !== undefined) {
    out['__id'] = stamp;
  }

  if (
    state.mask &&
    selection.fragments !== undefined &&
    Object.keys(selection.fragments).length > 0
  ) {
    const occurrence =
      state.deferredRequestId === undefined
        ? undefined
        : freeze({ requestId: state.deferredRequestId, path: freeze([...state.path]) });
    out[fragmentKey] = reuseMarker(
      previousValue(previous, fragmentKey),
      buildMarker(selection, recordId, state.variables, false, occurrence),
    );
    found += 1;
  }
  if (state.mask && selection.fragmentAliases !== undefined) {
    const occurrence =
      state.deferredRequestId === undefined
        ? undefined
        : freeze({ requestId: state.deferredRequestId, path: freeze([...state.path]) });
    for (const [alias, spec] of Object.entries(selection.fragmentAliases)) {
      out[alias] = aliasReference(
        spec,
        recordId,
        state.variables,
        false,
        previousValue(previous, alias),
        occurrence,
      );
      found += 1;
    }
  }

  if (state.includeFragments) {
    walkSpreadFragments(state, selection, recordId);
  } else if (plan !== undefined && !state.fetchPartial && !state.partial) {
    const plainKeys = plan.plainMaskedKeys;
    if ((selection.scalarKeys === undefined || stepsHere === 1) && plainKeys.length > 0) {
      if (baseLayer !== undefined) {
        for (let index = 0; index < plainKeys.length; index += 1) {
          const key = plainKeys[index]!;
          if (baseFields?.has(key) === true) {
            continue;
          }
          if (!baseLinksLoaded) {
            baseLinksLoaded = true;
            baseLinks = baseLayer.links.get(recordId);
          }
          if (baseLinks?.has(key) !== true) {
            state.fetchPartial = true;
            break;
          }
        }
      } else {
        for (let index = 0; index < plainKeys.length; index += 1) {
          if (!state.context.storage.has(recordId, plainKeys[index]!, state.top)) {
            state.fetchPartial = true;
            break;
          }
        }
      }
    }
    if (
      !state.fetchPartial &&
      !spreadsCovered &&
      !checkSpreadsComplete(
        state.context,
        selection,
        recordId,
        state.variables,
        state.top,
        stepsHere,
      )
    ) {
      state.fetchPartial = true;
    }
  }

  if (cascade) {
    return {
      value: null,
      cascaded: true,
      ...(requiredNullPath === undefined ? {} : { requiredNullPath }),
    };
  }
  if (found === 0) {
    return { value: null, cascaded: false };
  }
  return { value: reuse(previous, out), cascaded: false };
}

/** Walks registered fragment spreads on `recordId` to track owned fields. */
function walkSpreadFragments(
  state: ReadState,
  selection: SubscriptionSelection,
  recordId: RecordId,
): void {
  for (const [name, spread] of Object.entries(selection.fragments ?? {})) {
    if (spread.when !== undefined && !whenSatisfied(spread.when, state.variables)) {
      continue;
    }
    if (!isIncluded(spread, state.variables)) {
      continue;
    }
    const fragment = state.context.fragments.get(name);
    if (fragment === undefined) {
      continue;
    }
    readRecord(spreadReadState(state, spread), fragment, recordId, undefined);
  }
}

/** Derives a child read state whose variables reflect a fragment spread's bound and unbound args. */
function spreadReadState(
  state: ReadState,
  spread: Pick<FragmentSpec, 'arguments' | 'defaults' | 'unbound'>,
): ReadState {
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

/**
 * Houdini's `stepsFromConnection` step: a connection field resets, everything else descends.
 *
 * The field is a connection when it is a `@list(name:)` connection **or** a `@paginate` one: a
 * bare `@paginate` writes no list spec, and keying the reset off `spec.list` alone left its
 * synthesized edges reporting a missing cursor as partial data (`review-f5e`, §6.7).
 */
export function nextSteps(steps: number | null, spec: FieldSpec): number | null {
  let next = steps;
  if (next !== null) {
    next = next >= 2 ? null : next + 1;
  }
  if (spec.list?.connection === true || spec.pagination?.paginated === true) {
    next = 0;
  }
  return next;
}

/** The value an abstract `@required` parent reads as instead of being nulled. */
function poison(): Record<string, unknown> {
  return freeze({ __typename: REQUIRED_MISSING_TYPENAME });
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
      state.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
      continue;
    }
    state.track(recordId, evaluateKey(spec.keyRaw, state.variables));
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
    return readListField(state, spec, recordId, previous);
  }

  const resolved = state.context.storage.resolve(recordId, fieldKey, state.top);
  if (resolved.optimistic === true) {
    state.optimisticTouched = true;
  }
  if (!resolved.found) {
    return MISSING;
  }

  const hasComposite = spec.selection !== undefined || spec.abstractFields !== undefined;
  if (
    Array.isArray(resolved.value) &&
    hasComposite &&
    (resolved.link || resolved.value.some((entry) => isRecord(entry)))
  ) {
    return readElementArray(state, spec, resolved.value, recordId, previous);
  }

  if (!resolved.link) {
    const value = resolved.value;
    if (!hasComposite) {
      return { missing: false, value: unmarshalField(state, spec, value, previous) };
    }
    return readInline(state, spec, value, recordId, previous);
  }

  const link = resolved.value;
  if (!hasComposite) {
    return { missing: false, value: unmarshalField(state, spec, link, previous) };
  }
  if (!isLinkValue(link)) {
    return { missing: false, value: null };
  }
  if (link === null) {
    return { missing: false, value: null };
  }
  return readLinked(state, spec, link, previous, listIDOf(spec, recordId));
}

/**
 * One link: the record it names, with the spec's abstract branch merged in. The caller owns the
 * `(record, field)` pair, because a link inside an inlined composite has no slot in any record's
 * field table (write.ts keeps it in the inlined JSON instead).
 */
function readLinked(
  state: ReadState,
  spec: FieldSpec,
  link: RecordId,
  previous: unknown,
  stamp?: string,
): FieldValue {
  const read = readRecord(state, selectionFor(state, spec, link), link, previous, stamp);
  if (read.cascaded) {
    return spec.abstractHasRequired === true
      ? { missing: false, value: poison() }
      : cascadedField(read.requiredNullPath);
  }
  if (read.value === null && state.partialDocument) {
    return MISSING;
  }
  return { missing: false, value: read.value === null ? null : freeze(read.value) };
}

/**
 * One stored array of a composite field, read element by element (§6.4).
 *
 * A string element is a record id (a link array), `null` preserves a server-returned null slot, an
 * object is an embedded value read inline, and anything else is handed out as it was stored. Every
 * element keeps its slot, so a mixed array reads as the connection's edges rather than as record ids.
 */
function readElementArray(
  state: ReadState,
  spec: FieldSpec,
  value: readonly unknown[],
  ownerRecordId: RecordId,
  previous: unknown,
): FieldValue {
  const elements: unknown[] = [];
  let cascaded = false;
  let requiredNullPath: readonly (string | number)[] | undefined;
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (entry === null) {
      elements.push(null);
      continue;
    }
    if (state.deferredRequestId !== undefined) {
      state.path.push(index);
    }
    const read =
      typeof entry === 'string'
        ? readRecord(state, selectionFor(state, spec, entry), entry, previousValue(previous, index))
        : readInline(state, spec, entry, ownerRecordId, previousValue(previous, index));
    if (state.deferredRequestId !== undefined) {
      state.path.pop();
    }
    if (read.cascaded === true) {
      if (spec.abstractHasRequired === true) {
        elements.push(poison());
        continue;
      }
      cascaded = true;
      if (read.requiredNullPath !== undefined) {
        requiredNullPath ??= [index, ...read.requiredNullPath];
      }
      continue;
    }
    elements.push(
      read.value === null ? (state.partialDocument ? undefined : null) : freeze(read.value),
    );
  }
  if (cascaded) {
    return cascadedField(requiredNullPath);
  }
  return { missing: false, value: reuseArray(previous, elements) };
}

/**
 * The opaque list id a field marked `@includeListID` stamps on the value it returns, or `undefined`
 * when the field does not ask for one (§6.7). The parent is the record that *holds* the field.
 */
function listIDOf(spec: FieldSpec, parentId: RecordId): string | undefined {
  const list = spec.list;
  return list !== undefined && list.includeListID === true
    ? opaqueListID(parentId, list.name)
    : undefined;
}

/** An array that may carry the runtime-stamped `__id` a `@list` field with `@includeListID` has. */
function isIDArray(value: unknown): value is readonly unknown[] & { readonly ['__id']?: string } {
  return Array.isArray(value);
}

/**
 * Attaches the opaque list id to the array a plain `@list` field reads (§6.7).
 *
 * `reuseArray` hands back a **frozen** array, so a copy is built when the id is not on it yet; an
 * array that already carries the same id (the previous read's value, reused by identity) is returned
 * untouched, which is what keeps structural sharing working across reads.
 */
function stampListID(value: unknown, id: string | undefined): unknown {
  if (id === undefined || !isIDArray(value) || value['__id'] === id) {
    return value;
  }
  return freeze(Object.assign([...value], { ['__id']: id }));
}

/**
 * `true` when a resolved link value is a record id or `null`.
 *
 * An array link value never reaches this test: {@link readField} reads a stored array element by
 * element first, so a mixed or all-id array is hydrated rather than compared to a shape.
 */
function isLinkValue(value: unknown): value is string | null {
  return typeof value === 'string' || value === null;
}

/** A `@list` field reads its membership array, not the payload's stale link array (§6.7). */
function readListField(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId,
  previous: unknown,
): FieldValue {
  const list = spec.list;
  if (list === undefined) {
    return MISSING;
  }
  state.track(listRecordId(list.name), LIST_IDS_FIELD);
  if (
    state.baseLayer === undefined &&
    !state.optimisticTouched &&
    state.context.storage.hasOptimisticOverlay(listRecordId(list.name), state.top)
  ) {
    state.optimisticTouched = true;
  }
  const ids = readKnownListIds(state.context, list.name, state.top);
  if (ids === null) {
    return MISSING;
  }
  const elements: unknown[] = [];
  let cascaded = false;
  let requiredNullPath: readonly (string | number)[] | undefined;
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index] ?? '';
    if (state.deferredRequestId !== undefined) {
      state.path.push(index);
    }
    const read = readRecord(
      state,
      selectionFor(state, spec, id),
      id,
      previousValue(previous, index),
    );
    if (state.deferredRequestId !== undefined) {
      state.path.pop();
    }
    if (read.cascaded) {
      if (spec.abstractHasRequired === true) {
        elements.push(poison());
        continue;
      }
      cascaded = true;
      if (read.requiredNullPath !== undefined) {
        requiredNullPath ??= [index, ...read.requiredNullPath];
      }
      continue;
    }
    elements.push(
      read.value === null ? (state.partialDocument ? undefined : null) : freeze(read.value),
    );
  }
  if (cascaded) {
    return cascadedField(requiredNullPath);
  }
  return {
    missing: false,
    value: stampListID(reuseArray(previous, elements), listIDOf(spec, recordId)),
  };
}

/** Reads an inlined embedded value, descending with the same selection and variable state. */
function readInline(
  state: ReadState,
  spec: FieldSpec,
  value: unknown,
  ownerRecordId: RecordId,
  previous: unknown,
): FieldValue {
  if (Array.isArray(value) && spec.selection !== undefined && value.every(isCompositeEntry)) {
    return readElementArray(state, spec, value, ownerRecordId, previous);
  }
  if (Array.isArray(value)) {
    const elements: unknown[] = [];
    let cascaded = false;
    let requiredNullPath: readonly (string | number)[] | undefined;
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      if (entry === null || typeof entry !== 'object') {
        elements.push(entry);
        continue;
      }
      const read = readInline(state, spec, entry, ownerRecordId, previousValue(previous, index));
      if (read.cascaded !== true) {
        elements.push(read.value);
        continue;
      }
      if (spec.abstractHasRequired === true) {
        elements.push(poison());
        continue;
      }
      cascaded = true;
      if (read.requiredNullPath !== undefined) {
        requiredNullPath ??= [index, ...read.requiredNullPath];
      }
    }
    if (cascaded) {
      return cascadedField(requiredNullPath);
    }
    return { missing: false, value: reuseArray(previous, elements) };
  }
  if (value === null || typeof value !== 'object') {
    return { missing: false, value };
  }
  if (!isRecord(value)) {
    return { missing: false, value };
  }
  const baseSelection = spec.selection ?? {};
  const branches = spec.abstractFields;
  const inlineBranch =
    branches !== undefined && typeof value['__typename'] === 'string'
      ? (branches[value['__typename']] ?? branches['%other'])
      : undefined;
  const effectiveSelection =
    inlineBranch === undefined ? baseSelection : mergeSelections(baseSelection, inlineBranch);
  const read = readInlineObject(state, effectiveSelection, value, ownerRecordId, previous);
  if (read.cascaded) {
    return cascadedField(read.requiredNullPath);
  }
  return { missing: false, value: read.value === null ? null : freeze(read.value) };
}

/** The record-less twin of `readRecord`: masked fields over an inlined object (§6.4). */
function readInlineObject(
  state: ReadState,
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  ownerRecordId: RecordId,
  previous: unknown,
): RecordRead {
  const out: Record<string, unknown> = {};
  let found = 0;
  let cascade = false;
  let requiredNullPath: readonly (string | number)[] | undefined;
  const stepsHere = state.stepsFromConnection;
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (state.mask && spec.visible !== true) {
      if (
        state.checkFetch &&
        !state.fetchPartial &&
        name !== '__typename' &&
        isIncluded(spec, state.variables) &&
        !checkInlineFieldComplete(
          state.context,
          name,
          spec,
          value,
          state.variables,
          state.top,
          stepsHere,
        )
      ) {
        state.fetchPartial = true;
      }
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    if (!(name in value)) {
      if (spec.list !== undefined) {
        state.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
      }
      if (evaluateKey(spec.keyRaw, state.variables) === 'cursor' && stepsHere === 1) {
        if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (
        spec.defer !== undefined &&
        spec.defer.kind === 'fragment' &&
        isDeferActive(spec.defer, state.variables)
      ) {
        state.fetchPartial = true;
        continue;
      }
      state.partial = true;
      state.missingField ??= name;
      if (spec.loading === undefined) {
        state.unannotatedMissing = true;
      }
      if (spec.required === true && !state.partialDocument) {
        warnRequiredMissing(inlineOwner(selection, value), name);
        cascade = true;
      } else if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    const raw = value[name];
    state.stepsFromConnection = nextSteps(stepsHere, spec);
    const field = readInlineField(state, spec, raw, ownerRecordId, previousValue(previous, name));
    state.stepsFromConnection = stepsHere;
    if (field.missing) {
      state.partial = true;
      if (spec.required === true) {
        warnRequiredMissing(inlineOwner(selection, value), name);
        cascade = true;
      } else if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    if (field.cascaded === true) {
      if (spec.abstractHasRequired === true) {
        out[name] = poison();
        found += 1;
      } else if (spec.nullable !== true) {
        cascade = true;
        if (field.requiredNullPath !== undefined) {
          requiredNullPath ??= [name, ...field.requiredNullPath];
        }
      } else {
        out[name] = null;
        found += 1;
      }
      continue;
    }
    if (field.value === null && spec.required === true) {
      warnRequiredMissing(inlineOwner(selection, value), name);
      cascade = true;
      requiredNullPath ??= [name];
      continue;
    }
    found += 1;
    out[name] = field.value;
  }
  if (cascade) {
    return {
      value: null,
      cascaded: true,
      ...(requiredNullPath === undefined ? {} : { requiredNullPath }),
    };
  }
  if (found === 0) {
    return { value: reuse(previous, {}), cascaded: false };
  }
  return { value: reuse(previous, out), cascaded: false };
}

/** One field of an inlined object: a string under a composite spec names a keyed descendant's record. */
function readInlineField(
  state: ReadState,
  spec: FieldSpec,
  value: unknown,
  ownerRecordId: RecordId,
  previous: unknown,
): FieldValue {
  if (spec.list !== undefined && !spec.list.connection) {
    if (value === null) {
      state.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
      return { missing: false, value: null };
    }
    if (Array.isArray(value) && value.some((entry) => entry === null || isRecord(entry))) {
      state.track(listRecordId(spec.list.name), LIST_IDS_FIELD);
      const ids = readKnownListIds(state.context, spec.list.name, state.top);
      if (ids === null) {
        return MISSING;
      }
      const loadedLists =
        state.context.listsIfLoaded === undefined
          ? state.context.lists
          : state.context.listsIfLoaded;
      const combined =
        ids.length === 0 && !value.some((entry) => typeof entry === 'string')
          ? value
          : reconcileMixedList(loadedLists, spec.list.name, value, ids, state.top);
      const inline = readElementArray(state, spec, combined, ownerRecordId, previous);
      return {
        ...inline,
        value: stampListID(inline.value, listIDOf(spec, ownerRecordId)),
      };
    }
    return readListField(state, spec, ownerRecordId, previous);
  }
  if (spec.selection !== undefined && typeof value === 'string') {
    return readLinked(state, spec, value, previous, listIDOf(spec, ownerRecordId));
  }
  if (spec.selection === undefined) {
    return { missing: false, value: unmarshalField(state, spec, value, previous) };
  }
  return readInline(state, spec, value, ownerRecordId, previous);
}

const EMPTY_INSERT_POSITIONS: {
  readonly first: ReadonlySet<RecordId>;
  readonly last: ReadonlySet<RecordId>;
} = {
  first: new Set<RecordId>(),
  last: new Set<RecordId>(),
};

/** Reconciles an inline array containing keyed ids and inline/null entries against live list order. */
function reconcileMixedList(
  lists: ReadContext['lists'] | null,
  name: string,
  stored: readonly unknown[],
  ids: readonly RecordId[],
  top: CacheLayer | undefined,
): readonly unknown[] {
  const liveSet = new Set(ids);
  const positions = lists === null ? EMPTY_INSERT_POSITIONS : lists.insertPositions(name, top);
  const anchored = new Set(
    stored.filter(
      (entry): entry is RecordId =>
        typeof entry === 'string' &&
        liveSet.has(entry) &&
        !positions.first.has(entry) &&
        !positions.last.has(entry),
    ),
  );
  if (anchored.size === 0) {
    const leading: RecordId[] = [];
    const trailing: RecordId[] = [];
    for (const id of ids) {
      if (positions.last.has(id) && !positions.first.has(id)) {
        trailing.push(id);
      } else {
        leading.push(id);
      }
    }
    return [...leading, ...stored.filter((entry) => typeof entry !== 'string'), ...trailing];
  }
  const firstAnchored = ids.findIndex((id) => anchored.has(id));
  let lastAnchored = ids.length - 1;
  while (lastAnchored >= 0 && !anchored.has(ids[lastAnchored]!)) {
    lastAnchored -= 1;
  }
  const leading = ids.slice(0, firstAnchored);
  const middle = ids.slice(firstAnchored, lastAnchored + 1);
  const trailing = ids.slice(lastAnchored + 1);
  const out: unknown[] = [...leading];
  let middleIndex = 0;
  let remainingSlots = stored.filter(
    (entry): entry is RecordId => typeof entry === 'string' && anchored.has(entry),
  ).length;
  for (const entry of stored) {
    if (typeof entry !== 'string') {
      out.push(entry);
      continue;
    }
    if (!anchored.has(entry)) {
      continue;
    }
    remainingSlots -= 1;
    if (remainingSlots === 0) {
      while (middleIndex < middle.length) {
        out.push(middle[middleIndex]!);
        middleIndex += 1;
      }
    } else if (middleIndex < middle.length) {
      out.push(middle[middleIndex]!);
      middleIndex += 1;
    }
  }
  out.push(...trailing);
  return out;
}

/** `true` when an element of an inlined array is a composite value or a keyed element's record id. */
function isCompositeEntry(entry: unknown): boolean {
  return entry === null || typeof entry === 'string' || isRecord(entry);
}

/** The label a warning about an inlined object uses: its `__typename` when the payload has one. */
function inlineOwner(
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
): string {
  const typename = value['__typename'];
  if (typeof typename === 'string') {
    return typename;
  }
  const first = Object.values(selection.fields ?? {})[0];
  return first === undefined ? 'an inlined object' : `an inlined ${first.type}`;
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
    const target = frameTarget(state, spec, recordId, fieldKey, addressable);

    if (spec.loading === undefined) {
      if (recordId === null) {
        continue;
      }
      state.track(recordId, fieldKey);
      const stored = readField(state, spec, recordId, fieldKey, undefined);
      if (stored.missing) {
        state.partial = true;
        continue;
      }
      out[name] = stored.value;
      found += 1;
      continue;
    }
    out[name] = placeholder(state, spec, target.id, target.addressable);
    found += 1;
  }

  if (
    state.mask &&
    selection.fragments !== undefined &&
    Object.keys(selection.fragments).length > 0
  ) {
    const marker = buildMarker(selection, recordId, state.variables, true);
    if (addressable && Object.keys(marker).length > 0) {
      out[fragmentKey] = marker;
    }
    found += 1;
  }
  if (state.mask) {
    for (const [alias, spec] of Object.entries(selection.fragmentAliases ?? {})) {
      out[alias] =
        addressable && recordId !== null
          ? aliasReference(spec, recordId, state.variables, true, undefined)
          : undefined;
      found += 1;
    }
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
  enclosingAddressable: boolean,
): { readonly id: RecordId | null; readonly addressable: boolean } {
  if (recordId === null || spec.selection === undefined) {
    return { id: recordId, addressable: false };
  }
  const link = state.context.storage.getLink(recordId, fieldKey, state.top);
  if (typeof link === 'string') {
    return { id: link, addressable: true };
  }
  if (state.context.storage.has(recordId, fieldKey, state.top)) {
    return { id: recordId, addressable: false };
  }
  if (forcedRecord(spec)) {
    return { id: recordId, addressable: true };
  }
  const declared = state.context.config.keys?.[spec.type];
  const addressable =
    declared === undefined
      ? enclosingAddressable && keyFieldsForType(state.context.config, spec.type).length > 0
      : declared.length > 0;
  return { id: recordId, addressable };
}

/** `true` when the writer gives this field itself a record whatever its type is (§6.3 third form). */
function forcedRecord(spec: FieldSpec): boolean {
  const isList = spec.modifiers.startsWith('[');
  return !isList && (spec.pagination !== undefined || spec.list !== undefined);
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
    nested = Array.from({ length: meta.count }, () =>
      typeof inner === 'function' ? inner() : inner,
    );
  }
  return typeof nested === 'function' ? nested() : nested;
}

/** One ` $fragments` entry: a reference, or `undefined` for a spread its condition excludes. */
type MarkerEntry = FragmentReference | undefined;

/**
 * ` $fragments`: one `{ parent, variables }` reference per spread, **flat**, keyed by
 * fragment name. This is the shape the generated types declare (`{ Name: FragmentRef }`,
 * §3.2/§9.2) and the path `useFragment` reads: `reference[' $fragments'][Name]` (§8.4).
 * A loading frame signals itself with `' $loadingFrame': true` on the composite, not
 * with a wrapper object here.
 *
 * A spread whose `@include`/`@skip` excludes it under `variables` keeps its key with the value
 * `undefined` (§7.6): the reference is gone even when the fragment's data is cached, and the key
 * tells `useFragment` that the parent did spread the fragment, so it reads nothing and warns about
 * nothing.
 */
function buildMarker(
  selection: SubscriptionSelection,
  recordId: RecordId | null,
  variables: Variables,
  loading: boolean,
  occurrence?: FragmentReference['deferredOccurrence'],
): Record<string, MarkerEntry> {
  return markerOf(selection.fragments ?? {}, recordId, variables, loading, occurrence);
}

/** The marker entries of a `fragments` map (a selection's own, or an alias's). */
function markerOf(
  fragments: Readonly<Record<string, FragmentSpec>>,
  recordId: RecordId | null,
  variables: Variables,
  loading: boolean,
  occurrence?: FragmentReference['deferredOccurrence'],
): Record<string, MarkerEntry> {
  const refs: Record<string, MarkerEntry> = {};
  for (const [name, spec] of Object.entries(fragments)) {
    if (loading && spec.loading !== true) {
      continue;
    }
    if (recordId === null) {
      continue;
    }
    if (isIncluded(spec, variables)) {
      const ref: FragmentReference = {
        parent: recordId,
        variables: evaluateArguments(spec.arguments, variables, spec.defaults),
        ...(occurrence === undefined ? {} : { deferredOccurrence: occurrence }),
      };
      refs[name] = spec.defer?.client === true ? markClientDeferredReference(ref) : ref;
    } else {
      refs[name] = undefined;
    }
  }
  return refs;
}

/**
 * The value of an aliased spread (§7.15): an object shaped like the fragment's `$key`, whose
 * marker holds the fragment's reference with the alias's own bound arguments plus the entries
 * the fragment's own spreads contribute. `undefined` when the spread's condition excludes it, or
 * on a loading frame when the spread is not `@loading`. The previous value is reused while its
 * references are unchanged, so a parent keeps its identity across unrelated writes.
 */
function aliasReference(
  spec: FragmentAliasSpec,
  recordId: RecordId,
  variables: Variables,
  loading: boolean,
  previous: unknown,
  occurrence?: FragmentReference['deferredOccurrence'],
): unknown {
  if ((loading && spec.loading !== true) || !isIncluded(spec, variables)) {
    return undefined;
  }
  const marker: Record<string, MarkerEntry> = {
    ...markerOf(spec.fragments ?? {}, recordId, variables, false, occurrence),
    [spec.fragment]: {
      parent: recordId,
      variables: evaluateArguments(spec.arguments, variables, spec.defaults),
      ...(occurrence === undefined ? {} : { deferredOccurrence: occurrence }),
    },
  };
  if (loading) {
    return freeze(markLoadingFrame({ [fragmentKey]: freeze(marker) }));
  }
  const before = isRecord(previous) ? previous[fragmentKey] : undefined;
  const reused = reuseMarker(before, marker);
  if (reused === before && isRecord(previous)) {
    return previous;
  }
  return freeze({ [fragmentKey]: reused });
}

/** `true` when a value is a flat marker previously built by this module. */
function isMarker(value: unknown): value is Record<string, MarkerEntry> {
  return isRecord(value) && Object.values(value).every((entry) => isFragmentRefLike(entry));
}

/** Structural check for one entry of a flat marker: a `{ parent, variables }` or `undefined`. */
function isFragmentRefLike(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  return isRecord(value) && typeof value['parent'] === 'string' && isRecord(value['variables']);
}

/** Reuses the previous marker when its references are unchanged, so parents keep identity. */
function reuseMarker(
  previous: unknown,
  next: Record<string, MarkerEntry>,
): Record<string, MarkerEntry> {
  if (!isMarker(previous)) {
    return freeze(next);
  }
  const beforeNames = Object.keys(previous);
  const nextNames = Object.keys(next);
  if (beforeNames.length !== nextNames.length) {
    return freeze(next);
  }
  for (const name of nextNames) {
    if (!Object.hasOwn(previous, name)) {
      return freeze(next);
    }
    const left = previous[name];
    const right = next[name];
    if (left === undefined || right === undefined) {
      if (left !== right) {
        return freeze(next);
      }
      continue;
    }
    if (
      left.parent !== right.parent ||
      isClientDeferredReference(left) !== isClientDeferredReference(right) ||
      !sameOccurrence(left.deferredOccurrence, right.deferredOccurrence) ||
      !sameVariables(left.variables, right.variables)
    ) {
      return freeze(next);
    }
  }
  return previous;
}

function sameOccurrence(
  left: FragmentReference['deferredOccurrence'],
  right: FragmentReference['deferredOccurrence'],
): boolean {
  if (left === undefined && right === undefined) {
    return true;
  }
  if (left === undefined || right === undefined || left.requestId !== right.requestId) {
    return false;
  }
  if (left.path.length !== right.path.length) {
    return false;
  }
  return left.path.every((segment, index) => segment === right.path[index]);
}

/** Shallow `Object.is` over a variables record. */
export function sameVariables(left: Variables, right: Variables): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => Object.is(left[key], right[key]));
}

/**
 * Evaluates a spread's artifact arguments against the parent's variables (§6.4). An argument that
 * passes an unset variable takes the fragment variable's default from `defaults` (§7.15), as the
 * wire does.
 */
export function evaluateArguments(
  args: Readonly<Record<string, GraphQLValue>>,
  variables: Variables,
  defaults: Readonly<Record<string, GraphQLValue>> = {},
): Variables {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(args)) {
    const evaluated = evaluateValue(value, variables);
    const fallback = defaults[name];
    out[name] =
      evaluated === undefined && fallback !== undefined
        ? evaluateValue(fallback, variables)
        : evaluated;
  }
  return out;
}

/** The concrete selection for a target record: the abstract branch's fields are merged in (§3.2). */
function selectionFor(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId,
): SubscriptionSelection {
  const base = spec.selection ?? {};
  const branches = spec.abstractFields;
  if (branches === undefined) {
    return base;
  }
  const typename = state.context.storage.get(recordId, '__typename', state.top);
  const branch =
    typeof typename === 'string' ? (branches[typename] ?? branches['%other']) : undefined;
  if (branch === undefined) {
    return base;
  }
  return mergeSelections(base, branch);
}

function resolveRootAbstract(
  storage: ReadContext['storage'],
  selection: SubscriptionSelection,
  recordId: RecordId,
  top: CacheLayer | undefined,
): SubscriptionSelection {
  if (selection.abstractFields === undefined) {
    return selection;
  }
  const typename = storage.get(recordId, '__typename', top);
  const branch =
    typeof typename === 'string'
      ? (selection.abstractFields[typename] ?? selection.abstractFields['%other'])
      : undefined;
  return branch === undefined ? selection : mergeSelections(selection, branch, false);
}

function mergeSelections(
  base: SubscriptionSelection,
  extra: SubscriptionSelection,
  keepBaseAbstract = true,
): SubscriptionSelection {
  const fragmentAliases =
    base.fragmentAliases === undefined && extra.fragmentAliases === undefined
      ? undefined
      : { ...base.fragmentAliases, ...extra.fragmentAliases };
  const abstractFields = keepBaseAbstract
    ? { ...base.abstractFields, ...extra.abstractFields }
    : extra.abstractFields;
  return {
    fields: { ...base.fields, ...extra.fields },
    fragments: { ...base.fragments, ...extra.fragments },
    ...(fragmentAliases === undefined ? {} : { fragmentAliases }),
    ...(abstractFields === undefined ? {} : { abstractFields }),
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
function reuseArray(previous: unknown, elements: readonly unknown[]): unknown {
  if (Array.isArray(previous) && previous.length === elements.length) {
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

function createState(
  context: ReadContext,
  options: {
    readonly selection?: SubscriptionSelection;
    readonly mask?: boolean;
    readonly includeFragments?: boolean;
    readonly checkFetch?: boolean;
    readonly partialDocument?: boolean;
    readonly deferredRequestId?: number;
    readonly deferredBasePath?: readonly (string | number)[];
    readonly variables?: Variables;
    readonly layer?: CacheLayer;
    readonly scalars?: ScalarCodecs;
  },
  track: ReadState['track'],
): ReadState {
  const checkFetch =
    options.checkFetch === true &&
    options.mask !== false &&
    options.selection !== undefined &&
    hasHiddenOrFragments(options.selection);
  return {
    context,
    mask: options.mask ?? true,
    includeFragments: options.includeFragments === true,
    checkFetch,
    partialDocument: options.partialDocument === true,
    deferredRequestId: options.deferredRequestId,
    path: options.deferredBasePath === undefined ? [] : [...options.deferredBasePath],
    variables: options.variables ?? {},
    top: options.layer,
    baseLayer:
      options.layer === undefined && context.storage.layers.length === 1
        ? context.storage.baseLayer()
        : undefined,
    scalars: mergeScalars(options.scalars, context.config.scalars),
    track,
    lastSpreadsCovered: true,
    stepsFromConnection: null,
    partial: false,
    fetchPartial: false,
    stale: false,
    unannotatedMissing: false,
    optimisticTouched: false,
  };
}

/** Unmarshals a scalar leaf or scalar list against `state.scalars`, or falls back to `copyLeaf`. */
function unmarshalField(
  state: ReadState,
  spec: FieldSpec,
  value: unknown,
  previous: unknown,
): unknown {
  if (state.scalars !== undefined && state.scalars[spec.type]?.unmarshal !== undefined) {
    return unmarshalScalarValue(value, spec.type, spec.modifiers, state.scalars, previous);
  }
  return copyLeaf(value, previous);
}

/** Defines an own enumerable writable data property without invoking inherited setters such as `__proto__`. */
function defineOwnLeafProperty(target: object, key: PropertyKey, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Own enumerable string and symbol keys of an object leaf. */
function ownEnumerableKeys(value: object): readonly PropertyKey[] {
  const names = Object.keys(value);
  const symbols = Object.getOwnPropertySymbols(value).filter((sym) =>
    Object.prototype.propertyIsEnumerable.call(value, sym),
  );
  return symbols.length === 0 ? names : [...names, ...symbols];
}

/** Byte-for-byte equality for binary scalar leaves (`ArrayBuffer` and typed-array views). */
function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

/** Structural equality for opaque custom scalar leaves, preserving identity when unchanged. */
function sameLeafValue(
  left: unknown,
  right: unknown,
  seen = new WeakMap<object, object>(),
): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (seen.get(left) === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    seen.set(left, right);
    for (let index = 0; index < left.length; index += 1) {
      if (!sameLeafValue(left[index], right[index], seen)) {
        return false;
      }
    }
    return true;
  }
  if (Reflect.getPrototypeOf(left) !== Reflect.getPrototypeOf(right)) {
    return false;
  }
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  if (left instanceof RegExp && right instanceof RegExp) {
    return (
      left.source === right.source &&
      left.flags === right.flags &&
      left.lastIndex === right.lastIndex
    );
  }
  if (left instanceof ArrayBuffer && right instanceof ArrayBuffer) {
    return sameBytes(new Uint8Array(left), new Uint8Array(right));
  }
  if (ArrayBuffer.isView(left) && ArrayBuffer.isView(right)) {
    if (left.constructor !== right.constructor || left.byteLength !== right.byteLength) {
      return false;
    }
    return sameBytes(
      new Uint8Array(left.buffer, left.byteOffset, left.byteLength),
      new Uint8Array(right.buffer, right.byteOffset, right.byteLength),
    );
  }
  if (left instanceof Map && right instanceof Map) {
    if (left.size !== right.size) {
      return false;
    }
    seen.set(left, right);
    const leftEntries = Array.from(left.entries());
    const rightEntries = Array.from(right.entries());
    for (let index = 0; index < leftEntries.length; index += 1) {
      const leftEntry = leftEntries[index];
      const rightEntry = rightEntries[index];
      if (
        leftEntry === undefined ||
        rightEntry === undefined ||
        !sameLeafValue(leftEntry[0], rightEntry[0], seen) ||
        !sameLeafValue(leftEntry[1], rightEntry[1], seen)
      ) {
        return false;
      }
    }
    return true;
  }
  if (left instanceof Set && right instanceof Set) {
    if (left.size !== right.size) {
      return false;
    }
    seen.set(left, right);
    const leftValues = Array.from(left.values());
    const rightValues = Array.from(right.values());
    for (let index = 0; index < leftValues.length; index += 1) {
      if (!sameLeafValue(leftValues[index], rightValues[index], seen)) {
        return false;
      }
    }
    return true;
  }
  const keys = ownEnumerableKeys(left);
  if (keys.length !== ownEnumerableKeys(right).length) {
    return false;
  }
  seen.set(left, right);
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      sameLeafValue(Reflect.get(left, key), Reflect.get(right, key), seen),
  );
}

/**
 * Produces an unfrozen defensive copy of an opaque custom scalar leaf so callers can pass it to
 * merge/clone utilities without throwing on non-extensible objects or mutating cache internals.
 */
function cloneLeafValue(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const existing = seen.get(value);
  if (existing !== undefined) {
    return existing;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (let index = 0; index < value.length; index += 1) {
      out[index] = cloneLeafValue(value[index], seen);
    }
    return out;
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    const copy = new RegExp(value.source, value.flags);
    copy.lastIndex = value.lastIndex;
    return copy;
  }
  if (value instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(value, out);
    for (const [k, v] of value.entries()) {
      out.set(cloneLeafValue(k, seen), cloneLeafValue(v, seen));
    }
    return out;
  }
  if (value instanceof Set) {
    const out = new Set<unknown>();
    seen.set(value, out);
    for (const entry of value.values()) {
      out.add(cloneLeafValue(entry, seen));
    }
    return out;
  }
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  if (ArrayBuffer.isView(value)) {
    const sliced = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (value instanceof DataView) {
      return new DataView(sliced);
    }
    if (typeof value.constructor === 'function') {
      return Reflect.construct(value.constructor, [sliced]);
    }
    return new Uint8Array(sliced);
  }
  const proto = Reflect.getPrototypeOf(value);
  const out: object = proto === Object.prototype ? {} : Object.create(proto);
  seen.set(value, out);
  for (const key of ownEnumerableKeys(value)) {
    defineOwnLeafProperty(out, key, cloneLeafValue(Reflect.get(value, key), seen));
  }
  return out;
}

/**
 * A stored leaf value, defensively cloned without freezing when it is an object or an array.
 *
 * Scalars pass through. Opaque custom scalar composites (such as `JSON` scalars) are returned
 * unfrozen so callers can pass them to standard merge/clone utilities without throwing on
 * non-extensible objects, while preserving prototypes of non-plain objects and never exposing
 * cache-internal references. Unchanged leaves reuse the `previous` snapshot for structural sharing.
 */
function copyLeaf(value: unknown, previous: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (previous !== undefined && previous !== value && sameLeafValue(previous, value)) {
    return previous;
  }
  return cloneLeafValue(value);
}
