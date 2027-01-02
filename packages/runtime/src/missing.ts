/**
 * Missing-field recovery and client-mode `@defer` batching (`FLM-11`).
 *
 * Explicit state machine for tick-coalesced batching:
 *
 * - States: `'idle' | 'scheduled' | 'flushing' | 'disposed'`.
 * - Enqueueing a missing-field read transitions `'idle' -> 'scheduled'` and schedules one
 *   microtask flush; enqueueing while `'flushing'` queues for the next tick so nothing is dropped.
 * - Identical `(parent, artifact, variables, missingKeys)` requests in the same tick share one
 *   promise, and distinct records sharing the same target, variable declarations, and values batch
 *   into a single GraphQL request (`nodes(ids: $ids)` when available, else aliased root fields).
 * - Account isolation: every recovery batch captures `cache.dataEpoch` and `resetGeneration`;
 *   `reset()` (called on `cache.clearData()`) aborts every active request, drops queued entries,
 *   and prevents any late response from the previous account from writing into the next cache.
 * - Loop prevention: any field (including nested paths) still missing after a completed fetch is
 *   recorded in `#attempted` with a dev warning and never fetched again until `clearData()`.
 */
import {
  resolveRefetchArtifact,
  type Artifact,
  type DeferredSpec,
  type DeferredStatus,
  type FieldSpec,
  type FragmentReference,
  type RecordId,
  type RefetchTargetSpec,
  type SubscriptionSelection,
  type Variables,
} from './artifact.js';
import type { Cache, CacheConfig } from './cache.js';
import {
  asRecord,
  evaluateKey,
  fieldNameOf,
  isRecord,
  keyFieldsForType,
  recordIdFor,
  responseKeyFor,
} from './cache/keys.js';
import { evaluateArguments } from './cache/read.js';
import {
  isClientDisposed,
  type Client,
  type GraphQLResponseError,
  type ResolvedPersistedQueryConfig,
  type TransportRequest,
} from './client.js';
import { ensureClientDeferredTracker, getDeferredTrackerSync } from './client-defer.js';
import { ensureClientMissingBatcher, getMissingBatcherSync } from './client-refetch.js';
import { FlammeRuntimeError, NetworkError } from './errors.js';
import type { DocumentStore } from './store.js';
import { marshalInputs } from './variables.js';
import {
  allocateCorrelationId,
  emitRequestTrace,
  safeErrorMessage,
  type RequestCause,
  type RequestOutcomeKind,
} from './causality.js';
import { devWarn } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');
import {
  activeClientDeferredSpecs,
  isClientDeferredReference,
  markClientDeferredReference,
} from './deferred-lite.js';
import { isIncluded } from './directives.js';

export { activeClientDeferredSpecs, isClientDeferredReference, markClientDeferredReference };
import { isPending } from './loading.js';
import { isPersistedQueryMiss } from './network/transport.js';
import { readDocument, reportPartial, resolveExposedData, ROOT_RECORD } from './reader.js';
import { stableStringify } from './requests.js';
import { mergeScalars, type ScalarCodecs } from './scalars.js';

interface PendingJoinTrace {
  readonly operationName: string;
  readonly hash: string;
  readonly cause: RequestCause;
  readonly startedAt: number;
}

interface InFlightBatchMeta {
  correlationId: number | null;
  causes: RequestCause[];
  readonly pendingJoiners: PendingJoinTrace[];
}

const batcherInFlightMeta = new WeakMap<MissingFieldBatcher, Map<string, InFlightBatchMeta>>();

function batchMetaMapOf(batcher: MissingFieldBatcher): Map<string, InFlightBatchMeta> {
  let map = batcherInFlightMeta.get(batcher);
  if (map === undefined) {
    map = new Map();
    batcherInFlightMeta.set(batcher, map);
  }
  return map;
}

function emitMissingTrace(
  client: Client,
  params: {
    readonly correlationId: number;
    readonly operationName: string;
    readonly hash: string;
    readonly cause: RequestCause;
    readonly causes: readonly RequestCause[];
    readonly outcome: RequestOutcomeKind;
    readonly after?: number;
    readonly startedAt: number;
    readonly endedAt: number;
    readonly errors?: readonly string[];
  },
): void {
  emitRequestTrace(client, {
    correlationId: params.correlationId,
    operationName: params.operationName,
    kind: 'query',
    hash: params.hash,
    policy: 'NetworkOnly',
    cause: params.cause,
    causes: params.causes,
    outcome: params.outcome,
    ...(params.after === undefined ? {} : { after: params.after }),
    startedAt: params.startedAt,
    endedAt: params.endedAt,
    durationMs: Math.max(0, params.endedAt - params.startedAt),
    errors: params.errors ?? [],
  });
}

/** Missing subset of a fragment's selection for one cached record. */
interface MissingSelection {
  readonly selection: SubscriptionSelection;
  readonly keys: readonly string[];
}

interface PendingEntry {
  readonly artifact: Artifact;
  readonly companion: Artifact<'query'>;
  readonly target: RefetchTargetSpec;
  readonly parent: RecordId;
  readonly keyValue: unknown;
  readonly variables: Variables;
  readonly missing: MissingSelection;
  readonly printed: string;
  readonly extraDecls: readonly string[];
  readonly extraValues: Readonly<Record<string, unknown>>;
  readonly targetKey: string;
  readonly dedupeKey: string;
  readonly epoch: number;
  readonly generation: number;
  readonly force: boolean;
  readonly startedSeq: number;
  readonly cause?: RequestCause;
  readonly signal?: AbortSignal;
  promise?: Promise<readonly GraphQLResponseError[]>;
  readonly resolve: (errors: readonly GraphQLResponseError[]) => void;
  readonly reject: (error: unknown) => void;
}

type BatcherState = 'idle' | 'scheduled' | 'disposed';

/** Extracts the fragment's own selection from either a fragment artifact or its refetch companion. */
function fragmentSelectionOf(artifact: Artifact): SubscriptionSelection {
  if (artifact.kind === 'fragment') {
    return artifact.selection;
  }
  const target = artifact.refetchTarget;
  if (target === undefined) {
    return artifact.selection;
  }
  const rootField = artifact.selection.fields?.[target.field];
  if (rootField === undefined) {
    return artifact.selection;
  }
  if (target.inlineFragment) {
    const branch = rootField.abstractFields?.[target.targetType];
    if (branch !== undefined) {
      return branch;
    }
  }
  return rootField.selection ?? artifact.selection;
}

function joinMissingPath(prefix: string, segment: string): string {
  return prefix.length === 0 ? segment : `${prefix}.${segment}`;
}

/**
 * Walks `selection` against `cache.storage` for `(parent, variables)` and returns only the fields
 * missing from cache (or every included field when `force` is `true`), plus `__typename` and key
 * fields so the response normalizes onto `parent`. Excludes any full dotted path present in
 * `excludedKeys` so nested missing fields never loop.
 */
function findMissingSelection(
  cache: Cache,
  selection: SubscriptionSelection,
  parent: RecordId,
  variables: Variables,
  excludedKeys?: ReadonlySet<string>,
  pathPrefix = '',
  force = false,
  target?: RefetchTargetSpec,
): MissingSelection | null {
  const fields = selection.fields;
  if (fields === undefined) {
    return null;
  }
  const missingFields: Record<string, FieldSpec> = {};
  const keys: string[] = [];

  for (const [name, spec] of Object.entries(fields)) {
    if (name === '__typename') {
      continue;
    }
    if (!isIncluded(spec, variables)) {
      continue;
    }
    const fieldKey = evaluateKey(spec.keyRaw, variables);
    const fullPath = joinMissingPath(pathPrefix, fieldKey);
    if (!force && excludedKeys?.has(fullPath) === true) {
      continue;
    }
    if (force) {
      missingFields[name] = spec;
      keys.push(fullPath);
      continue;
    }
    const resolved = cache.storage.resolve(parent, fieldKey);
    if (!resolved.found) {
      missingFields[name] = spec;
      keys.push(fullPath);
      continue;
    }
    if (spec.selection !== undefined) {
      if (resolved.link && typeof resolved.value === 'string') {
        const sub = findMissingSelection(
          cache,
          spec.selection,
          resolved.value,
          variables,
          excludedKeys,
          fullPath,
        );
        if (sub !== null) {
          missingFields[name] = { ...spec, selection: sub.selection };
          keys.push(...sub.keys);
        }
      } else if (resolved.link && Array.isArray(resolved.value)) {
        const merged = mergeArrayMissing(
          cache,
          spec.selection,
          resolved.value,
          variables,
          excludedKeys,
          `${fullPath}[]`,
        );
        if (merged !== null) {
          missingFields[name] = { ...spec, selection: merged.selection };
          keys.push(...merged.keys);
        }
      } else if (!resolved.link && isRecord(resolved.value)) {
        const sub = findMissingInline(
          spec.selection,
          resolved.value,
          variables,
          excludedKeys,
          fullPath,
        );
        if (sub !== null) {
          missingFields[name] = { ...spec, selection: sub.selection };
          keys.push(...sub.keys);
        }
      }
    }
  }

  if (keys.length === 0) {
    return null;
  }

  if (fields['__typename'] !== undefined) {
    missingFields['__typename'] = fields['__typename'];
  }
  const typeName = parent.split(':')[0] ?? '';
  for (const keyField of keyFieldsForType(cache.config, typeName)) {
    const keySpec = fields[keyField];
    if (keySpec !== undefined && missingFields[keyField] === undefined) {
      missingFields[keyField] = keySpec;
    }
  }
  if (
    target !== undefined &&
    responseKeyFor({ fields: missingFields }, target.keyField) === undefined
  ) {
    const keySpec = fields[target.keyField];
    if (keySpec !== undefined) {
      missingFields[target.keyField] = keySpec;
    } else {
      missingFields[target.keyField] = {
        type: target.argType.replace(/!$/u, ''),
        modifiers: target.argType,
        keyRaw: target.keyField,
      };
    }
  }

  return {
    selection: { fields: missingFields },
    keys: keys.toSorted(),
  };
}

/** Merges missing sub-selections across a linked record array. */
function mergeArrayMissing(
  cache: Cache,
  selection: SubscriptionSelection,
  ids: readonly unknown[],
  variables: Variables,
  excludedKeys: ReadonlySet<string> | undefined,
  pathPrefix: string,
): MissingSelection | null {
  const fields: Record<string, FieldSpec> = {};
  const keys = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string') {
      continue;
    }
    const sub = findMissingSelection(cache, selection, id, variables, excludedKeys, pathPrefix);
    if (sub === null) {
      continue;
    }
    for (const [name, spec] of Object.entries(sub.selection.fields ?? {})) {
      if (fields[name] === undefined) {
        fields[name] = spec;
      }
    }
    for (const key of sub.keys) {
      keys.add(key);
    }
  }
  if (keys.size === 0) {
    return null;
  }
  return { selection: { fields }, keys: [...keys].toSorted() };
}

/** Finds missing fields on an inlined embedded object. */
function findMissingInline(
  selection: SubscriptionSelection,
  value: Readonly<Record<string, unknown>>,
  variables: Variables,
  excludedKeys: ReadonlySet<string> | undefined,
  pathPrefix: string,
): MissingSelection | null {
  const fields = selection.fields;
  if (fields === undefined) {
    return null;
  }
  const missingFields: Record<string, FieldSpec> = {};
  const keys: string[] = [];
  for (const [name, spec] of Object.entries(fields)) {
    if (name === '__typename' || !isIncluded(spec, variables)) {
      continue;
    }
    const fullPath = joinMissingPath(pathPrefix, name);
    if (excludedKeys?.has(fullPath) === true) {
      continue;
    }
    if (!Object.hasOwn(value, name)) {
      missingFields[name] = spec;
      keys.push(fullPath);
    } else if (spec.selection !== undefined && isRecord(value[name])) {
      const sub = findMissingInline(spec.selection, value[name], variables, excludedKeys, fullPath);
      if (sub !== null) {
        missingFields[name] = { ...spec, selection: sub.selection };
        keys.push(...sub.keys);
      }
    }
  }
  if (keys.length === 0) {
    return null;
  }
  if (fields['__typename'] !== undefined) {
    missingFields['__typename'] = fields['__typename'];
  }
  return { selection: { fields: missingFields }, keys: keys.toSorted() };
}

/** Strips compiler-only pagination markers from a `keyRaw` before printing a GraphQL field. */
function cleanKeyRaw(keyRaw: string): string {
  return keyRaw.endsWith('::paginated') ? keyRaw.slice(0, -'::paginated'.length) : keyRaw;
}

/** Prints `abstractFields` inline fragment branches as GraphQL syntax. */
function printAbstractBranchesGql(
  abstractFields: Readonly<Record<string, SubscriptionSelection>>,
  variables: Variables,
): string {
  const parts: string[] = [];
  for (const [branchType, branch] of Object.entries(abstractFields)) {
    if (branchType === '%other') {
      continue;
    }
    const inner = printSelectionGql(branch, variables);
    if (inner.length > 0) {
      parts.push(`... on ${branchType} { ${inner} }`);
    }
  }
  return parts.join(' ');
}

/** Prints a `SubscriptionSelection` as GraphQL field syntax for a batched missing-field query. */
function printSelectionGql(selection: SubscriptionSelection, variables: Variables): string {
  const parts: string[] = [];
  const entries = Object.entries(selection.fields ?? {}).toSorted(([a], [b]) => {
    if (a === '__typename') return -1;
    if (b === '__typename') return 1;
    return a.localeCompare(b);
  });
  for (const [name, spec] of entries) {
    if (!isIncluded(spec, variables)) {
      continue;
    }
    const cleaned = cleanKeyRaw(spec.keyRaw);
    const fieldName = fieldNameOf(cleaned);
    const header = name === fieldName ? cleaned : `${name}: ${cleaned}`;
    if (spec.selection !== undefined || spec.abstractFields !== undefined) {
      const innerParts: string[] = [];
      if (spec.selection !== undefined) {
        const inner = printSelectionGql(spec.selection, variables);
        if (inner.length > 0) {
          innerParts.push(inner);
        }
      }
      if (spec.abstractFields !== undefined) {
        const branches = printAbstractBranchesGql(spec.abstractFields, variables);
        if (branches.length > 0) {
          innerParts.push(branches);
        }
      }
      if (innerParts.length > 0) {
        parts.push(`${header} { ${innerParts.join(' ')} }`);
      }
    } else {
      parts.push(header);
    }
  }
  if (selection.abstractFields !== undefined) {
    const branches = printAbstractBranchesGql(selection.abstractFields, variables);
    if (branches.length > 0) {
      parts.push(branches);
    }
  }
  return parts.join(' ');
}

/** Extracts every `$variable` identifier referenced outside string literals in printed GraphQL. */
function referencedVariableNames(printed: string): ReadonlySet<string> {
  const names = new Set<string>();
  let inString = false;
  for (let index = 0; index < printed.length; index += 1) {
    const char = printed[index];
    if (inString) {
      if (char === '\\') {
        index += 1;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '$') {
      let end = index + 1;
      while (end < printed.length && /[A-Za-z0-9_]/u.test(printed[end] ?? '')) {
        end += 1;
      }
      if (end > index + 1) {
        names.add(printed.slice(index + 1, end));
      }
      index = end - 1;
    }
  }
  return names;
}

/** Extracts the owner record's lookup key value from cache storage or its `Type:key` record id. */
export function extractKeyValue(
  cache: Cache,
  parent: RecordId,
  target: RefetchTargetSpec,
): unknown {
  const resolved = cache.storage.resolve(parent, target.keyField);
  if (resolved.found && resolved.value !== undefined && resolved.value !== null) {
    return resolved.value;
  }
  const prefix = `${target.targetType}:`;
  if (parent.startsWith(prefix)) {
    const raw = parent.slice(prefix.length);
    if (target.argType.replace(/!$/, '') === 'Int') {
      const parsed = Number(raw);
      if (Number.isInteger(parsed)) {
        return parsed;
      }
    }
    return raw;
  }
  return undefined;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Computes lowercase SHA-256 hex of UTF-8 `text` synchronously for D2-compliant dynamic hashes. */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      w[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const w15 = w[index - 15]!;
      const w2 = w[index - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[index] = (w[index - 16]! + s0 + w[index - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let index = 0; index < 64; index += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[index]! + w[index]!) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

/** Builds variable values for a compiled companion query from its input declaration and defaults. */
function companionVariablesFor(entry: PendingEntry): Record<string, unknown> {
  const variables: Record<string, unknown> = {
    [entry.target.argName]: entry.keyValue,
  };
  const input = entry.companion.input;
  if (input === undefined) {
    return variables;
  }
  for (const name of Object.keys(input.fields)) {
    if (name === entry.target.argName) {
      continue;
    }
    const provided = entry.variables[name];
    if (provided !== undefined) {
      variables[name] = provided;
    } else if (Object.hasOwn(input.defaults, name)) {
      variables[name] = input.defaults[name];
    }
  }
  return variables;
}

/** Builds variable declarations and values for only the variables referenced by `printed`. */
function extraVariableDefinitions(
  companion: Artifact<'query'>,
  target: RefetchTargetSpec,
  variables: Variables,
  usedNames: ReadonlySet<string>,
): { readonly decls: readonly string[]; readonly values: Record<string, unknown> } {
  const decls: string[] = [];
  const values: Record<string, unknown> = {};
  const input = companion.input;
  if (input === undefined || usedNames.size === 0) {
    return { decls, values };
  }
  for (const [name, fieldType] of Object.entries(input.fields).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (name === target.argName || !usedNames.has(name)) {
      continue;
    }
    decls.push(`$${name}: ${fieldType}`);
    const provided = variables[name];
    if (provided !== undefined) {
      values[name] = provided;
    } else if (Object.hasOwn(input.defaults, name)) {
      values[name] = input.defaults[name];
    }
  }
  return { decls, values };
}

/** Derives the normalized cache record id for one item returned from a bulk `batchField` list. */
function batchNodeRecordId(
  config: CacheConfig,
  target: RefetchTargetSpec,
  node: Readonly<Record<string, unknown>>,
  keyResponseName: string,
): RecordId | null {
  const typename =
    typeof node['__typename'] === 'string' && node['__typename'].length > 0
      ? node['__typename']
      : target.targetType;
  const keyValue = node[keyResponseName] ?? node[target.keyField];
  const candidate =
    keyValue !== undefined && keyValue !== null && keyResponseName !== target.keyField
      ? { ...node, [target.keyField]: keyValue }
      : node;
  if (
    keyFieldsForType(config, typename).every(
      (field) => candidate[field] !== undefined && candidate[field] !== null,
    )
  ) {
    return recordIdFor(config, typename, candidate);
  }
  if (
    typeof keyValue === 'string' ||
    typeof keyValue === 'number' ||
    typeof keyValue === 'boolean'
  ) {
    return `${typename}:${String(keyValue)}`;
  }
  return null;
}

/** Partitions batched GraphQL errors by record index without duplicating top-level errors. */
function attributeGroupErrors(
  errors: readonly GraphQLResponseError[],
  count: number,
  useBatchNodes: boolean,
  batchField: string | undefined,
  batchIndexMap?: ReadonlyMap<number, readonly number[]>,
): readonly (readonly GraphQLResponseError[])[] {
  const buckets: GraphQLResponseError[][] = Array.from({ length: count }, () => []);
  for (const error of errors) {
    const path = error.path;
    let targetIndices: readonly number[] = [0];
    if (Array.isArray(path) && path.length > 0) {
      if (useBatchNodes && path[0] === batchField && typeof path[1] === 'number') {
        const mapped = batchIndexMap?.get(path[1]);
        if (mapped !== undefined && mapped.length > 0) {
          targetIndices = mapped;
        } else if (path[1] >= 0 && path[1] < count) {
          targetIndices = [path[1]];
        }
      } else if (!useBatchNodes && count > 1 && typeof path[0] === 'string') {
        const match = /^_n(\d+)$/u.exec(path[0]);
        if (match?.[1] !== undefined) {
          const parsed = Number(match[1]);
          if (parsed >= 0 && parsed < count) {
            targetIndices = [parsed];
          }
        }
      }
    }
    for (const targetIndex of targetIndices) {
      buckets[targetIndex]?.push(error);
    }
  }
  return buckets;
}

/**
 * Tick-coalesced batcher for missing-field recovery (`useFragment(..., { fetchMissing: true })`
 * and client-mode `@defer`). Owned one-per-`Client`.
 */
export class MissingFieldBatcher {
  readonly #client: Client;
  readonly #isDisposed: () => boolean;
  #state: BatcherState = 'idle';
  #resetGeneration = 0;
  #seq = 0;
  #pending: PendingEntry[] = [];
  readonly #inFlight = new Map<string, Promise<readonly GraphQLResponseError[]>>();
  readonly #lastWrittenSeq = new Map<string, number>();
  readonly #attempted = new Map<string, Set<string>>();
  readonly #warned = new Set<string>();
  readonly #controllers = new Set<AbortController>();

  constructor(client: Client, isDisposed: () => boolean = () => false) {
    this.#client = client;
    this.#isDisposed = isDisposed;
  }

  /**
   * Resets recovery state on `cache.clearData()` (account switch): aborts all in-flight recovery
   * batches, drains queued work cleanly without writing, and clears loop-prevention memory.
   */
  reset(): void {
    this.#resetGeneration += 1;
    for (const controller of this.#controllers) {
      controller.abort();
    }
    this.#controllers.clear();
    const queued = this.#pending.splice(0);
    const queuedMetaMap = DEV ? batcherInFlightMeta.get(this) : undefined;
    if (DEV) {
      batcherInFlightMeta.delete(this);
    }
    this.#inFlight.clear();
    this.#lastWrittenSeq.clear();
    this.#attempted.clear();
    this.#warned.clear();
    if (this.#state !== 'disposed') {
      this.#state = 'idle';
    }
    for (const entry of queued) {
      entry.resolve([]);
    }
    if (DEV && queued.length > 0) {
      const now = Date.now();
      for (const entry of queued) {
        const queuedMeta = queuedMetaMap?.get(entry.dedupeKey);
        const primaryCause = queuedMeta?.causes[0] ??
          entry.cause ?? { reason: 'missing-fields', detail: entry.artifact.name };
        const causes = queuedMeta?.causes ?? [primaryCause];
        const correlationId = allocateCorrelationId(this.#client);
        emitMissingTrace(this.#client, {
          correlationId,
          operationName: `${entry.artifact.name}_Missing_Query`,
          hash: entry.companion.hash,
          cause: primaryCause,
          causes: [...causes],
          outcome: 'aborted',
          ...(primaryCause.after === undefined ? {} : { after: primaryCause.after }),
          startedAt: now,
          endedAt: now,
        });
        if (queuedMeta !== undefined) {
          for (const joiner of queuedMeta.pendingJoiners) {
            emitMissingTrace(this.#client, {
              correlationId: allocateCorrelationId(this.#client),
              operationName: joiner.operationName,
              hash: joiner.hash,
              cause: joiner.cause,
              causes: [joiner.cause],
              outcome: 'aborted',
              after: correlationId,
              startedAt: joiner.startedAt,
              endedAt: now,
            });
          }
          queuedMeta.pendingJoiners.length = 0;
        }
      }
    }
  }

  /** Permanently disposes this batcher, aborting every in-flight fetch and settling waiters. */
  dispose(): void {
    if (this.#state === 'disposed') {
      return;
    }
    this.reset();
    this.#state = 'disposed';
  }

  /**
   * Clears loop-prevention state for one `(artifact, reference)` so an explicit retry can re-fetch
   * fields that previously failed or were omitted by the server.
   */
  clearAttempted(artifact: Artifact, reference: FragmentReference): void {
    const targetKey = `${reference.parent}::${artifact.hash}::${stableStringify(reference.variables)}`;
    this.#attempted.delete(targetKey);
    this.#warned.delete(targetKey);
  }

  /**
   * Enqueues missing-field recovery for `(artifact, reference)`. Coalesces all requests made in
   * the same microtask tick, deduplicates identical entries, prevents infinite refetch loops, and
   * resolves with any GraphQL errors attributed to this entry.
   */
  enqueue(
    artifact: Artifact,
    reference: FragmentReference,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ): Promise<readonly GraphQLResponseError[]> {
    if (
      this.#state === 'disposed' ||
      isPending(reference) ||
      !this.#client.config.enabled ||
      options?.signal?.aborted === true
    ) {
      return Promise.resolve([]);
    }
    const syncCompanion: Artifact<'query'> | undefined =
      artifact.kind === 'query'
        ? { ...artifact, kind: 'query' }
        : (artifact.refetchArtifact ?? undefined);
    if (syncCompanion === undefined) {
      if (artifact.loadRefetchArtifact === undefined) {
        return Promise.resolve([]);
      }
      const resetGeneration = this.#resetGeneration;
      return resolveRefetchArtifact(artifact).then((loaded) => {
        if (
          loaded === undefined ||
          this.#resetGeneration !== resetGeneration ||
          this.#state === 'disposed' ||
          options?.signal?.aborted === true
        ) {
          return [];
        }
        return this.#enqueueWithCompanion(artifact, loaded, reference, options);
      });
    }
    return this.#enqueueWithCompanion(artifact, syncCompanion, reference, options);
  }

  #enqueueWithCompanion(
    artifact: Artifact,
    companion: Artifact<'query'>,
    reference: FragmentReference,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ): Promise<readonly GraphQLResponseError[]> {
    const target = artifact.refetchTarget ?? companion.refetchTarget;
    if (target === undefined) {
      return Promise.resolve([]);
    }

    const selection = fragmentSelectionOf(artifact);
    const targetKey = `${reference.parent}::${artifact.hash}::${stableStringify(reference.variables)}`;
    if (options?.force === true) {
      this.clearAttempted(artifact, reference);
    }
    const attempted = this.#attempted.get(targetKey);
    const missing = findMissingSelection(
      this.#client.cache,
      selection,
      reference.parent,
      reference.variables,
      attempted,
      '',
      options?.force === true,
      target,
    );
    if (missing === null) {
      return Promise.resolve([]);
    }

    const keyValue = extractKeyValue(this.#client.cache, reference.parent, target);
    if (keyValue === undefined) {
      return Promise.resolve([]);
    }

    const dedupeKey =
      options?.force === true
        ? `${targetKey}::force::${missing.keys.join(',')}`
        : `${targetKey}::${missing.keys.join(',')}`;
    if (options?.force !== true) {
      const existing = this.#inFlight.get(dedupeKey);
      if (existing !== undefined) {
        if (DEV) {
          const joinCause: RequestCause = options?.cause ?? {
            reason: 'missing-fields',
            detail: artifact.name,
          };
          const batchMeta = batcherInFlightMeta.get(this)?.get(dedupeKey);
          const now = Date.now();
          if (batchMeta !== undefined) {
            batchMeta.causes.push(joinCause);
            if (batchMeta.correlationId === null) {
              batchMeta.pendingJoiners.push({
                operationName: companion.name,
                hash: companion.hash,
                cause: joinCause,
                startedAt: now,
              });
            } else {
              emitMissingTrace(this.#client, {
                correlationId: allocateCorrelationId(this.#client),
                operationName: companion.name,
                hash: companion.hash,
                cause: joinCause,
                causes: [joinCause],
                outcome: 'deduped',
                after: batchMeta.correlationId,
                startedAt: now,
                endedAt: now,
              });
            }
          }
        }
        return existing;
      }
    }

    const printed = printSelectionGql(missing.selection, reference.variables);
    if (printed.length === 0) {
      return Promise.resolve([]);
    }

    const usedVars = referencedVariableNames(printed);
    const extra = extraVariableDefinitions(companion, target, reference.variables, usedVars);
    const epoch = this.#client.cache.dataEpoch;
    const generation = this.#resetGeneration;
    const force = options?.force === true;
    const startedSeq = ++this.#seq;
    const entryCause: RequestCause | undefined = DEV
      ? (options?.cause ?? { reason: 'missing-fields', detail: artifact.name })
      : undefined;

    let entry!: PendingEntry;
    const promise = new Promise<readonly GraphQLResponseError[]>((resolve, reject) => {
      entry = {
        artifact,
        companion,
        target,
        parent: reference.parent,
        keyValue,
        variables: reference.variables,
        missing,
        printed,
        extraDecls: extra.decls,
        extraValues: extra.values,
        targetKey,
        dedupeKey,
        epoch,
        generation,
        force,
        startedSeq,
        ...(entryCause === undefined ? {} : { cause: entryCause }),
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
        resolve,
        reject,
      };
      this.#pending.push(entry);
      this.#schedule();
    });

    entry.promise = promise;
    if (!force) {
      this.#inFlight.set(dedupeKey, promise);
      if (DEV && entryCause !== undefined) {
        batchMetaMapOf(this).set(dedupeKey, {
          correlationId: null,
          causes: [entryCause],
          pendingJoiners: [],
        });
      }
    }
    return promise;
  }

  #clearInFlight(entry: PendingEntry): void {
    if (
      entry.generation === this.#resetGeneration &&
      this.#inFlight.get(entry.dedupeKey) === entry.promise
    ) {
      this.#inFlight.delete(entry.dedupeKey);
      if (DEV) {
        batcherInFlightMeta.get(this)?.delete(entry.dedupeKey);
      }
    }
  }

  #schedule(): void {
    if (this.#state !== 'idle') {
      return;
    }
    this.#state = 'scheduled';
    queueMicrotask(() => {
      this.#flush();
    });
  }

  #flush(): void {
    if (this.#state === 'disposed') {
      return;
    }
    this.#state = 'idle';
    if (this.#pending.length === 0) {
      return;
    }
    const batch = this.#pending.splice(0);

    const groups = new Map<string, PendingEntry[]>();
    for (const entry of batch) {
      const groupKey = [
        entry.epoch,
        entry.generation,
        entry.target.field,
        entry.target.argName,
        entry.target.argType,
        entry.target.targetType,
        entry.extraDecls.join(','),
        stableStringify(entry.extraValues),
      ].join('::');
      const list = groups.get(groupKey);
      if (list === undefined) {
        groups.set(groupKey, [entry]);
      } else {
        list.push(entry);
      }
    }

    for (const group of groups.values()) {
      void this.#executeGroup(group);
    }
  }

  #isWriteSuperseded(entry: PendingEntry): boolean {
    return entry.startedSeq < (this.#lastWrittenSeq.get(entry.targetKey) ?? 0);
  }

  #isStaleBatch(epoch: number, generation: number, signal: AbortSignal): boolean {
    return (
      this.#state === 'disposed' ||
      this.#isDisposed() ||
      signal.aborted ||
      generation !== this.#resetGeneration ||
      this.#client.cache.dataEpoch !== epoch
    );
  }

  async #executeGroup(rawGroup: readonly PendingEntry[]): Promise<void> {
    const group: PendingEntry[] = [];
    for (const entry of rawGroup) {
      if (entry.signal?.aborted === true) {
        this.#clearInFlight(entry);
        entry.resolve([]);
      } else {
        group.push(entry);
      }
    }
    const first = group[0];
    if (first === undefined) {
      return;
    }
    const target = first.target;
    const scalars = mergeScalars(first.artifact.scalars, this.#client.config.scalars);
    const persisted = this.#client.config.persistedQueries;
    if (persisted !== undefined) {
      await Promise.all(
        group.map((entry) => this.#executePersistedEntry(entry, scalars, persisted)),
      );
      return;
    }

    const sameSelection = group.every((entry) => entry.printed === first.printed);
    const useBatchNodes =
      target.batchField !== undefined &&
      target.batchArg !== undefined &&
      target.batchArgType !== undefined &&
      sameSelection &&
      group.length > 1;

    const operationName = `${first.artifact.name}_Missing_Query`;
    let query: string;
    const variables: Record<string, unknown> = { ...first.extraValues };

    if (useBatchNodes) {
      const decls = [`$ids: ${target.batchArgType}`, ...first.extraDecls];
      const inner = target.inlineFragment
        ? `__typename ... on ${target.targetType} { ${first.printed} }`
        : first.printed;
      query = `query ${operationName}(${decls.join(', ')}) {\n  ${target.batchField}(${target.batchArg}: $ids) {\n    ${inner}\n  }\n}\n`;
      variables['ids'] = group.map((entry) => entry.keyValue);
    } else {
      const decls: string[] = [];
      const fields: string[] = [];
      for (let index = 0; index < group.length; index += 1) {
        const entry = group[index];
        if (entry === undefined) {
          continue;
        }
        const varName = group.length === 1 ? target.argName : `${target.argName}_${index}`;
        const alias = group.length === 1 ? target.field : `_n${index}: ${target.field}`;
        decls.push(`$${varName}: ${target.argType}`);
        variables[varName] = entry.keyValue;
        const inner = target.inlineFragment
          ? `__typename ... on ${target.targetType} { ${entry.printed} }`
          : entry.printed;
        fields.push(`  ${alias}(${target.argName}: $${varName}) {\n    ${inner}\n  }`);
      }
      decls.push(...first.extraDecls);
      query = `query ${operationName}(${decls.join(', ')}) {\n${fields.join('\n')}\n}\n`;
    }

    const controller = new AbortController();
    this.#controllers.add(controller);
    const abortCleanups: (() => void)[] = [];
    const abortIfAllCancelled = (): void => {
      if (group.every((entry) => entry.signal?.aborted === true)) {
        controller.abort();
      }
    };
    for (const entry of group) {
      const entrySignal = entry.signal;
      if (entrySignal !== undefined) {
        entrySignal.addEventListener('abort', abortIfAllCancelled, { once: true });
        abortCleanups.push(() => entrySignal.removeEventListener('abort', abortIfAllCancelled));
      }
    }
    const queryHash = sha256Hex(query);
    const syntheticArtifact: Artifact<'query'> = {
      ...first.companion,
      name: operationName,
      hash: queryHash,
      raw: query,
    };
    const batchCorrelationId = DEV ? allocateCorrelationId(this.#client) : 0;
    const batchStartedAt = DEV ? Date.now() : 0;
    const batchCauses: RequestCause[] = [];
    if (DEV) {
      const metaMap = batchMetaMapOf(this);
      const pendingJoiners: PendingJoinTrace[] = [];
      for (const entry of group) {
        const queuedMeta = metaMap.get(entry.dedupeKey);
        if (queuedMeta !== undefined) {
          batchCauses.push(...queuedMeta.causes);
          pendingJoiners.push(...queuedMeta.pendingJoiners);
          queuedMeta.pendingJoiners.length = 0;
        } else {
          batchCauses.push(
            entry.cause ?? { reason: 'missing-fields', detail: entry.artifact.name },
          );
        }
      }
      const meta: InFlightBatchMeta = {
        correlationId: batchCorrelationId,
        causes: batchCauses,
        pendingJoiners: [],
      };
      for (const entry of group) {
        metaMap.set(entry.dedupeKey, meta);
      }
      const now = Date.now();
      for (const joiner of pendingJoiners) {
        emitMissingTrace(this.#client, {
          correlationId: allocateCorrelationId(this.#client),
          operationName: joiner.operationName,
          hash: joiner.hash,
          cause: joiner.cause,
          causes: [joiner.cause],
          outcome: 'deduped',
          after: batchCorrelationId,
          startedAt: joiner.startedAt,
          endedAt: now,
        });
      }
    }
    const primaryCause: RequestCause | undefined = DEV
      ? (batchCauses[0] ?? { reason: 'missing-fields' })
      : undefined;
    const batchAfter = primaryCause?.after;
    const emitBatch = (outcome: RequestOutcomeKind, errors: readonly string[] = []): void => {
      if (!DEV || primaryCause === undefined) {
        return;
      }
      emitMissingTrace(this.#client, {
        correlationId: batchCorrelationId,
        operationName,
        hash: first.companion.hash,
        cause: primaryCause,
        causes: [...batchCauses],
        outcome,
        ...(batchAfter === undefined ? {} : { after: batchAfter }),
        startedAt: batchStartedAt,
        endedAt: Date.now(),
        errors,
      });
    };

    try {
      if (this.#isStaleBatch(first.epoch, first.generation, controller.signal)) {
        if (DEV) {
          emitBatch('aborted');
        }
        for (const entry of group) {
          this.#clearInFlight(entry);
          entry.resolve([]);
        }
        return;
      }
      const response = await this.#client.config.fetch(
        {
          query,
          operationName,
          hash: queryHash,
          variables,
          artifact: syntheticArtifact,
        },
        controller.signal,
      );
      if (this.#isStaleBatch(first.epoch, first.generation, controller.signal)) {
        if (DEV) {
          emitBatch('aborted');
        }
        for (const entry of group) {
          this.#clearInFlight(entry);
          entry.resolve([]);
        }
        return;
      }
      const responseErrors: readonly GraphQLResponseError[] = response.errors ?? [];
      const data = asRecord(response.data);
      let wroteAny = false;
      const batchIndexMap = new Map<number, readonly number[]>();
      if (data !== null) {
        if (useBatchNodes && target.batchField !== undefined) {
          const list = data[target.batchField];
          if (Array.isArray(list)) {
            const indicesByParent = new Map<RecordId, number[]>();
            for (let index = 0; index < group.length; index += 1) {
              const entry = group[index];
              if (entry === undefined) {
                continue;
              }
              const bucket = indicesByParent.get(entry.parent);
              if (bucket === undefined) {
                indicesByParent.set(entry.parent, [index]);
              } else {
                bucket.push(index);
              }
            }
            const keyResponseName =
              responseKeyFor(first.missing.selection, target.keyField) ?? target.keyField;
            for (let listIndex = 0; listIndex < list.length; listIndex += 1) {
              const node = asRecord(list[listIndex]);
              if (node === null) {
                continue;
              }
              const recordId = batchNodeRecordId(
                this.#client.cache.config,
                target,
                node,
                keyResponseName,
              );
              const matched = recordId === null ? undefined : indicesByParent.get(recordId);
              if (matched === undefined) {
                continue;
              }
              batchIndexMap.set(listIndex, matched);
              for (const groupIndex of matched) {
                const entry = group[groupIndex];
                if (
                  entry !== undefined &&
                  entry.signal?.aborted !== true &&
                  !this.#isWriteSuperseded(entry)
                ) {
                  this.#writeRecovered(entry, node, scalars);
                  wroteAny = true;
                }
              }
            }
          }
        } else {
          for (let index = 0; index < group.length; index += 1) {
            const entry = group[index];
            const key = group.length === 1 ? target.field : `_n${index}`;
            const node = asRecord(data[key]);
            if (
              entry !== undefined &&
              node !== null &&
              entry.signal?.aborted !== true &&
              !this.#isWriteSuperseded(entry)
            ) {
              this.#writeRecovered(entry, node, scalars);
              wroteAny = true;
            }
          }
        }
      }
      if (wroteAny) {
        this.#client.cache.flush();
      }
      const perEntryErrors = attributeGroupErrors(
        responseErrors,
        group.length,
        useBatchNodes,
        target.batchField,
        batchIndexMap,
      );
      if (DEV) {
        const errorMessages = responseErrors.map((err) => err.message);
        emitBatch(errorMessages.length > 0 ? 'failed' : 'network', errorMessages);
      }
      for (let index = 0; index < group.length; index += 1) {
        const entry = group[index];
        if (entry === undefined) {
          continue;
        }
        this.#clearInFlight(entry);
        if (entry.signal?.aborted === true) {
          entry.resolve([]);
          continue;
        }
        if (!this.#isWriteSuperseded(entry)) {
          this.#recordStillMissing(entry);
        }
        entry.resolve(perEntryErrors[index] ?? []);
      }
    } catch (error) {
      if (this.#isStaleBatch(first.epoch, first.generation, controller.signal)) {
        if (DEV) {
          emitBatch('aborted');
        }
        for (const entry of group) {
          this.#clearInFlight(entry);
          entry.resolve([]);
        }
        return;
      }
      if (DEV) {
        emitBatch('failed', [safeErrorMessage(error)]);
      }
      for (const entry of group) {
        this.#clearInFlight(entry);
        if (entry.signal?.aborted === true) {
          entry.resolve([]);
        } else {
          entry.reject(error);
        }
      }
    } finally {
      for (const cleanup of abortCleanups) {
        cleanup();
      }
      this.#controllers.delete(controller);
    }
  }

  async #executePersistedEntry(
    entry: PendingEntry,
    scalars: ScalarCodecs | undefined,
    persisted: ResolvedPersistedQueryConfig,
  ): Promise<void> {
    const controller = new AbortController();
    this.#controllers.add(controller);
    const onAbort = (): void => {
      controller.abort();
    };
    if (entry.signal !== undefined) {
      entry.signal.addEventListener('abort', onAbort, { once: true });
    }
    const request: TransportRequest = {
      query: entry.companion.raw,
      operationName: entry.companion.name,
      hash: entry.companion.hash,
      variables: companionVariablesFor(entry),
      artifact: entry.companion,
      persistedQuery: {
        mode: persisted.mode,
        hash: entry.companion.hash,
        sendDocument: false,
        retryOnNotFound: persisted.retryOnNotFound,
      },
    };
    try {
      if (this.#isStaleBatch(entry.epoch, entry.generation, controller.signal)) {
        this.#clearInFlight(entry);
        entry.resolve([]);
        return;
      }
      let response = await this.#client.config.fetch(request, controller.signal);
      const spec = request.persistedQuery;
      if (
        spec !== undefined &&
        !spec.sendDocument &&
        spec.retryOnNotFound &&
        isPersistedQueryMiss(response)
      ) {
        response = await this.#client.config.fetch(
          { ...request, persistedQuery: { ...spec, sendDocument: true } },
          controller.signal,
        );
      }
      if (this.#isStaleBatch(entry.epoch, entry.generation, controller.signal)) {
        this.#clearInFlight(entry);
        entry.resolve([]);
        return;
      }
      const data = asRecord(response.data);
      const node = data === null ? null : asRecord(data[entry.target.field]);
      if (node !== null && entry.signal?.aborted !== true && !this.#isWriteSuperseded(entry)) {
        this.#writeRecovered(entry, node, scalars);
        this.#client.cache.flush();
      }
      this.#clearInFlight(entry);
      if (entry.signal?.aborted === true) {
        entry.resolve([]);
        return;
      }
      if (!this.#isWriteSuperseded(entry)) {
        this.#recordStillMissing(entry);
      }
      entry.resolve(response.errors ?? []);
    } catch (error) {
      this.#clearInFlight(entry);
      if (
        this.#isStaleBatch(entry.epoch, entry.generation, controller.signal) ||
        entry.signal?.aborted === true
      ) {
        entry.resolve([]);
      } else {
        entry.reject(error);
      }
    } finally {
      if (entry.signal !== undefined) {
        entry.signal.removeEventListener('abort', onAbort);
      }
      this.#controllers.delete(controller);
    }
  }

  #writeRecovered(
    entry: PendingEntry,
    node: Readonly<Record<string, unknown>>,
    scalars: ScalarCodecs | undefined,
  ): void {
    if (entry.force) {
      this.#lastWrittenSeq.set(entry.targetKey, entry.startedSeq);
      const prefix = `${entry.targetKey}::`;
      for (const key of this.#inFlight.keys()) {
        if (key.startsWith(prefix)) {
          this.#inFlight.delete(key);
        }
      }
    }
    this.#client.cache.write({
      selection: entry.missing.selection,
      parent: entry.parent,
      data: node,
      variables: entry.variables,
      ...(scalars === undefined ? {} : { scalars }),
    });
  }

  #recordStillMissing(entry: PendingEntry): void {
    const remaining = findMissingSelection(
      this.#client.cache,
      fragmentSelectionOf(entry.artifact),
      entry.parent,
      entry.variables,
    );
    if (remaining === null) {
      this.#attempted.delete(entry.targetKey);
      this.#warned.delete(entry.targetKey);
      return;
    }
    const stillMissingFromBatch = remaining.keys.filter((key) => entry.missing.keys.includes(key));
    if (stillMissingFromBatch.length === 0) {
      return;
    }
    let set = this.#attempted.get(entry.targetKey);
    if (set === undefined) {
      set = new Set();
      this.#attempted.set(entry.targetKey, set);
    }
    for (const key of stillMissingFromBatch) {
      set.add(key);
    }
    if (DEV && !this.#warned.has(entry.targetKey)) {
      this.#warned.add(entry.targetKey);
      devWarn(
        `Fragment "${entry.artifact.name}" on "${entry.parent}" is still missing field(s) [${stillMissingFromBatch.join(', ')}] after recovery; reporting partial: true instead of refetching again.`,
        'ensure the server returns those fields on the refetch query, or call cache.clearData() to retry',
      );
    }
  }
}

/** Number of fields of `artifact` on `reference.parent` currently absent from `cache`. */
export function missingFieldCount(
  cache: Cache,
  artifact: Artifact,
  reference: FragmentReference,
): number {
  return (
    findMissingSelection(
      cache,
      fragmentSelectionOf(artifact),
      reference.parent,
      reference.variables,
    )?.keys.length ?? 0
  );
}

/**
 * `true` when at least one included non-key field of `artifact` on `reference.parent` holds a
 * non-null value in `cache`. Distinguishes partial-warning payloads that delivered real data from
 * GraphQL errors that nulled every deferred field.
 */
export function hasNonNullFragmentField(
  cache: Cache,
  artifact: Artifact,
  reference: FragmentReference,
): boolean {
  const selection = fragmentSelectionOf(artifact);
  const fields = selection.fields;
  if (fields === undefined) {
    return false;
  }
  const typeName = reference.parent.split(':')[0] ?? '';
  const keyFields = new Set(keyFieldsForType(cache.config, typeName));
  for (const [name, spec] of Object.entries(fields)) {
    if (name === '__typename' || keyFields.has(name) || !isIncluded(spec, reference.variables)) {
      continue;
    }
    const resolved = cache.storage.resolve(
      reference.parent,
      evaluateKey(spec.keyRaw, reference.variables),
    );
    if (resolved.found && resolved.value !== null && resolved.value !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves every cached `(recordId, fragmentVariables)` targeted by a deferred fragment `spec` on
 * `artifact`, walking `spec.path` from `baseParent` through links and arrays.
 */
export function resolveDeferredTargetRefs(
  cache: Cache,
  artifact: Artifact,
  spec: DeferredSpec,
  baseParent: RecordId,
  baseVariables: Variables,
): readonly FragmentReference[] {
  let selection: SubscriptionSelection | undefined = artifact.selection;
  let records: RecordId[] = [baseParent];
  for (const step of spec.path) {
    const field: FieldSpec | undefined = selection?.fields?.[step];
    if (field === undefined) {
      return [];
    }
    const key = evaluateKey(field.keyRaw, baseVariables);
    const nextRecords: RecordId[] = [];
    for (const recordId of records) {
      const resolved = cache.storage.resolve(recordId, key);
      if (!resolved.found || !resolved.link) {
        continue;
      }
      if (typeof resolved.value === 'string') {
        nextRecords.push(resolved.value);
      } else if (Array.isArray(resolved.value)) {
        for (const entry of resolved.value) {
          if (typeof entry === 'string') {
            nextRecords.push(entry);
          }
        }
      }
    }
    records = nextRecords;
    selection = field.selection;
  }

  const fragmentName = spec.fragment;
  if (fragmentName === undefined || selection === undefined) {
    return [];
  }
  const spread = selection.fragments?.[fragmentName];
  if (spread !== undefined && !isIncluded(spread, baseVariables)) {
    return [];
  }
  const hasExplicitArgs =
    spread !== undefined &&
    (Object.keys(spread.arguments).length > 0 || spread.defaults !== undefined);
  const spreadVars =
    spread === undefined
      ? artifact.kind === 'fragment'
        ? baseVariables
        : {}
      : hasExplicitArgs
        ? evaluateArguments(spread.arguments, baseVariables, spread.defaults)
        : artifact.kind === 'fragment'
          ? baseVariables
          : {};

  const unique = new Set<RecordId>(records);
  return [...unique].map((parent) => {
    const ref: FragmentReference = { parent, variables: spreadVars };
    return spec.client === true ? markClientDeferredReference(ref) : ref;
  });
}

/** A resolved, key-refetchable deferred fragment target ready for targeted retry. */
export interface RetryableDeferredTarget {
  readonly spec: DeferredSpec;
  readonly companion: Artifact<'query'>;
  readonly refs: readonly FragmentReference[];
}

/**
 * Resolves a deferred label into its refetch companion and keyed target references, or `null` when
 * the target is unresolvable (inline `@defer`, `@stream`, unkeyed embedded object, or no companion).
 */
export function resolveRetryableDeferredTarget(
  cache: Cache,
  artifact: Artifact,
  baseParent: RecordId,
  baseVariables: Variables,
  label: string,
): RetryableDeferredTarget | null {
  const spec = artifact.deferred?.find(
    (candidate) =>
      (artifact.kind === 'fragment' || candidate.ownerFragment === undefined) &&
      (candidate.label === label || candidate.sourceLabel === label),
  );
  if (spec === undefined || spec.kind !== 'fragment' || spec.fragment === undefined) {
    return null;
  }
  const companion = artifact.clientDeferredArtifacts?.[spec.fragment];
  const target = companion?.refetchTarget;
  if (companion === undefined || target === undefined) {
    return null;
  }
  const refs = resolveDeferredTargetRefs(cache, artifact, spec, baseParent, baseVariables);
  if (refs.length === 0) {
    return null;
  }
  if (!refs.every((ref) => extractKeyValue(cache, ref.parent, target) !== undefined)) {
    return null;
  }
  return { spec, companion, refs };
}

/** Fetches one client-mode `@defer` target across all records at its path in a single batch. */
export async function fetchClientDeferredSpec(
  client: Client,
  batcher: MissingFieldBatcher,
  queryArtifact: Artifact,
  spec: DeferredSpec,
  variables: Variables,
  signal: AbortSignal,
  parentCorrelationId?: number,
): Promise<{ readonly errors: readonly GraphQLResponseError[] }> {
  const fragmentName = spec.fragment;
  if (fragmentName === undefined) {
    return { errors: [] };
  }
  const companion = queryArtifact.clientDeferredArtifacts?.[fragmentName];
  if (companion === undefined) {
    return { errors: [] };
  }
  const refs = resolveDeferredTargetRefs(client.cache, queryArtifact, spec, ROOT_RECORD, variables);
  if (refs.length === 0) {
    return { errors: [] };
  }
  const perRef = await Promise.all(
    refs.map((reference) =>
      batcher.enqueue(
        companion,
        reference,
        DEV
          ? {
              signal,
              cause: {
                reason: 'client-defer',
                detail: fragmentName,
                ...(parentCorrelationId === undefined ? {} : { after: parentCorrelationId }),
              },
            }
          : { signal },
      ),
    ),
  );
  const errors: GraphQLResponseError[] = [];
  for (const list of perRef) {
    errors.push(...list);
  }
  return { errors };
}

/** Marshals query variables while preserving stripped client-mode `@defer` variables. */
function marshalQueryVariables(
  artifact: Artifact,
  variables: Variables,
  scalars: Client['config']['scalars'],
): Variables {
  const keepStripped =
    artifact.deferred?.some((spec) => spec.client === true) === true &&
    artifact.stripVariables.length > 0;
  return marshalInputs(
    artifact,
    variables,
    scalars,
    keepStripped ? { keepStripped: true } : undefined,
  );
}

/** `true` when query-owned `@defer` `label` can be retried individually via its refetch companion. */
export function canRetryQueryDeferredForClient(
  client: Client,
  artifact: Artifact<'query'>,
  variables: Variables,
  label: string,
): boolean {
  const resolvedVariables = marshalQueryVariables(artifact, variables, client.config.scalars);
  return (
    resolveRetryableDeferredTarget(
      client.cache,
      artifact,
      ROOT_RECORD,
      resolvedVariables,
      label,
    ) !== null
  );
}

/** Fetches active client-mode `@defer` spreads owned by a fragment artifact on `reference.parent`. */
export async function fetchFragmentDeferredForClient(
  client: Client,
  artifact: Artifact<'fragment'>,
  reference: FragmentReference,
): Promise<void> {
  const tracker = getDeferredTrackerSync(client) ?? (await ensureClientDeferredTracker(client));
  const batcher = getMissingBatcherSync(client) ?? (await ensureClientMissingBatcher(client));
  if (isClientDisposed(client)) {
    return;
  }
  const basePath = reference.deferredOccurrence?.path;
  const parentRequestId = reference.deferredOccurrence?.requestId;
  const entryPathOf = (specPath: readonly (string | number)[]): readonly (string | number)[] =>
    basePath === undefined || basePath.length === 0
      ? specPath
      : specPath.length === 0
        ? basePath
        : [...basePath, ...specPath];
  const snapshot = tracker.statusForFragment(client.cache, artifact, reference);
  const specs = (artifact.deferred ?? []).filter(
    (spec) =>
      spec.client === true &&
      spec.fragment !== undefined &&
      artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined &&
      snapshot.deferred[spec.label] === 'pending' &&
      !tracker.isPending(
        reference.parent,
        spec.sourceLabel ?? spec.label,
        artifact.name,
        basePath === undefined ? undefined : entryPathOf(spec.path),
        parentRequestId,
      ),
  );
  if (specs.length === 0) {
    return;
  }
  const requestId = tracker.allocateRequestId();
  const announcements = specs.map((spec) => ({
    path: entryPathOf(spec.path),
    recordId: reference.parent,
    wireLabel: spec.label,
    ownerFragment: artifact.name,
    ...(parentRequestId === undefined ? {} : { parentRequestId }),
    ...(spec.sourceLabel === undefined ? {} : { sourceLabel: spec.sourceLabel }),
  }));
  tracker.announce(requestId, announcements);
  await Promise.all(
    specs.map(async (spec) => {
      const companion =
        spec.fragment === undefined ? undefined : artifact.clientDeferredArtifacts?.[spec.fragment];
      if (companion === undefined) {
        return;
      }
      const entryPath = entryPathOf(spec.path);
      const targetRefs = resolveDeferredTargetRefs(
        client.cache,
        artifact,
        spec,
        reference.parent,
        reference.variables,
      );
      const refsToFetch =
        targetRefs.length > 0
          ? targetRefs
          : [{ parent: reference.parent, variables: reference.variables }];
      try {
        const missingBefore = refsToFetch.reduce(
          (total, ref) => total + missingFieldCount(client.cache, companion, ref),
          0,
        );
        const perRef = await Promise.all(
          refsToFetch.map((ref) =>
            batcher.enqueue(
              companion,
              ref,
              DEV
                ? { cause: { reason: 'client-defer', detail: spec.fragment ?? spec.label } }
                : undefined,
            ),
          ),
        );
        const errors = perRef.flat();
        const missingAfter = refsToFetch.reduce(
          (total, ref) => total + missingFieldCount(client.cache, companion, ref),
          0,
        );
        const failedDelivery = missingAfter > 0 && missingAfter >= missingBefore;
        if (errors.length > 0 || failedDelivery) {
          tracker.fail(requestId, entryPath, reference.parent, spec.label, errors);
        } else {
          tracker.deliver(requestId, entryPath, reference.parent, spec.label);
        }
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        tracker.fail(requestId, entryPath, reference.parent, spec.label, [err]);
      }
    }),
  );
  tracker.finish(requestId);
}

/** Retries a single failed `@defer` fragment occurrence via its keyed refetch companion. */
export async function retryFragmentDeferredForClient(
  client: Client,
  artifact: Artifact<'fragment'>,
  reference: FragmentReference,
  label: string,
  options?: { readonly signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  const isAborted = (): boolean => signal?.aborted === true;
  if (isAborted()) {
    return;
  }
  const resolved = resolveRetryableDeferredTarget(
    client.cache,
    artifact,
    reference.parent,
    reference.variables,
    label,
  );
  if (resolved === null) {
    return;
  }
  const tracker = getDeferredTrackerSync(client) ?? (await ensureClientDeferredTracker(client));
  const batcher = getMissingBatcherSync(client) ?? (await ensureClientMissingBatcher(client));
  if (isClientDisposed(client) || isAborted()) {
    return;
  }
  const basePath = reference.deferredOccurrence?.path;
  const parentRequestId = reference.deferredOccurrence?.requestId;
  const entryPath: readonly (string | number)[] =
    basePath === undefined || basePath.length === 0
      ? resolved.spec.path
      : resolved.spec.path.length === 0
        ? basePath
        : [...basePath, ...resolved.spec.path];

  for (const ref of resolved.refs) {
    batcher.clearAttempted(resolved.companion, ref);
  }

  const epoch = client.cache.dataEpoch;
  const requestId = tracker.allocateRequestId();
  tracker.announce(requestId, [
    {
      path: entryPath,
      recordId: reference.parent,
      wireLabel: resolved.spec.label,
      ownerFragment: artifact.name,
      ...(parentRequestId === undefined ? {} : { parentRequestId }),
      ...(resolved.spec.sourceLabel === undefined
        ? {}
        : { sourceLabel: resolved.spec.sourceLabel }),
    },
  ]);

  await runDeferredRetryFetch({
    cache: client.cache,
    batcher,
    companion: resolved.companion,
    refs: resolved.refs,
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
    isStale: () => isClientDisposed(client) || client.cache.dataEpoch !== epoch,
    onAbort: () => {
      tracker.cancel(requestId);
    },
    onComplete: ({ errors, failedDelivery }) => {
      if (errors.length > 0 || failedDelivery) {
        tracker.fail(requestId, entryPath, reference.parent, resolved.spec.label, errors);
      } else {
        tracker.deliver(requestId, entryPath, reference.parent, resolved.spec.label);
      }
      tracker.finish(requestId);
    },
    onError: (error) => {
      const err = error instanceof Error ? error : new Error(String(error));
      tracker.fail(requestId, entryPath, reference.parent, resolved.spec.label, [err]);
      tracker.finish(requestId);
    },
  });
}

/** Retries a single failed query-owned `@defer` label via its keyed refetch companion. */
export async function retryQueryDeferredForClient<TData>(
  client: Client,
  store: DocumentStore<TData>,
  artifact: Artifact<'query', TData>,
  variables: Variables,
  label: string,
  options?: { readonly signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  const isAborted = (): boolean => signal?.aborted === true;
  if (isAborted()) {
    return;
  }
  const resolvedVariables = marshalQueryVariables(artifact, variables, client.config.scalars);
  const resolved = resolveRetryableDeferredTarget(
    client.cache,
    artifact,
    ROOT_RECORD,
    resolvedVariables,
    label,
  );
  if (resolved === null) {
    return;
  }
  const batcher = getMissingBatcherSync(client) ?? (await ensureClientMissingBatcher(client));
  const tracker = getDeferredTrackerSync(client) ?? (await ensureClientDeferredTracker(client));
  if (isClientDisposed(client) || isAborted()) {
    return;
  }
  const queryKey = `${artifact.hash}::${stableStringify(resolvedVariables)}`;

  for (const ref of resolved.refs) {
    batcher.clearAttempted(resolved.companion, ref);
  }

  const epoch = client.cache.dataEpoch;
  const targetLabel = resolved.spec.label;
  const prev = store.state;
  const nextDeferred: Record<string, DeferredStatus> = {};
  for (const [key, value] of Object.entries(prev.deferred)) {
    if (key === targetLabel) {
      nextDeferred[key] = 'pending';
    } else if (!prev.hasNext && value === 'pending') {
      nextDeferred[key] = 'failed';
    } else {
      nextDeferred[key] = value;
    }
  }
  nextDeferred[targetLabel] = 'pending';
  store.set({
    ...prev,
    deferred: Object.freeze(nextDeferred),
    hasNext: true,
  });

  const targetRecordIds = new Set(resolved.refs.map((ref) => ref.parent));
  const retryTarget = (status: 'ready' | 'failed') => ({
    recordIds: targetRecordIds,
    path: resolved.spec.path,
    ...(resolved.spec.ownerFragment === undefined
      ? {}
      : { ownerFragment: resolved.spec.ownerFragment }),
    status,
  });

  const revertToFailed = (extraErrors?: readonly GraphQLResponseError[]): void => {
    if (isClientDisposed(client) || client.cache.dataEpoch !== epoch) {
      return;
    }
    const current = store.state;
    const reverted: Record<string, DeferredStatus> = {
      ...current.deferred,
      [targetLabel]: 'failed',
    };
    const remainingPending = Object.values(reverted).includes('pending');
    const nextErrors =
      extraErrors === undefined
        ? current.errors
        : tracker.replaceQueryLabelErrors(
            queryKey,
            targetLabel,
            current.errors,
            extraErrors,
            retryTarget('failed'),
          );
    store.set({
      ...current,
      errors: nextErrors,
      deferred: Object.freeze(reverted),
      hasNext: remainingPending,
    });
  };

  await runDeferredRetryFetch({
    cache: client.cache,
    batcher,
    companion: resolved.companion,
    refs: resolved.refs,
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
    isStale: () => isClientDisposed(client) || client.cache.dataEpoch !== epoch,
    onAbort: () => {
      revertToFailed();
    },
    onComplete: ({ errors, failedDelivery }) => {
      const nextStatus: 'ready' | 'failed' = failedDelivery ? 'failed' : 'ready';
      const current = store.state;
      const updatedDeferred: Record<string, DeferredStatus> = {
        ...current.deferred,
        [targetLabel]: nextStatus,
      };
      const remainingPending = Object.values(updatedDeferred).includes('pending');
      const deferredRequestId = tracker.queryRequestId(queryKey);
      const read = readDocument<TData>(client.cache, artifact, resolvedVariables, {
        previous: current.data,
        ...(deferredRequestId === undefined ? {} : { deferredRequestId }),
      });
      const partialOk = artifact.partial === true;
      const exposed = resolveExposedData({
        read,
        partialAllowed: partialOk,
        allowLoadingFrame: false,
        retained: current.data,
        optimistic: client.cache.storage.layers.length > 1,
        artifactName: artifact.name,
      });
      const nextErrors = tracker.replaceQueryLabelErrors(
        queryKey,
        targetLabel,
        current.errors,
        errors,
        retryTarget(nextStatus),
      );
      store.set({
        ...current,
        data: exposed.data,
        partial: reportPartial(read.partial, partialOk),
        stale: read.stale,
        source: 'network',
        errors: nextErrors,
        deferred: Object.freeze(updatedDeferred),
        hasNext: remainingPending,
      });
    },
    onError: (error) => {
      const failure =
        error instanceof FlammeRuntimeError
          ? error
          : new NetworkError('Deferred fragment retry request failed.', { cause: error });
      revertToFailed([failure]);
    },
  });
}

type DeferredRetryPhase = 'running' | 'aborted' | 'settled';

async function runDeferredRetryFetch(params: {
  readonly cache: Cache;
  readonly batcher: MissingFieldBatcher;
  readonly companion: Artifact<'query'>;
  readonly refs: readonly FragmentReference[];
  readonly signal?: AbortSignal;
  readonly isStale: () => boolean;
  readonly onAbort: () => void;
  readonly onComplete: (outcome: {
    readonly errors: readonly GraphQLResponseError[];
    readonly failedDelivery: boolean;
  }) => void;
  readonly onError: (error: unknown) => void;
}): Promise<void> {
  const { cache, batcher, companion, refs, signal, isStale, onAbort, onComplete, onError } = params;
  let phase: DeferredRetryPhase = 'running';
  let resolveAbort: (() => void) | null = null;

  const abortNow = (): void => {
    if (phase !== 'running') {
      return;
    }
    phase = 'aborted';
    onAbort();
    resolveAbort?.();
  };

  const abortRace =
    signal === undefined
      ? null
      : new Promise<null>((resolve) => {
          resolveAbort = () => resolve(null);
          signal.addEventListener('abort', abortNow, { once: true });
        });

  try {
    const missingBefore = refs.reduce(
      (total, ref) => total + missingFieldCount(cache, companion, ref),
      0,
    );
    const fetchPromise = Promise.all(
      refs.map((ref) =>
        batcher.enqueue(companion, ref, {
          ...(signal === undefined ? {} : { signal }),
          force: true,
        }),
      ),
    );
    const perRef =
      abortRace === null ? await fetchPromise : await Promise.race([fetchPromise, abortRace]);
    if (phase !== 'running' || perRef === null || signal?.aborted === true || isStale()) {
      abortNow();
      return;
    }
    const errors = perRef.flat();
    const missingAfter = refs.reduce(
      (total, ref) => total + missingFieldCount(cache, companion, ref),
      0,
    );
    const failedDelivery =
      (missingAfter > 0 && missingAfter >= missingBefore) ||
      (missingBefore === 0 && errors.length > 0);
    onComplete({ errors, failedDelivery });
    phase = 'settled';
  } catch (error) {
    if (phase !== 'running' || signal?.aborted === true || isStale()) {
      abortNow();
      return;
    }
    onError(error);
    phase = 'settled';
  } finally {
    signal?.removeEventListener('abort', abortNow);
  }
}
