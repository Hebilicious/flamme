/**
 * Incremental delivery (`spec/spec.md` §7.13): the patch type, the merge into the normalized cache,
 * and the per-label delivery state a result carries.
 *
 * The wire format is the 20220824 `@defer`/`@stream` specification, which is what the request's
 * `accept: multipart/mixed; deferSpec=20220824, application/json` selects
 * (`network/incremental.ts` parses both that shape and the 2024 `pending`/`incremental`/`completed`
 * shape). A patch is normalized before it reaches this module, so the merge only ever sees
 * `{ path, data | items, label?, errors? }`.
 *
 * Two rules decide everything below:
 *
 * 1. **A patch merges, it never replaces.** `Cache.write` only writes the keys a payload actually
 *    carries, so a partial payload cannot delete a field the cache already holds, and a deferred
 *    fragment's ` $fragments` reference survives its fields arriving.
 * 2. **A patch that cannot be placed is dropped, not guessed.** If the path no longer resolves
 *    (the record was evicted, or the query was reset under the stream), the write is skipped and the
 *    caller hears about it: the label is still completed, and the result reports `partial: true`
 *    with the fields absent, which is the same state a cache miss produces.
 */
import type {
  Artifact,
  DeferredSpec,
  DeferredState,
  DeferredStatus,
  FieldSpec,
  RecordId,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { Cache } from './cache.js';
import type { GraphQLResponseError } from './client.js';
import { asRecord, computeID, evaluateKey, recordIdFor } from './cache/keys.js';
import { concreteType, selectionForWrite } from './cache/write.js';
import { NetworkError } from './errors.js';
import { isPending } from './loading.js';
import { evaluateValue, isIncluded } from './directives.js';
import { ROOT_RECORD } from './reader.js';

/** The shared empty `deferred` state; identity matters because results are compared with `Object.is`. */
export const NO_DEFERRED: DeferredState = Object.freeze({});

/**
 * One normalized incremental payload. `path` is response keys with numeric array indices, exactly as
 * the server sent it; `data` is a deferred selection's fields merged at the object `path` names, and
 * `items` are list items appended at `path` (whose last element is the index of the first item when
 * the server sent one).
 */
export interface IncrementalPatch {
  readonly path: readonly (string | number)[];
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly items?: readonly unknown[] | null;
  readonly label?: string;
  readonly errors?: readonly GraphQLResponseError[];
  /** `true` when this patch represents an explicit 2024 `completed[]` notification without payload. */
  readonly completed?: boolean;
  /** `true` when the server reported this target failed (must not transition to `ready`). */
  readonly failed?: boolean;
  /** `true` for part-level errors not bound to any specific deferred target path. */
  readonly unscopedError?: boolean;
  /** `true` for a stream-termination marker (`{ hasNext: false }`) carrying no payload. */
  readonly terminal?: boolean;
  /** The payload's `hasNext`; `false` on the last part of the response. */
  readonly hasNext: boolean;
}

/** Normalized list-chunk metadata captured when `applyIncrementalPatch` applies a `@stream` chunk. */
export interface AppliedStreamList {
  readonly recordId: RecordId;
  readonly fieldKey: string;
  readonly path: readonly (string | number)[];
  readonly index: number;
  readonly storage: 'links' | 'values';
  readonly items: readonly unknown[];
}

/** What one patch did, so the caller can decide what to commit. */
export interface PatchOutcome {
  /** `true` when the patch's data reached the cache. */
  readonly applied: boolean;
  /** `true` when the patch's target path no longer resolves (the write was skipped). */
  readonly missingPath: boolean;
  /** The normalized patch. */
  readonly patch: IncrementalPatch;
  /** Normalized list-chunk metadata when `patch` appended `@stream` `items`. */
  readonly streamList?: AppliedStreamList;
}

/** `true` when `label` has been delivered for `result` (§7.13). */
export function isDeferred(
  result: { readonly deferred?: DeferredState | undefined },
  label: string,
): boolean {
  return result.deferred?.[label] === 'ready';
}

/** The labels a document declares, whether or not they are deferred under `variables`. */
export function deferredLabels(artifact: Artifact): readonly string[] {
  return (artifact.deferred ?? []).map((spec) => spec.label);
}

/**
 * The state to announce on the initial payload. When the server says `hasNext` every declared target
 * whose `if:` holds is `pending`; when it does not, the server answered the document in one part (a
 * server is allowed to ignore `@defer`), so every target is already `ready` and nothing is awaited.
 */
export function initialDeferredState(
  artifact: Artifact,
  variables: Variables,
  hasNext: boolean,
): DeferredState {
  const specs = artifact.deferred ?? [];
  if (specs.length === 0) {
    return NO_DEFERRED;
  }
  if (!hasNext) {
    return allReady(specs);
  }
  const state: Record<string, DeferredStatus> = {};
  for (const spec of specs) {
    if (spec.if !== undefined && evaluateValue(spec.if, variables) === false) {
      continue;
    }
    state[spec.label] = 'pending';
  }
  return Object.keys(state).length === 0 ? NO_DEFERRED : Object.freeze(state);
}

/**
 * The state a store starts from, before any response: a target is `ready` when the cache already
 * holds the keys its patch would deliver, and `pending` otherwise (§7.13).
 *
 * This is what makes hydration agree with the server's HTML. A server render that awaited the whole
 * stream wrote the deferred fields into the cache, so the hydrated client's first render reads them
 * as `ready` too; a server render that did not wait left them absent, and both sides render the
 * boundary's fallback.
 */
export function cacheDeferredState(
  cache: Cache,
  artifact: Artifact,
  variables: Variables,
): DeferredState {
  const specs = artifact.deferred ?? [];
  if (specs.length === 0) {
    return NO_DEFERRED;
  }
  const state: Record<string, DeferredStatus> = {};
  for (const spec of specs) {
    if (spec.if !== undefined && evaluateValue(spec.if, variables) === false) {
      continue;
    }
    state[spec.label] = deferredPresent(cache, artifact, variables, spec) ? 'ready' : 'pending';
  }
  return Object.keys(state).length === 0 ? NO_DEFERRED : Object.freeze(state);
}

/**
 * `true` when every key the target delivers is already on the object at its path.
 *
 * A key the cache does not hold is **not** delivered, and under `@loading` that is exactly the case
 * an unmasked read hides: a read reports a missing field as `null`, which is indistinguishable from
 * a delivered `null` unless the read is asked for one field at a time (`hasData` is `false` when the
 * only field in the selection was absent). A loading frame is the other face of the same thing — a
 * `@loading(count: 3)` document answers the absent field with placeholders — so a value that is
 * pending is absent too.
 */
function deferredPresent(
  cache: Cache,
  artifact: Artifact,
  variables: Variables,
  spec: DeferredSpec,
): boolean {
  const target = deferKeys(artifact.selection, spec);
  if (target.keys.length === 0) {
    return false;
  }
  const node = resolvePath(cache, artifact.selection, ROOT_RECORD, target.objectPath, variables);
  if (node === null) {
    return false;
  }
  return target.keys.every((key) => fieldPresent(cache, node, variables, key));
}

/** `true` when one field of a resolved target object holds a delivered value. */
function fieldPresent(
  cache: Cache,
  node: ResolvedNode,
  variables: Variables,
  key: string,
): boolean {
  const field = node.selection.fields?.[key];
  if (field === undefined) {
    return false;
  }
  const read = cache.read<Record<string, unknown>>({
    selection: { fields: { [key]: field } },
    parent: node.recordId,
    variables,
    mask: false,
  });
  return read.hasData && !isPending(read.data?.[key]);
}

/** The object a target's fields live on and the response keys its patch delivers. */
export function deferKeys(
  selection: SubscriptionSelection,
  spec: DeferredSpec,
): { readonly objectPath: readonly string[]; readonly keys: readonly string[] } {
  if (spec.kind === 'list') {
    const field = spec.path.at(-1);
    return { objectPath: spec.path.slice(0, -1), keys: field === undefined ? [] : [field] };
  }
  let current: SubscriptionSelection | undefined = selection;
  for (const part of spec.path) {
    current = current?.fields?.[part]?.selection;
  }
  const keys: string[] = [];
  for (const [key, field] of Object.entries(current?.fields ?? {})) {
    if (field.defer?.label === spec.label) {
      keys.push(key);
    }
  }
  return { objectPath: spec.path, keys };
}

/** Every declared label, `ready`. */
function allReady(specs: readonly DeferredSpec[]): DeferredState {
  const state: Record<string, DeferredStatus> = {};
  for (const spec of specs) {
    state[spec.label] = 'ready';
  }
  return Object.freeze(state);
}

/**
 * The state after one patch. A `@defer` patch completes its target outright; a `@stream` patch does
 * not, because more items may follow — that target completes on the payload whose `hasNext` is
 * `false`, which is what "the list is complete" means on this wire.
 */
export function advanceDeferredState(
  current: DeferredState,
  artifact: Artifact,
  patch: IncrementalPatch,
): DeferredState {
  if (patch.terminal === true || patch.unscopedError === true) {
    return current;
  }
  const specs = artifact.deferred ?? [];
  if (specs.length === 0) {
    return current;
  }
  const spec = matchDeferred(specs, patch);
  if (spec === undefined) {
    return current;
  }
  if (patch.failed === true) {
    return current[spec.label] === 'pending'
      ? current
      : Object.freeze({ ...current, [spec.label]: 'pending' });
  }
  if (current[spec.label] === 'ready') {
    return current;
  }
  if (patch.completed === true && patch.data === undefined && spec.kind !== 'list') {
    return current;
  }
  if (spec.kind === 'list' && patch.hasNext && patch.completed !== true) {
    return current;
  }
  return Object.freeze({ ...current, [spec.label]: 'ready' });
}

/** Explicit protocol state for consuming one incremental response stream. */
export interface IncrementalStreamState {
  phase: 'streaming' | 'ended';
  deferred: DeferredState;
  readonly deliveredLists: Set<string>;
  readonly failedLabels: Set<string>;
  readonly errors: GraphQLResponseError[];
}

/** Starts an incremental stream state machine from the response's initial deferred state. */
export function createIncrementalStreamState(deferred: DeferredState): IncrementalStreamState {
  return {
    phase: 'streaming',
    deferred,
    deliveredLists: new Set(),
    failedLabels: new Set(),
    errors: [],
  };
}

/** Applies one patch event to the incremental stream state machine. */
export function receiveIncrementalPatch(
  stream: IncrementalStreamState,
  artifact: Artifact,
  patch: IncrementalPatch,
): void {
  if (patch.errors !== undefined) {
    stream.errors.push(...patch.errors);
  }
  const specs = artifact.deferred ?? [];
  if (patch.terminal !== true && patch.unscopedError !== true) {
    const spec = matchDeferred(specs, patch);
    if (spec !== undefined) {
      if (patch.failed === true) {
        stream.failedLabels.add(spec.label);
        stream.deferred = advanceDeferredState(stream.deferred, artifact, patch);
      } else {
        if (spec.kind === 'list' && patch.items !== undefined) {
          stream.deliveredLists.add(spec.label);
        }
        if (!stream.failedLabels.has(spec.label)) {
          stream.deferred = advanceDeferredState(stream.deferred, artifact, patch);
        }
      }
    }
  }
  if (!patch.hasNext) {
    stream.phase = 'ended';
    promoteDeliveredLists(stream);
  }
}

/** Finishes an incremental stream on EOF, recording a premature-EOF `NetworkError` when unended. */
export function finishIncrementalStream(stream: IncrementalStreamState): void {
  if (stream.phase === 'streaming') {
    stream.phase = 'ended';
    stream.errors.push(new NetworkError('The incremental response ended before its last patch.'));
  }
}

function promoteDeliveredLists(stream: IncrementalStreamState): void {
  let next: Record<string, DeferredStatus> | null = null;
  for (const label of stream.deliveredLists) {
    if (stream.failedLabels.has(label) || stream.deferred[label] === 'ready') {
      continue;
    }
    next ??= { ...stream.deferred };
    next[label] = 'ready';
  }
  if (next !== null) {
    stream.deferred = Object.freeze(next);
  }
}

/**
 * The target a patch belongs to: the label the server echoed when there is one, else the target at
 * that path and kind. Matching on the path as well is what lets a server that omits `label:` still
 * complete the right target, and what disambiguates two unlabelled targets.
 */
export function matchDeferred(
  specs: readonly DeferredSpec[],
  patch: IncrementalPatch,
): DeferredSpec | undefined {
  if (patch.label !== undefined) {
    const byLabel = specs.filter((spec) => spec.label === patch.label);
    if (byLabel.length <= 1) {
      return byLabel[0];
    }
    const fieldSteps = fieldPathSteps(patch.path);
    return byLabel.find((spec) => samePath(spec.path, fieldSteps)) ?? byLabel[0];
  }
  if (
    patch.items === undefined &&
    patch.data === undefined &&
    (patch.completed === true || patch.failed === true)
  ) {
    const path = fieldPathSteps(patch.path);
    return specs.find((spec) => samePath(spec.path, path));
  }
  const kind = patch.items === undefined ? 'fragment' : 'list';
  const path = patch.items === undefined ? fieldPathSteps(patch.path) : listFieldPath(patch.path);
  return specs.find((spec) => spec.kind === kind && samePath(spec.path, path));
}

function fieldPathSteps(path: readonly (string | number)[]): readonly string[] {
  return path.filter((segment): segment is string => typeof segment === 'string');
}

/** The response-key path of the list field an `items` patch belongs to. */
function listFieldPath(path: readonly (string | number)[]): readonly string[] {
  const parts = trimIndex(path);
  return parts.map((part) => String(part));
}

function samePath(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}

/** Drops a trailing numeric index (the first item a stream patch delivers). */
function trimIndex(path: readonly (string | number)[]): readonly (string | number)[] {
  const last = path.at(-1);
  return typeof last === 'number' ? path.slice(0, -1) : path;
}

/**
 * Merges one patch into the cache (§7.13). A deferred selection's fields are written against the
 * selection at `path`, which is the object the server merged them into; `$fragments` markers on that
 * object are written by the *read*, so a child fragment sees a real reference before its fields exist.
 *
 * When `targets` is supplied (captured from the response that announced the stream), `patch.path`
 * is resolved strictly against the frozen response-path bindings rather than the live cache, so a
 * concurrent list reorder or replacement can never redirect a patch onto another record.
 */
export function applyIncrementalPatch(
  cache: Cache,
  artifact: Artifact,
  variables: Variables,
  patch: IncrementalPatch,
  targets?: IncrementalTargetIndex,
): PatchOutcome {
  if (patch.items !== undefined && patch.items !== null) {
    return applyItemsPatch(cache, artifact, variables, patch, targets);
  }
  if (patch.data === undefined || patch.data === null) {
    return { applied: false, missingPath: false, patch };
  }
  const node = resolveTargetNode(cache, artifact.selection, patch.path, variables, targets);
  if (node === null) {
    return { applied: false, missingPath: true, patch };
  }
  cache.write({
    selection: node.selection,
    parent: node.recordId,
    data: patch.data,
    variables,
  });
  if (targets !== undefined) {
    captureObject(
      cache,
      node.selection,
      patch.data,
      node.recordId,
      variables,
      patch.path,
      targets.targets,
      targets.arrayLengths,
    );
  }
  return { applied: true, missingPath: false, patch };
}

/** Appends `items` to the list field the patch names, keeping what the cache already holds. */
function applyItemsPatch(
  cache: Cache,
  artifact: Artifact,
  variables: Variables,
  patch: IncrementalPatch,
  targets?: IncrementalTargetIndex,
): PatchOutcome {
  const items = patch.items ?? [];
  const path = trimIndex(patch.path);
  const fieldKey = path.at(-1);
  if (fieldKey === undefined) {
    return { applied: false, missingPath: true, patch };
  }
  const parent = resolveTargetNode(
    cache,
    artifact.selection,
    path.slice(0, -1),
    variables,
    targets,
  );
  const spec = parent?.selection.fields?.[String(fieldKey)];
  if (parent === null || spec === undefined) {
    return { applied: false, missingPath: true, patch };
  }
  const current = readFieldValue(cache, parent.recordId, String(fieldKey), spec, variables);
  const startIndex = startIndexOf(patch.path);
  const prevLen = Array.isArray(current) ? current.length : 0;
  const writeIndex =
    startIndex === undefined || startIndex >= prevLen ? prevLen : Math.max(0, startIndex);
  const baseIndex =
    startIndex !== undefined
      ? Math.max(0, startIndex)
      : targets !== undefined
        ? (targets.arrayLengths.get(pathKey(path)) ?? 0)
        : prevLen;
  const next = insertItems(current, items, startIndex);
  const storageFieldKey = evaluateKey(spec.keyRaw, variables);
  cache.write({
    selection: { fields: { [String(fieldKey)]: spec } },
    parent: parent.recordId,
    data: { [String(fieldKey)]: next },
    variables,
  });
  if (targets !== undefined && spec.selection !== undefined) {
    captureArrayItems(
      cache,
      spec,
      items,
      baseIndex,
      variables,
      path,
      targets.targets,
      targets.arrayLengths,
    );
  }
  const resolved = cache.storage.resolve(
    parent.recordId,
    storageFieldKey,
    cache.storage.baseLayer(),
  );
  const streamList: AppliedStreamList | undefined =
    resolved.found && Array.isArray(resolved.value)
      ? {
          recordId: parent.recordId,
          fieldKey: storageFieldKey,
          path,
          index: writeIndex,
          storage: resolved.link ? 'links' : 'values',
          items: resolved.value.slice(writeIndex, writeIndex + items.length),
        }
      : undefined;
  return {
    applied: true,
    missingPath: false,
    patch,
    ...(streamList === undefined ? {} : { streamList }),
  };
}

/** The index a stream patch starts at, when the server sent one (20220824 does). */
function startIndexOf(path: readonly (string | number)[]): number | undefined {
  const last = path.at(-1);
  return typeof last === 'number' ? last : undefined;
}

/**
 * Splices `items` into `current` at `startIndex`, appending when the server sent no index or when
 * the index is past the end (an out-of-order patch, or a stream the cache has not caught up with).
 * The result is the list the cache should hold; an item already at that position is replaced only
 * when the patch covers it, which is what a re-sent patch does.
 */
export function insertItems(
  current: unknown,
  items: readonly unknown[],
  startIndex: number | undefined,
): readonly unknown[] {
  const list = Array.isArray(current) ? [...current] : [];
  if (startIndex === undefined || startIndex >= list.length) {
    return [...list, ...items];
  }
  list.splice(Math.max(0, startIndex), items.length, ...items);
  return list;
}

/** The current value of one field, through the cache's own read (masking off: this is a merge). */
function readFieldValue(
  cache: Cache,
  recordId: RecordId,
  fieldKey: string,
  spec: FieldSpec,
  variables: Variables,
): unknown {
  const read = cache.read<Record<string, unknown>>({
    selection: { fields: { [fieldKey]: spec } },
    parent: recordId,
    variables,
    mask: false,
  });
  return read.data?.[fieldKey];
}

/** A resolved position inside the artifact's selection tree. */
interface ResolvedNode {
  readonly recordId: RecordId;
  readonly selection: SubscriptionSelection;
}

/**
 * Frozen response-path bindings captured from the initial payload of an incremental response so
 * subsequent patches target the exact records announced by that response regardless of concurrent
 * list reorders or cache rewrites.
 */
export interface IncrementalTargetIndex {
  readonly targets: Map<string, ResolvedNode>;
  readonly arrayLengths: Map<string, number>;
}

/** Captures the exact `(path -> { recordId, selection })` map from a written response payload. */
export function captureIncrementalTargets(
  cache: Cache,
  artifact: Artifact,
  variables: Variables,
  data: unknown,
): IncrementalTargetIndex {
  const targets = new Map<string, ResolvedNode>();
  const arrayLengths = new Map<string, number>();
  const record = asRecord(data);
  if (record !== null) {
    captureObject(
      cache,
      artifact.selection,
      record,
      ROOT_RECORD,
      variables,
      [],
      targets,
      arrayLengths,
    );
  }
  return { targets, arrayLengths };
}

/** Looks up the frozen record id captured for `path` in `targets`. */
export function targetRecordAtPath(
  targets: IncrementalTargetIndex | undefined,
  path: readonly (string | number)[],
): RecordId | undefined {
  return targets?.targets.get(pathKey(path))?.recordId;
}

/** Collects every `(path, recordId, wireLabel, sourceLabel)` announced by `artifact` on `targets`. */
export function announcedDeferredOccurrences(
  artifact: Artifact,
  variables: Variables,
  targets: IncrementalTargetIndex | undefined,
): readonly {
  readonly path: readonly (string | number)[];
  readonly recordId: RecordId;
  readonly wireLabel: string;
  readonly sourceLabel?: string;
  readonly ownerFragment?: string;
  readonly kind?: 'fragment' | 'list';
  readonly fieldKey?: string;
  readonly initialCount?: number;
}[] {
  const specs = artifact.deferred;
  if (specs === undefined || specs.length === 0 || targets === undefined) {
    return [];
  }
  const out: {
    readonly path: readonly (string | number)[];
    readonly recordId: RecordId;
    readonly wireLabel: string;
    readonly sourceLabel?: string;
    readonly ownerFragment?: string;
    readonly kind?: 'fragment' | 'list';
    readonly fieldKey?: string;
    readonly initialCount?: number;
  }[] = [];
  for (const spec of specs) {
    if (spec.client === true && spec.ownerFragment !== undefined) {
      continue;
    }
    if (spec.if !== undefined && evaluateValue(spec.if, variables) === false) {
      continue;
    }
    if (spec.kind === 'list') {
      const fieldName = spec.path.at(-1);
      if (fieldName === undefined) {
        continue;
      }
      const parentSteps = spec.path.slice(0, -1);
      for (const [key, node] of targets.targets) {
        const parsed: unknown = JSON.parse(key);
        if (!Array.isArray(parsed)) {
          continue;
        }
        const parentPath = parsed.filter(
          (step): step is string | number => typeof step === 'string' || typeof step === 'number',
        );
        if (
          parentPath.length !== parsed.length ||
          !samePath(parentSteps, fieldPathSteps(parentPath))
        ) {
          continue;
        }
        const fieldSpec = node.selection.fields?.[fieldName];
        if (fieldSpec === undefined) {
          continue;
        }
        const listPath = [...parentPath, fieldName];
        const listPathKey = pathKey(listPath);
        if (!targets.arrayLengths.has(listPathKey)) {
          continue;
        }
        const fieldKey = evaluateKey(fieldSpec.keyRaw, variables);
        const initialCount = targets.arrayLengths.get(listPathKey) ?? spec.initialCount ?? 0;
        out.push({
          path: listPath,
          recordId: node.recordId,
          wireLabel: spec.label,
          kind: 'list',
          fieldKey,
          initialCount,
          ...(spec.sourceLabel === undefined ? {} : { sourceLabel: spec.sourceLabel }),
          ...(spec.ownerFragment === undefined ? {} : { ownerFragment: spec.ownerFragment }),
        });
      }
      continue;
    }
    for (const [key, node] of targets.targets) {
      const parsed: unknown = JSON.parse(key);
      if (!Array.isArray(parsed)) {
        continue;
      }
      const path = parsed.filter(
        (step): step is string | number => typeof step === 'string' || typeof step === 'number',
      );
      if (path.length !== parsed.length || !samePath(spec.path, fieldPathSteps(path))) {
        continue;
      }
      out.push({
        path,
        recordId: node.recordId,
        wireLabel: spec.label,
        ...(spec.sourceLabel === undefined ? {} : { sourceLabel: spec.sourceLabel }),
        ...(spec.ownerFragment === undefined ? {} : { ownerFragment: spec.ownerFragment }),
      });
    }
  }
  return out;
}

function pathKey(path: readonly (string | number)[]): string {
  return JSON.stringify(path);
}

function resolveTargetNode(
  cache: Cache,
  selection: SubscriptionSelection,
  path: readonly (string | number)[],
  variables: Variables,
  targets?: IncrementalTargetIndex,
): ResolvedNode | null {
  if (targets !== undefined) {
    const pinned = targets.targets.get(pathKey(path));
    if (
      pinned === undefined ||
      (pinned.recordId !== ROOT_RECORD && !cache.storage.hasRecord(pinned.recordId))
    ) {
      return null;
    }
    return pinned;
  }
  return resolvePath(cache, selection, ROOT_RECORD, path, variables);
}

function captureObject(
  cache: Cache,
  selection: SubscriptionSelection,
  data: Readonly<Record<string, unknown>>,
  recordId: RecordId,
  variables: Variables,
  path: readonly (string | number)[],
  targets: Map<string, ResolvedNode>,
  arrayLengths: Map<string, number>,
): void {
  targets.set(pathKey(path), { recordId, selection });
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (!Object.hasOwn(data, name) || !isIncluded(spec, variables)) {
      continue;
    }
    const raw = data[name];
    if (raw === null || raw === undefined) {
      continue;
    }
    if (spec.selection === undefined) {
      if (Array.isArray(raw)) {
        const key = pathKey([...path, name]);
        arrayLengths.set(key, Math.max(arrayLengths.get(key) ?? 0, raw.length));
      }
      continue;
    }
    const fieldKey = evaluateKey(spec.keyRaw, variables);
    if (Array.isArray(raw)) {
      captureArrayItems(cache, spec, raw, 0, variables, [...path, name], targets, arrayLengths);
      continue;
    }
    const single = asRecord(raw);
    if (single === null) {
      continue;
    }
    const type = concreteType(spec, single);
    const id =
      recordIdFor(cache.config, type, single) ??
      (spec.pagination !== undefined || spec.list !== undefined
        ? `${type}:${recordId}:${fieldKey}`
        : null);
    if (id !== null) {
      captureObject(
        cache,
        selectionForWrite(spec, type),
        single,
        id,
        variables,
        [...path, name],
        targets,
        arrayLengths,
      );
    }
  }
}

function captureArrayItems(
  cache: Cache,
  spec: FieldSpec,
  items: readonly unknown[],
  startIndex: number,
  variables: Variables,
  arrayPath: readonly (string | number)[],
  targets: Map<string, ResolvedNode>,
  arrayLengths: Map<string, number>,
): void {
  const key = pathKey(arrayPath);
  const previousLength = arrayLengths.get(key) ?? 0;
  arrayLengths.set(key, Math.max(previousLength, startIndex + items.length));
  const keyed =
    spec.list !== undefined ||
    items.some((entry) => {
      const single = asRecord(entry);
      if (single === null) {
        return false;
      }
      return recordIdFor(cache.config, concreteType(spec, single), single) !== null;
    });
  for (let offset = 0; offset < items.length; offset += 1) {
    const single = asRecord(items[offset]);
    if (single === null) {
      continue;
    }
    const type = concreteType(spec, single);
    const id = recordIdFor(cache.config, type, single);
    const targetId = id ?? (keyed ? `${type}:${computeID(cache.config, type, single)}` : null);
    if (targetId !== null) {
      captureObject(
        cache,
        selectionForWrite(spec, type),
        single,
        targetId,
        variables,
        [...arrayPath, startIndex + offset],
        targets,
        arrayLengths,
      );
    }
  }
}

/**
 * Walks `path` from `parent`, resolving each step through the storage's links. A numeric step is an
 * index into a link array (a deferred fragment under a list, `@defer` inside `evolution_chain`).
 * Returns `null` as soon as a step does not resolve, which is the "path the cache no longer holds"
 * case the caller reports.
 */
function resolvePath(
  cache: Cache,
  selection: SubscriptionSelection,
  parent: RecordId,
  path: readonly (string | number)[],
  variables: Variables,
): ResolvedNode | null {
  let current: ResolvedNode = { recordId: parent, selection };
  let index = 0;
  while (index < path.length) {
    const part: string | number | undefined = path[index];
    if (part === undefined || typeof part === 'number') {
      return null;
    }
    const spec: FieldSpec | undefined = current.selection.fields?.[part];
    if (spec === undefined || spec.selection === undefined) {
      return null;
    }
    const link = cache.storage.getLink(current.recordId, evaluateKey(spec.keyRaw, variables));
    const element = path[index + 1];
    if (typeof element === 'number') {
      const id = Array.isArray(link) ? link[element] : undefined;
      if (typeof id !== 'string') {
        return null;
      }
      current = { recordId: id, selection: spec.selection };
      index += 2;
      continue;
    }
    if (typeof link !== 'string') {
      return null;
    }
    current = { recordId: link, selection: spec.selection };
    index += 1;
  }
  return current;
}
