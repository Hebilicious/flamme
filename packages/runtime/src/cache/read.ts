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
import type {
  DeferReadCapability,
  ListsCapability,
  ListsReadHelpers,
  LoadingCapability,
  RequiredReadCapability,
  ScalarsCapability,
} from '../capabilities.js';
import { evaluateValue, isIncluded, whenSatisfied } from '../directives.js';
import { fragmentKey } from '../mask.js';
import type { ScalarCodecs } from '../scalars.js';
import type { FieldRef, ReadContext } from './internal.js';
import { evaluateKey, isRecord } from './keys.js';

declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_FRAGMENT_ALIASES: boolean | undefined;
declare const FLAMME_CAP_ABSTRACT: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;
declare const FLAMME_CAP_EMBEDDED_MERGE: boolean | undefined;

const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_REQUIRED: boolean = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
const CAP_FRAGMENT_ALIASES: boolean =
  typeof FLAMME_CAP_FRAGMENT_ALIASES === 'undefined' || FLAMME_CAP_FRAGMENT_ALIASES;
const CAP_ABSTRACT: boolean = typeof FLAMME_CAP_ABSTRACT === 'undefined' || FLAMME_CAP_ABSTRACT;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;
const CAP_EMBEDDED_MERGE: boolean =
  typeof FLAMME_CAP_EMBEDDED_MERGE === 'undefined' || FLAMME_CAP_EMBEDDED_MERGE;
const CAP_INLINE: boolean = CAP_EMBEDDED_MERGE || CAP_ABSTRACT;
const CAP_COMPLEX_MASK: boolean = CAP_FRAGMENTS || CAP_LISTS || CAP_PAGINATE;

/** The mutable state of one read, including how to collect dependencies. */
interface ReadState {
  readonly context: ReadContext;
  readonly loading: LoadingCapability | null;
  readonly defer: DeferReadCapability | null;
  readonly required: RequiredReadCapability | null;
  readonly lists: ListsCapability | null;
  readonly scalarsCap: ScalarsCapability | null;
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

  if (CAP_LOADING && options.loading === true) {
    const frame =
      state.loading === null
        ? null
        : state.loading.buildFrame({
            context,
            selection: options.selection,
            recordId: parent,
            variables: state.variables,
            mask: state.mask,
            top: state.top,
            track: state.track,
            readField: (spec, recId, fieldKey) =>
              readField(state, spec, recId, fieldKey, undefined),
            markPartial: () => {
              state.partial = true;
            },
          });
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
    ...(CAP_REQUIRED && outcome.requiredNullPath !== undefined
      ? { requiredNullPath: outcome.requiredNullPath }
      : {}),
    ...(state.missingField === undefined ? {} : { missingField: state.missingField }),
    ...(CAP_LOADING && state.unannotatedMissing ? { unannotatedMissing: true } : {}),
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
    ...(CAP_REQUIRED && outcome.requiredNullPath !== undefined
      ? { requiredNullPath: outcome.requiredNullPath }
      : {}),
    ...(state.missingField === undefined ? {} : { missingField: state.missingField }),
    ...(CAP_LOADING && state.unannotatedMissing ? { unannotatedMissing: true } : {}),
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
  let result =
    (CAP_FRAGMENTS &&
      selection.fragments !== undefined &&
      Object.keys(selection.fragments).length > 0) ||
    (CAP_FRAGMENTS &&
      CAP_FRAGMENT_ALIASES &&
      selection.fragmentAliases !== undefined &&
      Object.keys(selection.fragmentAliases).length > 0);
  if (!result && selection.fields !== undefined) {
    for (const [name, spec] of Object.entries(selection.fields)) {
      if (
        (name !== '__typename' && spec.visible !== true) ||
        (CAP_DEFER && spec.defer !== undefined) ||
        (spec.selection !== undefined && hasHiddenOrFragments(spec.selection)) ||
        (CAP_ABSTRACT &&
          spec.abstractFields !== undefined &&
          Object.values(spec.abstractFields).some(hasHiddenOrFragments))
      ) {
        result = true;
        break;
      }
    }
  }
  if (CAP_ABSTRACT && !result && selection.abstractFields !== undefined) {
    result = Object.values(selection.abstractFields).some(hasHiddenOrFragments);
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

function checkFieldComplete(
  context: ReadContext,
  spec: FieldSpec,
  recordId: RecordId,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  const nextStep = nextSteps(stepsFromConnection, spec);
  if (CAP_LISTS && spec.list !== undefined && !spec.list.connection) {
    const ids = context.capabilities?.lists?.readKnownListIds(context, spec.list.name, top) ?? null;
    if (ids === null) {
      return false;
    }
    if (spec.selection !== undefined || spec.abstractFields !== undefined) {
      for (let index = 0; index < ids.length; index += 1) {
        const id = ids[index]!;
        if (!checkValueComplete(context, spec, id, true, variables, top, nextStep)) {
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
  return checkValueComplete(context, spec, value, resolved.link, variables, top, nextStep);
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
      CAP_FRAGMENT_ALIASES &&
      selection.fragmentAliases !== undefined &&
      Object.keys(selection.fragmentAliases).length > 0,
  };
  maskedPlanCache.set(selection, plan);
  return plan;
}

const allSpreadsCoveredCache = new WeakMap<
  ReadonlyMap<string, SubscriptionSelection>,
  WeakMap<SubscriptionSelection, { readonly version: number; readonly covered: boolean }>
>();

function allSpreadsCovered(context: ReadContext, selection: SubscriptionSelection): boolean {
  if (CAP_FRAGMENT_ALIASES && selection.fragmentAliases !== undefined) {
    return false;
  }
  const spreads = selection.fragments;
  if (spreads === undefined) {
    return true;
  }
  const version = context.fragmentsVersion;
  let bySelection =
    version === undefined ? undefined : allSpreadsCoveredCache.get(context.fragments);
  const cached = bySelection?.get(selection);
  if (cached !== undefined && cached.version === version) {
    return cached.covered;
  }
  let covered = true;
  for (const [name, spread] of Object.entries(spreads)) {
    if (
      spread.when !== undefined ||
      spread.directives !== undefined ||
      (CAP_DEFER && spread.defer !== undefined)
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
    (!CAP_FRAGMENT_ALIASES || fragment.fragmentAliases === undefined) &&
    (!CAP_ABSTRACT || fragment.abstractFields === undefined) &&
    Object.keys(spread.arguments).length === 0;
  if (covered && fragment.fields !== undefined) {
    const parentFields = selection.fields;
    for (const [name, fragSpec] of Object.entries(fragment.fields)) {
      if (name === '__typename') {
        continue;
      }
      const parentSpec = parentFields?.[name];
      if (
        parentSpec === undefined ||
        parentSpec.keyRaw !== fragSpec.keyRaw ||
        fragSpec.selection !== undefined ||
        (CAP_ABSTRACT && fragSpec.abstractFields !== undefined) ||
        fragSpec.directives !== undefined
      ) {
        covered = false;
        break;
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

  const aliases = CAP_FRAGMENT_ALIASES ? selection.fragmentAliases : undefined;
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

function checkValueComplete(
  context: ReadContext,
  spec: FieldSpec,
  value: unknown,
  isLink: boolean,
  variables: Variables,
  top: CacheLayer | undefined,
  stepsFromConnection: number | null,
): boolean {
  if (value === null) {
    return true;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      if (
        entry !== null &&
        !checkValueComplete(
          context,
          spec,
          entry,
          typeof entry === 'string',
          variables,
          top,
          stepsFromConnection,
        )
      ) {
        return false;
      }
    }
    return true;
  }
  if (isLink) {
    if (typeof value !== 'string') {
      return true;
    }
    const targetSel = resolveFieldSelection(spec, context.storage.get(value, '__typename', top));
    return (
      targetSel === undefined ||
      checkRecordComplete(context, targetSel, value, variables, top, stepsFromConnection)
    );
  }
  if (!isRecord(value)) {
    return true;
  }
  const targetSel = resolveFieldSelection(spec, value['__typename']);
  if (targetSel?.fields === undefined) {
    return true;
  }
  for (const name in targetSel.fields) {
    if (!Object.hasOwn(targetSel.fields, name)) {
      continue;
    }
    const child = targetSel.fields[name]!;
    if ((name === '__typename' && child.visible !== true) || !isIncluded(child, variables)) {
      continue;
    }
    if (
      !checkInlineFieldComplete(context, name, child, value, variables, top, stepsFromConnection)
    ) {
      return false;
    }
  }
  return true;
}

function resolveFieldSelection(
  spec: FieldSpec,
  typename: unknown,
): SubscriptionSelection | undefined {
  if (CAP_ABSTRACT && spec.abstractFields !== undefined && typeof typename === 'string') {
    const branch = spec.abstractFields[typename] ?? spec.abstractFields['%other'];
    if (branch !== undefined) {
      return branch;
    }
  }
  return spec.selection;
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
    return (
      (CAP_LISTS || CAP_PAGINATE) &&
      stepsFromConnection === 1 &&
      evaluateKey(spec.keyRaw, variables) === 'cursor'
    );
  }
  if (spec.selection === undefined && spec.abstractFields === undefined) {
    return true;
  }
  const entry = value[name];
  return checkValueComplete(
    context,
    spec,
    entry,
    typeof entry === 'string',
    variables,
    top,
    CAP_LISTS || CAP_PAGINATE ? nextSteps(stepsFromConnection, spec) : null,
  );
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
      CAP_OPTIMISTIC_LAYERS &&
      baseLayer === undefined &&
      !state.optimisticTouched &&
      recordId !== '_ROOT_' &&
      state.context.storage.hasOptimisticOverlay(recordId, state.top)
    ) {
      state.optimisticTouched = true;
    }
    pushSelectionRefs(state, selection, recordId);
    state.partial = true;
    if (CAP_LOADING && selectionHasUnannotatedVisibleField(selection)) {
      state.unannotatedMissing = true;
    }
    return { value: null, cascaded: false };
  }
  if (
    CAP_OPTIMISTIC_LAYERS &&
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
    CAP_COMPLEX_MASK && state.mask && state.checkFetch
      ? state.lastPlanSelection === selection
        ? state.lastPlan
        : loadStatePlan(state, selection)
      : undefined;
  const spreadsCovered = state.lastSpreadsCovered;
  const checkComplexMasked = CAP_COMPLEX_MASK && plan !== undefined && plan.hasComplexMasked;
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
          CAP_DEFER &&
          state.defer !== null &&
          spec.defer !== undefined &&
          spec.defer.kind === 'fragment' &&
          state.defer.isDeferActive(spec.defer, state.variables)
        ) {
          state.fetchPartial = true;
          continue;
        }
        state.partial = true;
        state.missingField ??= key;
        if (CAP_LOADING && spec.loading === undefined) {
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
        if (CAP_COMPLEX_MASK) {
          if (
            checkComplexMasked &&
            !state.fetchPartial &&
            name !== '__typename' &&
            !isPlainMaskedField(spec) &&
            isIncluded(spec, state.variables) &&
            !checkFieldComplete(
              state.context,
              spec,
              recordId,
              state.variables,
              state.top,
              stepsHere,
            )
          ) {
            state.fetchPartial = true;
          }
        } else if (
          state.checkFetch &&
          !state.fetchPartial &&
          name !== '__typename' &&
          isIncluded(spec, state.variables) &&
          !state.context.storage.has(recordId, evaluateKey(spec.keyRaw, state.variables), state.top)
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

      const embeddedCursor =
        (CAP_LISTS || CAP_PAGINATE) && fieldKey === 'cursor' && stepsHere === 1;
      if (CAP_LISTS || CAP_PAGINATE) {
        state.stepsFromConnection = nextSteps(stepsHere, spec);
      }
      if (CAP_DEFER && state.deferredRequestId !== undefined) {
        state.path.push(name);
      }
      const result = readField(state, spec, recordId, fieldKey, previousValue(previous, name));
      if (CAP_DEFER && state.deferredRequestId !== undefined) {
        state.path.pop();
      }
      if (CAP_LISTS || CAP_PAGINATE) {
        state.stepsFromConnection = stepsHere;
      }
      if (result.missing && embeddedCursor) {
        if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (result.missing) {
        if (
          CAP_DEFER &&
          state.defer !== null &&
          spec.defer !== undefined &&
          spec.defer.kind === 'fragment' &&
          state.defer.isDeferActive(spec.defer, state.variables)
        ) {
          state.fetchPartial = true;
          continue;
        }
        state.partial = true;
        state.missingField ??= name;
        if (CAP_LOADING && spec.loading === undefined) {
          state.unannotatedMissing = true;
        }
        if (
          CAP_REQUIRED &&
          state.required !== null &&
          spec.required === true &&
          !state.partialDocument
        ) {
          state.required.warnMissing(recordId, name);
          cascade = true;
        } else if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (CAP_REQUIRED && result.cascaded === true) {
        if (spec.abstractHasRequired === true && state.required !== null) {
          out[name] = state.required.poison();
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
      if (
        CAP_REQUIRED &&
        state.required !== null &&
        result.value === null &&
        spec.required === true
      ) {
        state.required.warnMissing(recordId, name);
        cascade = true;
        requiredNullPath ??= [name];
        continue;
      }
      found += 1;
      out[name] = result.value;
    }
  }

  if (CAP_LISTS && stamp !== undefined) {
    out['__id'] = stamp;
  }

  if (
    CAP_FRAGMENTS &&
    state.mask &&
    selection.fragments !== undefined &&
    Object.keys(selection.fragments).length > 0
  ) {
    const occurrence =
      !CAP_DEFER || state.deferredRequestId === undefined
        ? undefined
        : freeze({ requestId: state.deferredRequestId, path: freeze([...state.path]) });
    out[fragmentKey] = reuseMarker(
      previousValue(previous, fragmentKey),
      markerOf(selection.fragments, recordId, state.variables, state.defer, occurrence),
      state.defer,
    );
    found += 1;
  }
  if (
    CAP_FRAGMENTS &&
    CAP_FRAGMENT_ALIASES &&
    state.mask &&
    selection.fragmentAliases !== undefined
  ) {
    const occurrence =
      !CAP_DEFER || state.deferredRequestId === undefined
        ? undefined
        : freeze({ requestId: state.deferredRequestId, path: freeze([...state.path]) });
    for (const [alias, spec] of Object.entries(selection.fragmentAliases)) {
      out[alias] = aliasReference(
        spec,
        recordId,
        state.variables,
        previousValue(previous, alias),
        state.defer,
        occurrence,
      );
      found += 1;
    }
  }

  if (CAP_FRAGMENTS && CAP_REFETCH && state.includeFragments) {
    walkSpreadFragments(state, selection, recordId);
  } else if (CAP_COMPLEX_MASK && plan !== undefined && !state.fetchPartial && !state.partial) {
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
      CAP_FRAGMENTS &&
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

  if (CAP_REQUIRED && cascade) {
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

/**
 * The `(record, field)` pairs a selection reads from one record, for a record that is not there yet.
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
    if (CAP_LISTS && spec.list !== undefined && state.lists !== null) {
      state.track(state.lists.listRecordId(spec.list.name), state.lists.listIdsField);
      continue;
    }
    state.track(recordId, evaluateKey(spec.keyRaw, state.variables));
  }
}

function listsReadHelpers(state: ReadState): ListsReadHelpers {
  return {
    context: state.context,
    top: state.top,
    baseLayer: state.baseLayer,
    partialDocument: state.partialDocument,
    deferredRequestId: state.deferredRequestId,
    path: state.path,
    track: state.track,
    markOptimisticTouched: () => {
      state.optimisticTouched = true;
    },
    readRecord: (spec, recordId, previous) =>
      readRecord(state, selectionFor(state, spec, recordId), recordId, previous),
    readElementArray: (spec, value, ownerRecordId, previous) =>
      readElementArray(state, spec, value, ownerRecordId, previous),
    poison: () => state.required?.poison() ?? freeze({}),
    reuseArray,
  };
}

/** One field: a list, an inline embedded value, a link, or a scalar. */
function readField(
  state: ReadState,
  spec: FieldSpec,
  recordId: RecordId,
  fieldKey: string,
  previous: unknown,
): FieldValue {
  if (CAP_LISTS && spec.list !== undefined && !spec.list.connection) {
    return state.lists === null
      ? MISSING
      : state.lists.readListField(listsReadHelpers(state), spec, recordId, previous);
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
    if (!hasComposite || !CAP_INLINE) {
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
  return readLinked(
    state,
    spec,
    link,
    previous,
    CAP_LISTS ? state.lists?.listIDOf(spec, recordId) : undefined,
  );
}

function readLinked(
  state: ReadState,
  spec: FieldSpec,
  link: RecordId,
  previous: unknown,
  stamp?: string,
): FieldValue {
  const read = readRecord(state, selectionFor(state, spec, link), link, previous, stamp);
  if (CAP_REQUIRED && read.cascaded) {
    return spec.abstractHasRequired === true && state.required !== null
      ? { missing: false, value: state.required.poison() }
      : cascadedField(read.requiredNullPath);
  }
  if (read.value === null && state.partialDocument) {
    return MISSING;
  }
  return { missing: false, value: read.value === null ? null : freeze(read.value) };
}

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
    if (CAP_DEFER && state.deferredRequestId !== undefined) {
      state.path.push(index);
    }
    const read =
      typeof entry === 'string'
        ? readRecord(state, selectionFor(state, spec, entry), entry, previousValue(previous, index))
        : CAP_INLINE
          ? readInline(state, spec, entry, ownerRecordId, previousValue(previous, index))
          : { value: null, cascaded: false };
    if (CAP_DEFER && state.deferredRequestId !== undefined) {
      state.path.pop();
    }
    if (CAP_REQUIRED && read.cascaded === true) {
      if (spec.abstractHasRequired === true && state.required !== null) {
        elements.push(state.required.poison());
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
  if (CAP_REQUIRED && cascaded) {
    return cascadedField(requiredNullPath);
  }
  return { missing: false, value: reuseArray(previous, elements) };
}

function isLinkValue(value: unknown): value is string | null {
  return typeof value === 'string' || value === null;
}

/** Reads an inlined embedded value, descending with the same selection and variable state. */
function readInline(
  state: ReadState,
  spec: FieldSpec,
  value: unknown,
  ownerRecordId: RecordId,
  previous: unknown,
): FieldValue {
  if (Array.isArray(value)) {
    if (spec.selection !== undefined && value.every(isCompositeEntry)) {
      return readElementArray(state, spec, value, ownerRecordId, previous);
    }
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
      if (!CAP_REQUIRED || read.cascaded !== true) {
        elements.push(read.value);
        continue;
      }
      if (spec.abstractHasRequired === true && state.required !== null) {
        elements.push(state.required.poison());
        continue;
      }
      cascaded = true;
      if (read.requiredNullPath !== undefined) {
        requiredNullPath ??= [index, ...read.requiredNullPath];
      }
    }
    if (CAP_REQUIRED && cascaded) {
      return cascadedField(requiredNullPath);
    }
    return { missing: false, value: reuseArray(previous, elements) };
  }
  if (!isRecord(value)) {
    return { missing: false, value };
  }
  const baseSelection = spec.selection ?? {};
  const branches = CAP_ABSTRACT ? spec.abstractFields : undefined;
  const inlineBranch =
    CAP_ABSTRACT && branches !== undefined && typeof value['__typename'] === 'string'
      ? (branches[value['__typename']] ?? branches['%other'])
      : undefined;
  const effectiveSelection =
    CAP_ABSTRACT && inlineBranch !== undefined
      ? mergeSelections(baseSelection, inlineBranch)
      : baseSelection;
  const read = readInlineObject(state, effectiveSelection, value, ownerRecordId, previous);
  if (CAP_REQUIRED && read.cascaded) {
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
        (CAP_COMPLEX_MASK
          ? !checkInlineFieldComplete(
              state.context,
              name,
              spec,
              value,
              state.variables,
              state.top,
              stepsHere,
            )
          : !(name in value))
      ) {
        state.fetchPartial = true;
      }
      continue;
    }
    if (!isIncluded(spec, state.variables)) {
      continue;
    }
    if (!(name in value)) {
      if (CAP_LISTS && spec.list !== undefined && state.lists !== null) {
        state.track(state.lists.listRecordId(spec.list.name), state.lists.listIdsField);
      }
      if (
        (CAP_LISTS || CAP_PAGINATE) &&
        evaluateKey(spec.keyRaw, state.variables) === 'cursor' &&
        stepsHere === 1
      ) {
        if (!state.mask) {
          out[name] = null;
        }
        continue;
      }
      if (
        CAP_DEFER &&
        state.defer !== null &&
        spec.defer !== undefined &&
        spec.defer.kind === 'fragment' &&
        state.defer.isDeferActive(spec.defer, state.variables)
      ) {
        state.fetchPartial = true;
        continue;
      }
      state.partial = true;
      state.missingField ??= name;
      if (CAP_LOADING && spec.loading === undefined) {
        state.unannotatedMissing = true;
      }
      if (
        CAP_REQUIRED &&
        state.required !== null &&
        spec.required === true &&
        !state.partialDocument
      ) {
        state.required.warnMissing(inlineOwner(selection, value), name);
        cascade = true;
      } else if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    const raw = value[name];
    if (CAP_LISTS || CAP_PAGINATE) {
      state.stepsFromConnection = nextSteps(stepsHere, spec);
    }
    const field = readInlineField(state, spec, raw, ownerRecordId, previousValue(previous, name));
    if (CAP_LISTS || CAP_PAGINATE) {
      state.stepsFromConnection = stepsHere;
    }
    if (field.missing) {
      state.partial = true;
      if (CAP_REQUIRED && state.required !== null && spec.required === true) {
        state.required.warnMissing(inlineOwner(selection, value), name);
        cascade = true;
      } else if (!state.mask) {
        out[name] = null;
      }
      continue;
    }
    if (CAP_REQUIRED && field.cascaded === true) {
      if (spec.abstractHasRequired === true && state.required !== null) {
        out[name] = state.required.poison();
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
    if (CAP_REQUIRED && state.required !== null && field.value === null && spec.required === true) {
      state.required.warnMissing(inlineOwner(selection, value), name);
      cascade = true;
      requiredNullPath ??= [name];
      continue;
    }
    found += 1;
    out[name] = field.value;
  }
  if (CAP_REQUIRED && cascade) {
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
  if (CAP_LISTS && spec.list !== undefined && !spec.list.connection) {
    return state.lists === null
      ? MISSING
      : state.lists.readInlineListField(
          listsReadHelpers(state),
          spec,
          value,
          ownerRecordId,
          previous,
        );
  }
  if (spec.selection !== undefined && typeof value === 'string') {
    return readLinked(
      state,
      spec,
      value,
      previous,
      CAP_LISTS ? state.lists?.listIDOf(spec, ownerRecordId) : undefined,
    );
  }
  if (spec.selection === undefined) {
    return { missing: false, value: unmarshalField(state, spec, value, previous) };
  }
  return readInline(state, spec, value, ownerRecordId, previous);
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

/** One ` $fragments` entry: a reference, or `undefined` for a spread its condition excludes. */
type MarkerEntry = FragmentReference | undefined;

function markerOf(
  fragments: Readonly<Record<string, FragmentSpec>>,
  recordId: RecordId | null,
  variables: Variables,
  defer: DeferReadCapability | null,
  occurrence?: FragmentReference['deferredOccurrence'],
): Record<string, MarkerEntry> {
  const refs: Record<string, MarkerEntry> = {};
  if (recordId === null) {
    return refs;
  }
  for (const [name, spec] of Object.entries(fragments)) {
    if (isIncluded(spec, variables)) {
      const ref: FragmentReference = {
        parent: recordId,
        variables: evaluateArguments(spec.arguments, variables, spec.defaults),
        ...(CAP_DEFER && occurrence !== undefined ? { deferredOccurrence: occurrence } : {}),
      };
      refs[name] =
        CAP_DEFER && spec.defer?.client === true && defer !== null
          ? defer.markClientDeferred(ref)
          : ref;
    } else {
      refs[name] = undefined;
    }
  }
  return refs;
}

function aliasReference(
  spec: FragmentAliasSpec,
  recordId: RecordId,
  variables: Variables,
  previous: unknown,
  defer: DeferReadCapability | null,
  occurrence?: FragmentReference['deferredOccurrence'],
): unknown {
  if (!isIncluded(spec, variables)) {
    return undefined;
  }
  const marker: Record<string, MarkerEntry> = {
    ...markerOf(spec.fragments ?? {}, recordId, variables, defer, occurrence),
    [spec.fragment]: {
      parent: recordId,
      variables: evaluateArguments(spec.arguments, variables, spec.defaults),
      ...(occurrence === undefined ? {} : { deferredOccurrence: occurrence }),
    },
  };
  const before = isRecord(previous) ? previous[fragmentKey] : undefined;
  const reused = reuseMarker(before, marker, defer);
  return reused === before && isRecord(previous) ? previous : freeze({ [fragmentKey]: reused });
}

function isMarker(value: unknown): value is Record<string, MarkerEntry> {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (entry) =>
        entry === undefined ||
        (isRecord(entry) && typeof entry['parent'] === 'string' && isRecord(entry['variables'])),
    )
  );
}

function reuseMarker(
  previous: unknown,
  next: Record<string, MarkerEntry>,
  defer: DeferReadCapability | null,
): Record<string, MarkerEntry> {
  if (!isMarker(previous)) return freeze(next);
  const nextNames = Object.keys(next);
  if (Object.keys(previous).length !== nextNames.length) return freeze(next);
  for (const name of nextNames) {
    if (!Object.hasOwn(previous, name)) return freeze(next);
    const left = previous[name];
    const right = next[name];
    if (left === undefined || right === undefined) {
      if (left !== right) return freeze(next);
      continue;
    }
    if (
      left.parent !== right.parent ||
      (CAP_DEFER &&
        defer !== null &&
        (defer.isClientDeferred(left) !== defer.isClientDeferred(right) ||
          !defer.sameOccurrence(left.deferredOccurrence, right.deferredOccurrence))) ||
      !sameVariables(left.variables, right.variables)
    ) {
      return freeze(next);
    }
  }
  return previous;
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
  if (!CAP_ABSTRACT) {
    return base;
  }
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
  if (!CAP_ABSTRACT || selection.abstractFields === undefined) {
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
  if (!isRecord(previous)) return freeze(out);
  const afterKeys = Object.keys(out);
  if (Object.keys(previous).length !== afterKeys.length) return freeze(out);
  for (const key of afterKeys) {
    if (!Object.is(previous[key], out[key])) return freeze(out);
  }
  return previous;
}

/** Reuses the previous array when it has the same shape and every element is identical (§6.5). */
function reuseArray(previous: unknown, elements: readonly unknown[]): unknown {
  return Array.isArray(previous) &&
    previous.length === elements.length &&
    elements.every((el, i) => Object.is(previous[i], el))
    ? previous
    : freeze([...elements]);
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
  const caps = context.capabilities;
  const defer = CAP_DEFER ? (caps?.defer ?? null) : null;
  const scalarsCap = CAP_SCALARS ? (caps?.scalars ?? null) : null;
  const checkFetch =
    options.checkFetch === true &&
    options.mask !== false &&
    options.selection !== undefined &&
    hasHiddenOrFragments(options.selection);
  return {
    context,
    loading: CAP_LOADING ? (caps?.loading ?? null) : null,
    defer,
    required: CAP_REQUIRED ? (caps?.required ?? null) : null,
    lists: CAP_LISTS ? (caps?.lists ?? null) : null,
    scalarsCap,
    mask: options.mask ?? true,
    includeFragments: options.includeFragments === true,
    checkFetch,
    partialDocument: options.partialDocument === true,
    deferredRequestId: !CAP_DEFER || defer === null ? undefined : options.deferredRequestId,
    path:
      !CAP_DEFER || defer === null || options.deferredBasePath === undefined
        ? []
        : [...options.deferredBasePath],
    variables: options.variables ?? {},
    top: options.layer,
    baseLayer:
      options.layer === undefined && context.storage.layers.length === 1
        ? context.storage.baseLayer()
        : undefined,
    scalars:
      !CAP_SCALARS || scalarsCap === null
        ? undefined
        : scalarsCap.merge(options.scalars, context.config.scalars),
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

function unmarshalField(
  state: ReadState,
  spec: FieldSpec,
  value: unknown,
  previous: unknown,
): unknown {
  if (
    CAP_SCALARS &&
    state.scalarsCap !== null &&
    state.scalars !== undefined &&
    state.scalars[spec.type]?.unmarshal !== undefined
  ) {
    return state.scalarsCap.unmarshal(value, spec.type, spec.modifiers, state.scalars, previous);
  }
  return CAP_SCALARS && state.scalarsCap !== null
    ? state.scalarsCap.copyLeaf(value, previous)
    : copyPlainLeaf(value, previous);
}

function samePlainLeaf(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, i) => samePlainLeaf(item, right[i]))
    );
  }
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (k) => Object.hasOwn(right, k) && samePlainLeaf(Reflect.get(left, k), Reflect.get(right, k)),
    )
  );
}

function clonePlainLeaf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(clonePlainLeaf);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    Object.defineProperty(out, k, {
      value: clonePlainLeaf(v),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function copyPlainLeaf(value: unknown, previous: unknown): unknown {
  return typeof value !== 'object' || value === null
    ? value
    : previous !== undefined && previous !== value && samePlainLeaf(previous, value)
      ? previous
      : clonePlainLeaf(value);
}
