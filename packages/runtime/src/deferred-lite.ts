/**
 * Lightweight `@defer`/`@stream` constants and predicates shared by non-incremental paths.
 *
 * Keeping these helpers out of `./incremental.js` and `./missing.js` lets bundlers drop the
 * full incremental patch engine and missing-field batcher from SPAs that never use `@defer`,
 * `@stream`, or `fetchMissing`.
 */
import type {
  Artifact,
  DeferredSpec,
  DeferredState,
  DeferredStatus,
  FieldSpec,
  FragmentReference,
  RecordId,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { Cache } from './cache.js';
import { evaluateKey } from './cache/keys.js';
import { evaluateValue } from './directives.js';
import { isPending } from './loading.js';

const ROOT_RECORD: RecordId = '_ROOT_';

/** A resolved position inside an artifact's selection tree. */
export interface ResolvedNode {
  readonly recordId: RecordId;
  readonly selection: SubscriptionSelection;
}

/** The shared empty `deferred` state; identity matters because results are compared with `Object.is`. */
export const NO_DEFERRED: DeferredState = Object.freeze({});

const clientDeferredReferences = new WeakSet<FragmentReference>();

/** Marks a fragment reference produced from a client-mode `@defer` spread. */
export function markClientDeferredReference(reference: FragmentReference): FragmentReference {
  clientDeferredReferences.add(reference);
  return reference;
}

/** `true` when `reference` came from a client-mode `@defer` spread. */
export function isClientDeferredReference(reference: FragmentReference): boolean {
  return clientDeferredReferences.has(reference);
}

/**
 * Returns every client-mode `@defer` target of `artifact`.
 *
 * Non-static-false `@defer` spreads are stripped from the wire operation in `defer: 'client'`
 * mode, so even when a dynamic `if: $cond` evaluates to `false` at runtime the companion still
 * fetches the spread rather than losing its selection.
 */
export function activeClientDeferredSpecs(artifact: Artifact): readonly DeferredSpec[] {
  const deferred = artifact.deferred;
  if (deferred === undefined || deferred.length === 0) {
    return [];
  }
  return deferred.filter(
    (spec) =>
      spec.client === true &&
      spec.fragment !== undefined &&
      (artifact.kind === 'fragment' || spec.ownerFragment === undefined) &&
      artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined,
  );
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
    const state: Record<string, DeferredStatus> = {};
    for (const spec of specs) {
      state[spec.label] = 'ready';
    }
    return Object.freeze(state);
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

/**
 * Walks `path` from `parent`, resolving each step through the storage's links. A numeric step is an
 * index into a link array (a deferred fragment under a list, `@defer` inside `evolution_chain`).
 * Returns `null` as soon as a step does not resolve, which is the "path the cache no longer holds"
 * case the caller reports.
 */
export function resolvePath(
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
