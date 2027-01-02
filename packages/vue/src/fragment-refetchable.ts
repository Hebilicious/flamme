/**
 * `useRefetchableFragment` (§8.4): fragment handle with reactive `refetch(variables)` backed by
 * `@refetchable(queryName:)` or the generated `<Fragment>_Refetch_Query` companion.
 */
import { computed, shallowRef, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import {
  resolveRefetchArtifact,
  type Artifact,
  type ArtifactData,
  type ArtifactInput,
  type ArtifactKey,
  type CachePolicy,
  type FragmentReference,
  type GraphQLResponseError,
  type Variables,
} from '@flamme-graphql/runtime';

import { warnOnce } from './dev.js';
import {
  createFragmentCore,
  mergeFragmentErrors,
  normalizeRefetchErrors,
  registerScopeDisposal,
  sameReference,
  spreadOf,
  warnMissingSpread,
  type FragmentHandle,
  type RefetchMachineState,
  type UseFragmentOptions,
} from './fragment-shared.js';
import { DEFERRED_RETRY_TARGETS, isRecord } from './keys.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** Options accepted by {@link RefetchableFragmentHandle.refetch}. */
export interface RefetchFragmentOptions {
  /** Cache policy for the refetch companion query. Defaults to `'NetworkOnly'`. */
  readonly policy?: CachePolicy;
}

/** Variables accepted by {@link RefetchableFragmentHandle.refetch}. */
export type RefetchFragmentVariables<A extends Artifact<'fragment'>> = [ArtifactInput<A>] extends [
  never,
]
  ? Variables
  : Partial<ArtifactInput<A>>;

/**
 * The reactive refetchable-fragment handle: the fragment handle plus reactive `refetch(variables)`,
 * `refetching`, and `errors` state.
 */
export interface RefetchableFragmentHandle<
  TData,
  TVariables = Variables,
> extends FragmentHandle<TData> {
  /** `true` while a `refetch(...)` request started by this handle is in flight. */
  readonly refetching: ComputedRef<boolean>;
  /** GraphQL or transport errors from the parent query, recovery, or most recent `refetch(...)`, or `null`. */
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  /**
   * Refetches the fragment through its generated companion query (`@refetchable(queryName:)` or
   * `<Fragment>_Refetch_Query`) with merged variables, updating the fragment's reactive data once
   * the confirmed response lands in cache.
   */
  refetch(variables?: TVariables, options?: RefetchFragmentOptions): Promise<void>;
}

/**
 * Fragment handle with reactive `refetch(variables)` backed by `@refetchable(queryName:)` or the
 * generated `<Fragment>_Refetch_Query` companion.
 *
 * Explicit state machine for refetch lifecycle:
 * - States: `{ kind: 'idle' } | { kind: 'refetching', generation, controller } | { kind: 'disposed' }`.
 * - Starting a new `refetch(...)` while `'refetching'` aborts the previous `AbortController` and
 *   bumps the generation counter so superseded responses never overwrite newer state.
 * - Changing the parent fragment reference aborts any in-flight refetch and resets variable
 *   overrides to match the new parent spread.
 * - Disposing the Vue scope aborts any in-flight refetch and transitions permanently to `'disposed'`.
 */
export function useRefetchableFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): RefetchableFragmentHandle<ArtifactData<A>, RefetchFragmentVariables<A>> {
  const refetching = shallowRef(false);
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const core = createFragmentCore(
    reference,
    artifact,
    options,
    'useRefetchableFragment',
    refetching,
  );

  let state: RefetchMachineState = { kind: 'idle' };
  let nextGeneration = 0;
  let baseRef: FragmentReference | null = null;
  let overrideVariables: Variables | null = null;

  function transition(next: RefetchMachineState): void {
    if (state.kind === 'refetching') {
      state.controller.abort();
    }
    state = next;
    refetching.value = next.kind === 'refetching';
  }

  function isCurrentRefetch(generation: number, controller: AbortController): boolean {
    return (
      state.kind === 'refetching' &&
      state.generation === generation &&
      state.controller === controller &&
      !controller.signal.aborted
    );
  }

  function cancelRefetch(): void {
    if (state.kind === 'refetching') {
      transition({ kind: 'idle' });
    }
  }

  function updateFromParent(incoming: unknown): void {
    const next = spreadOf(incoming, artifact.name);
    if (next === null) {
      cancelRefetch();
      core.clear();
      baseRef = null;
      overrideVariables = null;
      errors.value = null;
      if (DEV) {
        warnMissingSpread('useRefetchableFragment', artifact.name, incoming);
      }
      return;
    }
    if (baseRef !== null && sameReference(baseRef, next)) {
      return;
    }
    cancelRefetch();
    baseRef = next;
    overrideVariables = null;
    errors.value = null;
    core.bindTarget(next);
  }

  const stopReference = watch(() => toValue(reference), updateFromParent, {
    immediate: true,
    flush: 'pre',
  });

  registerScopeDisposal(core.client, 'useRefetchableFragment', () => {
    stopReference();
    transition({ kind: 'disposed' });
    core.detach();
    baseRef = null;
    overrideVariables = null;
  });

  async function refetch(
    variables?: RefetchFragmentVariables<A>,
    refetchOptions?: RefetchFragmentOptions,
  ): Promise<void> {
    if (state.kind === 'disposed') {
      return;
    }
    if (artifact.refetchArtifact === undefined && artifact.loadRefetchArtifact === undefined) {
      if (DEV) {
        warnOnce(
          `fragment-refetch:${artifact.name}`,
          `useRefetchableFragment(${artifact.name}) has no refetch companion artifact: make the ` +
            'fragment target implement Node or configure types.<Type>.resolveQuery, add ' +
            '`@refetchable(queryName: "...")`, and regenerate.',
        );
      }
      return;
    }
    const target = baseRef;
    if (target === null) {
      return;
    }
    const controller = new AbortController();
    const generation = ++nextGeneration;
    core.abortDeferredRetries();
    transition({ kind: 'refetching', generation, controller });
    errors.value = null;

    const patch = isRecord(variables) ? variables : {};
    const nextVariables: Variables = {
      ...target.variables,
      ...overrideVariables,
      ...patch,
    };

    try {
      const companion = artifact.refetchArtifact ?? (await resolveRefetchArtifact(artifact));
      if (!isCurrentRefetch(generation, controller)) {
        return;
      }
      if (companion === undefined) {
        state = { kind: 'idle' };
        refetching.value = false;
        return;
      }
      const outcome = await core.client.refetchFragment(companion, target, nextVariables, {
        ...(refetchOptions?.policy === undefined ? {} : { policy: refetchOptions.policy }),
        signal: controller.signal,
      });
      if (!isCurrentRefetch(generation, controller)) {
        return;
      }
      state = { kind: 'idle' };
      refetching.value = false;
      if (outcome.errors !== null && outcome.errors.length > 0) {
        errors.value = outcome.errors;
      }
      if (outcome.data !== null) {
        overrideVariables = nextVariables;
        const rebound: FragmentReference = {
          parent: target.parent,
          variables: nextVariables,
        };
        const active = core.activeRef();
        if (active === null || !sameReference(active, rebound)) {
          core.bindTarget(rebound);
        } else {
          core.refreshTarget(rebound);
        }
      }
    } catch (error) {
      if (!isCurrentRefetch(generation, controller)) {
        return;
      }
      state = { kind: 'idle' };
      refetching.value = false;
      errors.value = normalizeRefetchErrors(error);
    }
  }

  const combinedErrors = computed<readonly GraphQLResponseError[] | null>(() =>
    mergeFragmentErrors(core.errors.value, errors.value),
  );

  const handle: RefetchableFragmentHandle<ArtifactData<A>, RefetchFragmentVariables<A>> = {
    data: core.data,
    pending: core.pending,
    partial: core.partial,
    deferred: core.deferred,
    hasNext: core.hasNext,
    refetching: computed(() => refetching.value),
    errors: combinedErrors,
    refetch,
  };
  if (core.retryTarget !== undefined) {
    DEFERRED_RETRY_TARGETS.set(handle, core.retryTarget);
  }
  return handle;
}
