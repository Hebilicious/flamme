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
  FragmentReference,
  Variables,
} from './artifact.js';
import { evaluateValue } from './directives.js';
import { NO_DEFERRED } from './result.js';

export { NO_DEFERRED };

declare const FLAMME_CAP_DEFER: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;

const clientDeferredReferences = new WeakSet<FragmentReference>();

/** Marks a fragment reference produced from a client-mode `@defer` spread. */
export function markClientDeferredReference(reference: FragmentReference): FragmentReference {
  if (!CAP_DEFER) {
    return reference;
  }
  clientDeferredReferences.add(reference);
  return reference;
}

/** `true` when `reference` came from a client-mode `@defer` spread. */
export function isClientDeferredReference(reference: FragmentReference): boolean {
  if (!CAP_DEFER) {
    return false;
  }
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
