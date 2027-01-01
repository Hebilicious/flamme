/**
 * Modular heuristic merging for unkeyed embedded objects and arrays (§4.5.1).
 *
 * Extracted from `cache/write.ts` so SPAs whose GraphQL schema has no unkeyed embedded object types
 * (or modular builds without `embeddedMergeCapability`) ship 0 bytes of embedded-object
 * fingerprinting and positional array merge heuristics.
 */
import type {
  FieldSpec,
  FragmentSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { EmbeddedMergeCapability, EmbeddedMergeHelpers } from '../capabilities.js';
import { DEV, devWarn } from '../dev.js';
import { isIncluded, whenSatisfied } from '../directives.js';
import { isRecord } from './keys.js';
import { evaluateArguments } from './read.js';
import type { ResolvedField } from './storage.js';

const KEY_LIKE_FIELDS = ['id', 'slug', 'key', 'uuid', 'uid', 'code', 'name'] as const;

function spreadVars(variables: Variables, spread: FragmentSpec): Variables {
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

function selectedFieldNames(
  helpers: EmbeddedMergeHelpers,
  selection: SubscriptionSelection,
): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (current: SubscriptionSelection, vars: Variables): void => {
    for (const [name, spec] of Object.entries(current.fields ?? {})) {
      if (isIncluded(spec, vars)) {
        names.add(name);
      }
    }
    for (const [name, spread] of Object.entries(current.fragments ?? {})) {
      if (spread.when !== undefined && !whenSatisfied(spread.when, vars)) {
        continue;
      }
      if (!isIncluded(spread, vars)) {
        continue;
      }
      const fragment = helpers.fragments.get(name);
      if (fragment !== undefined) {
        visit(fragment, spreadVars(vars, spread));
      }
    }
  };
  visit(selection, helpers.variables);
  return names;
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

function mergeInlineRecords(
  helpers: EmbeddedMergeHelpers,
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
      nestedField !== undefined && helpers.mergeTypes.has(nestedField.type);
    if (
      nestedSelection !== undefined &&
      isRecord(prior) &&
      isRecord(value) &&
      sameTypename(prior, value) &&
      (nestedMergeAllowed || overlappingScalarsAgree(prior, value))
    ) {
      out[key] = mergeInlineRecords(
        helpers,
        nestedSelection,
        prior,
        value,
        selectedFieldNames(helpers, nestedSelection),
      );
    } else if (nestedSelection !== undefined && Array.isArray(prior) && Array.isArray(value)) {
      out[key] = mergeInlineArrayElements(helpers, nestedSelection, prior, value).merged;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function mergeInlineArrayElements(
  helpers: EmbeddedMergeHelpers,
  selection: SubscriptionSelection,
  previous: readonly unknown[],
  incoming: readonly unknown[],
): { readonly merged: readonly unknown[]; readonly selectionMismatch: boolean } {
  if (previous.length === 0 || incoming.length === 0) {
    return { merged: incoming, selectionMismatch: false };
  }

  const selected = selectedFieldNames(helpers, selection);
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
      return mergeInlineRecords(helpers, selection, match, item, selected);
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
      return mergeInlineRecords(helpers, selection, prior, item, selected);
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

/** Standard embedded-object merge capability hook for `cache/write.ts`. */
export const embeddedMergeCapability: EmbeddedMergeCapability =
  /* @__PURE__ */ Object.freeze<EmbeddedMergeCapability>({
    mergeSingle: (
      helpers: EmbeddedMergeHelpers,
      selection: SubscriptionSelection,
      before: ResolvedField,
      incoming: Readonly<Record<string, unknown>>,
      type: string,
      recordId: RecordId,
      fieldKey: string,
    ): Readonly<Record<string, unknown>> => {
      if (!before.found || before.link || !isRecord(before.value)) {
        return incoming;
      }
      const previous = before.value;
      if (!sameTypename(previous, incoming)) {
        return incoming;
      }
      const selected = selectedFieldNames(helpers, selection);
      const mergeAllowed = helpers.mergeTypes.has(type);
      if (!mergeAllowed && hasSelectionMismatch(previous, incoming, selected)) {
        warnEmbeddedSelectionMismatch(type, recordId, fieldKey);
      }
      if (!mergeAllowed && !overlappingScalarsAgree(previous, incoming)) {
        return incoming;
      }
      return mergeInlineRecords(helpers, selection, previous, incoming, selected);
    },
    mergeArray: (
      helpers: EmbeddedMergeHelpers,
      spec: FieldSpec,
      previous: readonly unknown[],
      incoming: readonly unknown[],
      recordId: RecordId,
      fieldKey: string,
    ): readonly unknown[] => {
      const outcome = mergeInlineArrayElements(helpers, spec.selection ?? {}, previous, incoming);
      if (outcome.selectionMismatch && !helpers.mergeTypes.has(spec.type)) {
        warnEmbeddedSelectionMismatch(spec.type, recordId, fieldKey);
      }
      return outcome.merged;
    },
  });
