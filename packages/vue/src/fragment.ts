/**
 * `useFragment` and `useFragments` (§8.4, D3).
 *
 * The parent hands the child its own masked object, or the value of an aliased spread
 * (`...F(…) @as(name: "x")`, §7.15); the child reads ``reference[' $fragments'][<Name>]`` and
 * subscribes at **fragment** granularity, keyed on the parent record, the fragment's own hash and
 * the arguments the parent bound. The read is synchronous at setup, which is what makes SSR and
 * hydration one pass, and the reference is watched so a different record (or different fragment
 * arguments) re-reads and re-registers. A spread its `@include`/`@skip` excluded hands the child an
 * `undefined` entry: `data` is `null` and nothing is subscribed (§7.6).
 */
import { computed, shallowRef, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import {
  isLoaded,
  isPending,
  type Artifact,
  type ArtifactData,
  type ArtifactKey,
  type FragmentReference,
  type GraphQLResponseError,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';
import {
  bindSlot,
  createFragmentCore,
  mergeFragmentErrors,
  normalizeRefetchErrors,
  registerScopeDisposal,
  sameReference,
  slotKeyOf,
  spreadOf,
  warnMissingSpread,
  type FragmentHandle,
  type FragmentSlot,
  type RefetchMachineState,
  type ThenableFragmentHandle,
  type UseFragmentOptions,
} from './fragment-shared.js';
import { DEFERRED_RETRY_TARGETS, stableStringify } from './keys.js';

export type { FragmentHandle, ThenableFragmentHandle, UseFragmentOptions };

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

const EMPTY_FRAGMENTS: readonly never[] = /* @__PURE__ */ Object.freeze([]);

/** The reactive list-of-fragments handle returned by {@link useFragments}. */
export interface FragmentsHandle<TData> {
  /** Masked fragment values aligned 1:1 with the input array, or a stable frozen `[]` when empty. */
  readonly data: ComputedRef<readonly (TData | null)[]>;
  /** `true` while any active target is pending, recovering, refetching, or showing a loading frame. */
  readonly pending: ComputedRef<boolean>;
  /** `true` when any active target has missing fields in the cache (§5.4). */
  readonly partial: ComputedRef<boolean>;
  /** Deduplicated GraphQL or transport errors across all active targets and `refetch()`, or `null`. */
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  /**
   * Batches a `NetworkOnly` refetch of all deduplicated active `(parent, variables)` targets via
   * `nodes(ids:)`, configured `resolveQuery.batchField`, or aliased root fields.
   */
  refetch(): Promise<void>;
}

/**
 * Subscribes to one fragment of one parent record. Returns `null` data (and `pending: false`) when the
 * parent did not spread the fragment: the type system makes that a compile error, so the runtime
 * warning is the only signal left (§8.4, FLM4002).
 */
export function useFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): ThenableFragmentHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const core = createFragmentCore(reference, artifact, options, 'useFragment');

  function update(incoming: unknown): void {
    const next = spreadOf(incoming, artifact.name);
    if (next === null) {
      core.clear();
      if (DEV) {
        warnMissingSpread('useFragment', artifact.name, incoming);
      }
      return;
    }
    const active = core.activeRef();
    if (active !== null && sameReference(active, next)) {
      return;
    }
    core.bindTarget(next);
  }

  const stopReference = watch(() => toValue(reference), update, { immediate: true, flush: 'pre' });
  registerScopeDisposal(core.client, 'useFragment', () => {
    stopReference();
    core.detach();
  });

  const baseHandle: FragmentHandle<TData> = {
    data: core.data,
    pending: core.pending,
    partial: core.partial,
    errors: core.errors,
    deferred: core.deferred,
    hasNext: core.hasNext,
    refetch: core.refetchCurrent,
  };

  const thenable: ThenableFragmentHandle<TData> = {
    ...baseHandle,
    // oxlint-disable-next-line unicorn/no-thenable -- intentional PromiseLike handle so `await useFragment(...)` suspends under <Suspense>
    then<TResult1 = FragmentHandle<TData>, TResult2 = never>(
      onfulfilled?: ((value: FragmentHandle<TData>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): PromiseLike<TResult1 | TResult2> {
      return core
        .recoveryPromise()
        .then(() => baseHandle)
        .then(onfulfilled, onrejected);
    },
  };
  if (core.retryTarget !== undefined) {
    DEFERRED_RETRY_TARGETS.set(baseHandle, core.retryTarget);
    DEFERRED_RETRY_TARGETS.set(thenable, core.retryTarget);
  }
  return thenable;
}

/**
 * Subscribes to a reactive list of masked fragment references with 1:1 positional alignment,
 * deduplicated per-target cache subscriptions, zero subscription churn on reorder, tick-batched
 * `fetchMissing` recovery, and batched `NetworkOnly` `refetch()`.
 */
export function useFragments<A extends Artifact<'fragment'>>(
  references: MaybeRefOrGetter<readonly (ArtifactKey<A> | null | undefined)[] | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): FragmentsHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useClientFor(artifact, options?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const slots = new Map<string, FragmentSlot<TData>>();
  let positions: (string | null)[] = [];
  let inputPending = false;
  let reconciling = false;
  const version = shallowRef(0);
  let refetchState: RefetchMachineState = { kind: 'idle' };
  let refetchGeneration = 0;
  let refetchErrors: readonly GraphQLResponseError[] | null = null;
  let previousData: readonly (TData | null)[] = EMPTY_FRAGMENTS;

  function bump(): void {
    if (!reconciling) {
      version.value += 1;
    }
  }

  function trackVersion(): void {
    if (version.value < 0) {
      return;
    }
  }

  function transitionRefetch(next: RefetchMachineState): void {
    if (refetchState.kind === 'refetching') {
      refetchState.controller.abort();
    }
    refetchState = next;
  }

  function isCurrentRefetch(
    generation: number,
    controller: AbortController,
    epoch: number,
  ): boolean {
    return (
      refetchState.kind === 'refetching' &&
      refetchState.generation === generation &&
      refetchState.controller === controller &&
      !controller.signal.aborted &&
      client.cache.dataEpoch === epoch
    );
  }

  function reconcile(
    incoming: readonly (ArtifactKey<A> | null | undefined)[] | null | undefined,
  ): void {
    reconciling = true;
    try {
      if (incoming === null || incoming === undefined || incoming.length === 0) {
        for (const slot of slots.values()) {
          slot.dispose();
        }
        slots.clear();
        positions = [];
        inputPending = false;
        return;
      }

      const nextPositions: (string | null)[] = Array.from({ length: incoming.length }, () => null);
      const neededKeys = new Set<string>();
      let nextInputPending = false;

      for (let index = 0; index < incoming.length; index += 1) {
        const item = incoming[index];
        if (item !== null && item !== undefined && (isPending(item) || !isLoaded(item))) {
          nextInputPending = true;
        }
        const ref = spreadOf(item, artifact.name);
        if (ref === null) {
          warnMissingSpread('useFragments', artifact.name, item);
          continue;
        }
        const key = slotKeyOf(ref, artifact.hash);
        nextPositions[index] = key;
        if (!neededKeys.has(key)) {
          neededKeys.add(key);
          if (!slots.has(key)) {
            slots.set(
              key,
              bindSlot({
                client,
                document,
                target: ref,
                fragmentOptions: options,
                onChange: bump,
              }),
            );
          }
        }
      }

      for (const [key, slot] of Array.from(slots.entries())) {
        if (!neededKeys.has(key)) {
          slot.dispose();
          slots.delete(key);
        }
      }

      positions = nextPositions;
      inputPending = nextInputPending;
    } finally {
      reconciling = false;
      version.value += 1;
    }
  }

  const stopReferences = watch(() => toValue(references), reconcile, {
    immediate: true,
    flush: 'pre',
  });

  const stopClear = client.cache.onDataCleared(() => {
    if (refetchState.kind === 'refetching') {
      transitionRefetch({ kind: 'idle' });
    }
    refetchErrors = null;
    for (const slot of slots.values()) {
      slot.cancelRecovery();
    }
    bump();
  });

  registerScopeDisposal(client, 'useFragments', () => {
    stopReferences();
    stopClear();
    transitionRefetch({ kind: 'disposed' });
    for (const slot of slots.values()) {
      slot.dispose();
    }
    slots.clear();
    positions = [];
    refetchErrors = null;
  });

  const data = computed<readonly (TData | null)[]>(() => {
    trackVersion();
    if (positions.length === 0) {
      previousData = EMPTY_FRAGMENTS;
      return EMPTY_FRAGMENTS;
    }
    let same = previousData.length === positions.length;
    const next: (TData | null)[] = Array.from({ length: positions.length }, () => null);
    for (let index = 0; index < positions.length; index += 1) {
      const key = positions[index] ?? null;
      const value = key === null ? null : (slots.get(key)?.result?.data ?? null);
      next[index] = value;
      if (same && !Object.is(previousData[index], value)) {
        same = false;
      }
    }
    if (same) {
      return previousData;
    }
    previousData = Object.freeze(next);
    return previousData;
  });

  const pending = computed<boolean>(() => {
    trackVersion();
    if (refetchState.kind === 'refetching' || inputPending) {
      return true;
    }
    for (const slot of slots.values()) {
      if (slot.recovering || slot.status.pending) {
        return true;
      }
      const value = slot.result?.data;
      if (value !== null && value !== undefined && isPending(value)) {
        return true;
      }
    }
    return false;
  });

  const partial = computed<boolean>(() => {
    trackVersion();
    for (const slot of slots.values()) {
      if (slot.result?.partial === true) {
        return true;
      }
    }
    return false;
  });

  const errors = computed<readonly GraphQLResponseError[] | null>(() => {
    trackVersion();
    let combined: readonly GraphQLResponseError[] | null = refetchErrors;
    for (const slot of slots.values()) {
      combined = mergeFragmentErrors(combined, slot.status.errors);
      combined = mergeFragmentErrors(combined, slot.recoveryErrors);
    }
    return combined;
  });

  async function refetch(): Promise<void> {
    if (refetchState.kind === 'disposed') {
      return;
    }
    if (
      document.refetchArtifact === undefined &&
      document.loadRefetchArtifact === undefined &&
      document.refetchTarget === undefined
    ) {
      if (DEV) {
        warnOnce(
          `fragment-refetch:${artifact.name}`,
          `useFragments(${artifact.name}) has no refetch companion artifact: make the ` +
            'fragment target implement Node or configure types.<Type>.resolveQuery, and regenerate.',
        );
      }
      return;
    }
    const uniqueTargets: FragmentReference[] = [];
    const seen = new Set<string>();
    for (const slot of slots.values()) {
      if (isPending(slot.target)) {
        continue;
      }
      const key = `${slot.target.parent}\0${stableStringify(slot.target.variables)}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueTargets.push(slot.target);
      }
    }
    if (uniqueTargets.length === 0) {
      return;
    }

    const controller = new AbortController();
    const generation = ++refetchGeneration;
    const epoch = client.cache.dataEpoch;
    transitionRefetch({ kind: 'refetching', generation, controller });
    refetchErrors = null;
    for (const slot of slots.values()) {
      slot.cancelRecovery();
    }
    bump();

    try {
      const settled = await Promise.all(
        uniqueTargets.map((target) =>
          client.fetchMissingFields(document, target, {
            signal: controller.signal,
            force: true,
          }),
        ),
      );
      if (!isCurrentRefetch(generation, controller, epoch)) {
        return;
      }
      let merged: readonly GraphQLResponseError[] | null = null;
      for (const list of settled) {
        if (list.length > 0) {
          merged = mergeFragmentErrors(merged, list);
        }
      }
      refetchErrors = merged;
      refetchState = { kind: 'idle' };
      bump();
    } catch (error) {
      if (!isCurrentRefetch(generation, controller, epoch)) {
        return;
      }
      refetchErrors = normalizeRefetchErrors(error);
      refetchState = { kind: 'idle' };
      bump();
    }
  }

  return {
    data,
    pending,
    partial,
    errors,
    refetch,
  };
}
