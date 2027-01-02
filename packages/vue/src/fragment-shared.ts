/**
 * Shared internal fragment subscription, recovery, spread inspection, and disposal helpers backing
 * `fragment.ts`, `fragment-refetchable.ts`, and `fragment-paginated.ts`.
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowRef,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';
import {
  MissingFragmentSpreadError,
  fragmentKey,
  isClientDeferredReference,
  isFragmentRef,
  isLoaded,
  isPending,
  resolveRefetchArtifact,
  type Artifact,
  type ArtifactData,
  type ArtifactKey,
  type Client,
  type DeferredState,
  type FragmentDeferredSnapshot,
  type FragmentReference,
  type FragmentStatus,
  type GraphQLResponseError,
  type QueryResult,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';
import { isRecord, sameVariables, stableStringify, type DeferredRetryTarget } from './keys.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** Options accepted by {@link useFragment}. */
export interface UseFragmentOptions {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client;
  /**
   * Automatically fetch missing fields via the fragment's refetch companion when cached data is
   * partial. Defaults to `client.config.fetchMissing` (`false` in both development and production;
   * always active for client-mode `@defer` spreads).
   */
  readonly fetchMissing?: boolean;
}

/** The reactive fragment handle: the fragment's own data, pending state, and settled errors. */
export interface FragmentHandle<TData> {
  /** The fragment's masked selection, or `null` when incomplete or not spread. */
  readonly data: ComputedRef<TData | null>;
  /** `true` while an active request covers this fragment, recovery is running, or a loading frame is shown. */
  readonly pending: ComputedRef<boolean>;
  /**
   * Some of the fragment's fields are absent from the cache (§5.4).
   */
  readonly partial: ComputedRef<boolean>;
  /** GraphQL or transport errors from the request that should have supplied this fragment's fields, or `null`. */
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  /** Per-occurrence deferred status map for `@defer` spreads inside this fragment (`<Deferred :result="handle" label="..." />`). */
  readonly deferred: ComputedRef<DeferredState>;
  /** `true` while any `@defer` spread inside this fragment is still streaming or fetching. */
  readonly hasNext: ComputedRef<boolean>;
  /**
   * Re-fetches the current fragment record from the server via its refetch companion
   * (`<Fragment>_Refetch_Query` or `@refetchable(queryName:)`), clearing any prior recovery error.
   */
  refetch(): Promise<void>;
}

/**
 * The fragment handle returned by {@link useFragment}: usable synchronously (`const { data } =
 * useFragment(...)`) or awaited inside `<Suspense>` (`const { data } = await useFragment(...)`) to
 * wait for any in-flight missing-field recovery.
 */
export type ThenableFragmentHandle<TData> = FragmentHandle<TData> &
  PromiseLike<FragmentHandle<TData>>;

/** Explicit refetch lifecycle state shared by fragment composables. */
export type RefetchMachineState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'refetching';
      readonly generation: number;
      readonly controller: AbortController;
    }
  | { readonly kind: 'disposed' };

type SlotRecoveryState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'recovering'; readonly generation: number }
  | { readonly kind: 'failed'; readonly errors: readonly GraphQLResponseError[] }
  | { readonly kind: 'disposed' };

/** One deduplicated fragment target bound to cache, status, and missing-field recovery. */
export interface FragmentSlot<TData> {
  readonly target: FragmentReference;
  result: QueryResult<TData> | null;
  status: FragmentStatus;
  recoveryErrors: readonly GraphQLResponseError[] | null;
  recovering: boolean;
  recovery: Promise<void>;
  refresh(): void;
  cancelRecovery(): void;
  dispose(): void;
}

/** Shared subscription core returned by {@link createFragmentCore}. */
export interface FragmentSubscriptionCore<TData> {
  readonly client: ReturnType<typeof useClientFor>;
  readonly data: ComputedRef<TData | null>;
  readonly pending: ComputedRef<boolean>;
  readonly partial: ComputedRef<boolean>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  readonly deferred: ComputedRef<DeferredState>;
  readonly hasNext: ComputedRef<boolean>;
  readonly bindTarget: (target: FragmentReference) => void;
  readonly refreshTarget: (target: FragmentReference) => void;
  readonly detach: () => void;
  readonly clear: () => void;
  readonly activeRef: () => FragmentReference | null;
  readonly recoveryPromise: () => Promise<void>;
  readonly refetchCurrent: () => Promise<void>;
  readonly retryTarget: DeferredRetryTarget | undefined;
  readonly abortDeferredRetries: () => void;
}

const IDLE_FRAGMENT_STATUS: FragmentStatus = /* @__PURE__ */ Object.freeze({
  pending: false,
  errors: null,
});

const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = /* @__PURE__ */ Object.freeze({
  deferred: /* @__PURE__ */ Object.freeze({}),
  hasNext: false,
  errors: null,
});

/** Reads the ` $fragments` entry a masked parent carries for one fragment (§3.2, D3). */
export function spreadOf(value: unknown, name: string): FragmentReference | null {
  if (!isRecord(value)) {
    return null;
  }
  const marker = value[fragmentKey];
  if (!isRecord(marker)) {
    return null;
  }
  const entry = marker[name];
  return isFragmentRef(entry) ? entry : null;
}

/**
 * `true` when the parent spread the fragment but its `@include`/`@skip` excluded it under the
 * parent's variables: the entry is there with the value `undefined` (§7.6).
 */
function excludedSpread(value: unknown, name: string): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const marker = value[fragmentKey];
  return isRecord(marker) && Object.hasOwn(marker, name) && marker[name] === undefined;
}

function sameDeferredOccurrence(
  left: FragmentReference['deferredOccurrence'],
  right: FragmentReference['deferredOccurrence'],
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.requestId === right.requestId &&
      left.path.length === right.path.length &&
      left.path.every((step, index) => step === right.path[index]))
  );
}

/** `true` when two references address the same record, variables, and deferred occurrence. */
export function sameReference(left: FragmentReference, right: FragmentReference): boolean {
  return (
    left.parent === right.parent &&
    sameVariables(left.variables, right.variables) &&
    sameDeferredOccurrence(left.deferredOccurrence, right.deferredOccurrence)
  );
}

/** A parent record id for the diagnostic, or `unknown` when the value carries none. */
function parentOf(value: unknown): string {
  if (isRecord(value) && typeof value['id'] === 'string') {
    return value['id'];
  }
  if (isRecord(value) && typeof value['id'] === 'number') {
    return String(value['id']);
  }
  return 'unknown';
}

/** Merges optional GraphQL error arrays, deduplicating by `(path, message)`. */
export function mergeFragmentErrors(
  ...lists: readonly (readonly GraphQLResponseError[] | null)[]
): readonly GraphQLResponseError[] | null {
  let merged: GraphQLResponseError[] | null = null;
  let seen: Set<string> | null = null;
  for (const list of lists) {
    if (list === null || list.length === 0) {
      continue;
    }
    merged ??= [];
    seen ??= new Set();
    for (const error of list) {
      const key = `${JSON.stringify(error.path ?? [])}\0${error.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(error);
      }
    }
  }
  return merged;
}

/** Normalizes a thrown rejection into a non-empty list of GraphQL response errors. */
export function normalizeRefetchErrors(error: unknown): readonly GraphQLResponseError[] {
  if (Array.isArray(error)) {
    const valid = error.filter(
      (entry): entry is GraphQLResponseError =>
        isRecord(entry) && typeof entry['message'] === 'string',
    );
    if (valid.length > 0) {
      return valid;
    }
  }
  const message =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error['message'] === 'string'
        ? error['message']
        : String(error);
  return [{ message }];
}

function shouldFetchMissingFor(
  client: Client,
  document: Artifact<'fragment'>,
  target: FragmentReference,
  options: UseFragmentOptions | undefined,
): boolean {
  if (
    document.refetchArtifact === undefined &&
    document.loadRefetchArtifact === undefined &&
    document.refetchTarget === undefined
  ) {
    return false;
  }
  if (options?.fetchMissing !== undefined) {
    return options.fetchMissing;
  }
  if (isClientDeferredReference(target)) {
    return true;
  }
  return client.config.fetchMissing;
}

function isOptimisticallyBlocked(client: Client, parent: string): boolean {
  const storage = client.cache.storage;
  if (!storage.hasOptimisticOverlay(parent)) {
    return false;
  }
  if (!storage.hasRecord(parent, storage.baseLayer())) {
    return true;
  }
  return storage.layers.some((layer) => layer.optimistic && layer.deleted.has(parent));
}

/** Stable deduplication key for a fragment slot target. */
export function slotKeyOf(target: FragmentReference, hash: string): string {
  const occ = target.deferredOccurrence;
  const occKey = occ === undefined ? '' : `${occ.requestId}:${JSON.stringify(occ.path)}`;
  const clientDefer = isClientDeferredReference(target) ? '1' : '0';
  return `${target.parent}\0${hash}\0${stableStringify(target.variables)}\0${occKey}\0${clientDefer}`;
}

/** Emits a dev-only once-per-fragment warning when a loaded parent lacks the fragment spread. */
export function warnMissingSpread(
  composableName: string,
  artifactName: string,
  incoming: unknown,
): void {
  if (!DEV) {
    return;
  }
  if (
    incoming !== null &&
    incoming !== undefined &&
    !isPending(incoming) &&
    isLoaded(incoming) &&
    !excludedSpread(incoming, artifactName)
  ) {
    const error = new MissingFragmentSpreadError(
      `${composableName}(${artifactName}) was handed a parent without a \`${artifactName}\` spread; ` +
        'add `...' +
        artifactName +
        '` to the parent document or guard the prop with `isLoaded`',
      artifactName,
      parentOf(incoming),
    );
    warnOnce(`missing-spread:${artifactName}`, `${error.message} (${error.code})`);
  }
}

/** Binds disposal to the active Vue effect scope, or retains it on the client when detached. */
export function registerScopeDisposal(
  client: Client,
  composableName: string,
  dispose: () => void,
): void {
  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    if (DEV) {
      warnOnce(
        'detached-use',
        `${composableName}() was called outside a component scope (a plain function, a test or a route loader); ` +
          'the subscription is retained by the client and disposed with it (D6, §8.10).',
      );
    }
  }
}

/**
 * Binds one deduplicated fragment target to the cache subscription, fragment status tracker, and
 * tick-coalesced missing-field recovery. Skips duplicate eager `readFragment` when the client's
 * `subscribeFragment` delivers synchronously (as the real `Client` does).
 */
export function bindSlot<TData, TKey>(options: {
  readonly client: Client;
  readonly document: Artifact<'fragment', TData, unknown, TKey>;
  readonly target: FragmentReference;
  readonly fragmentOptions: UseFragmentOptions | undefined;
  readonly onChange: () => void;
  readonly onResult?: (value: QueryResult<TData>) => void;
}): FragmentSlot<TData> {
  const { client, document, target, fragmentOptions, onChange, onResult } = options;
  let recoveryState: SlotRecoveryState = { kind: 'idle' };
  let initializing = true;
  let recoveryGeneration = 0;

  const slot: FragmentSlot<TData> = {
    target,
    result: null,
    status: client.fragmentStatus(document.name, target),
    recoveryErrors: null,
    recovering: false,
    recovery: Promise.resolve(),
    refresh,
    cancelRecovery,
    dispose,
  };

  function transitionRecovery(next: SlotRecoveryState): void {
    recoveryState = next;
    slot.recovering = next.kind === 'recovering';
    slot.recoveryErrors = next.kind === 'failed' ? next.errors : null;
  }

  function isCurrentRecovery(generation: number): boolean {
    return recoveryState.kind === 'recovering' && recoveryState.generation === generation;
  }

  function triggerRecovery(): void {
    if (
      recoveryState.kind !== 'idle' ||
      slot.result?.partial !== true ||
      !shouldFetchMissingFor(client, document, target, fragmentOptions) ||
      slot.status.pending ||
      slot.status.errors !== null ||
      isOptimisticallyBlocked(client, target.parent)
    ) {
      return;
    }
    const generation = ++recoveryGeneration;
    transitionRecovery({ kind: 'recovering', generation });
    if (!initializing) {
      onChange();
    }
    slot.recovery = client
      .fetchMissingFields(document, target)
      .then(
        (errors) => errors,
        (error: unknown) => normalizeRefetchErrors(error),
      )
      .then((errors) => {
        if (!isCurrentRecovery(generation)) {
          return undefined;
        }
        transitionRecovery(errors.length > 0 ? { kind: 'failed', errors } : { kind: 'idle' });
        onChange();
        return undefined;
      });
  }

  function refresh(): void {
    if (recoveryState.kind === 'disposed') {
      return;
    }
    slot.result = client.readFragment<TData, TKey>(document, target);
    onChange();
  }

  function cancelRecovery(): void {
    if (recoveryState.kind === 'disposed') {
      return;
    }
    recoveryGeneration += 1;
    transitionRecovery({ kind: 'idle' });
  }

  const unsubscribeStatus = client.subscribeFragmentStatus(document.name, target, (next) => {
    if (recoveryState.kind === 'disposed') {
      return;
    }
    slot.status = next;
    if (!next.pending && next.errors === null && recoveryState.kind === 'failed') {
      transitionRecovery({ kind: 'idle' });
    }
    onChange();
    if (
      !next.pending &&
      next.errors === null &&
      slot.result?.partial === true &&
      recoveryState.kind === 'idle'
    ) {
      triggerRecovery();
    }
  });

  let receivedSync = false;
  const unsubscribe = client.subscribeFragment<TData, TKey>(document, target, (value) => {
    if (recoveryState.kind === 'disposed') {
      return;
    }
    receivedSync = true;
    slot.result = value;
    if (!value.partial && recoveryState.kind === 'failed') {
      transitionRecovery({ kind: 'idle' });
    }
    if (!initializing) {
      onResult?.(value);
      onChange();
      if (value.partial && recoveryState.kind === 'idle') {
        triggerRecovery();
      }
    }
  });

  if (!receivedSync) {
    slot.result = client.readFragment<TData, TKey>(document, target);
  }

  triggerRecovery();
  initializing = false;

  function dispose(): void {
    if (recoveryState.kind === 'disposed') {
      return;
    }
    recoveryGeneration += 1;
    transitionRecovery({ kind: 'disposed' });
    unsubscribe();
    unsubscribeStatus();
    slot.status = IDLE_FRAGMENT_STATUS;
    slot.recovery = Promise.resolve();
  }

  return slot;
}

interface SlotView<TData> {
  readonly result: QueryResult<TData> | null;
  readonly status: FragmentStatus;
  readonly recoveryErrors: readonly GraphQLResponseError[] | null;
  readonly recovering: boolean;
}

const IDLE_SLOT_VIEW: SlotView<never> = /* @__PURE__ */ Object.freeze({
  result: null,
  status: IDLE_FRAGMENT_STATUS,
  recoveryErrors: null,
  recovering: false,
});

/**
 * Shared fragment subscription, missing-field recovery, spread diagnostic, and scope-disposal
 * machinery backing `useFragment` and `useRefetchableFragment`.
 */
export function createFragmentCore<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options: UseFragmentOptions | undefined,
  composableName: string,
  extraPending?: ShallowRef<boolean>,
): FragmentSubscriptionCore<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useClientFor(artifact, options?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const slotView = shallowRef<SlotView<TData>>(IDLE_SLOT_VIEW);
  const deferredSnapshot = shallowRef<FragmentDeferredSnapshot>(IDLE_FRAGMENT_DEFERRED);
  const refetchState = shallowRef<RefetchMachineState>({ kind: 'idle' });
  const manualRefetchErrors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  let activeSlot: FragmentSlot<TData> | null = null;
  let unsubscribeDeferred: (() => void) | null = null;
  let refetchGeneration = 0;

  const hasDeferred = artifact.deferred !== undefined && artifact.deferred.length > 0;
  const retryTarget: DeferredRetryTarget | undefined = hasDeferred
    ? {
        kind: 'fragment',
        client,
        artifact,
        canCheck: (label: string) =>
          slotView.value.result !== null && deferredSnapshot.value.deferred[label] !== undefined,
        activeRef: () => activeSlot?.target ?? null,
      }
    : undefined;

  function transitionRefetch(next: RefetchMachineState): void {
    const current = refetchState.value;
    if (current.kind === 'refetching') {
      current.controller.abort();
    }
    refetchState.value = next;
  }

  function isCurrentRefetch(generation: number, controller: AbortController): boolean {
    const current = refetchState.value;
    return (
      current.kind === 'refetching' &&
      current.generation === generation &&
      current.controller === controller &&
      !controller.signal.aborted
    );
  }

  function abortDeferredRetries(): void {
    retryTarget?.onReset?.();
  }

  function syncFromSlot(): void {
    if (activeSlot === null) {
      return;
    }
    slotView.value = {
      result: activeSlot.result,
      status: activeSlot.status,
      recoveryErrors: activeSlot.recoveryErrors,
      recovering: activeSlot.recovering,
    };
  }

  function detach(): void {
    activeSlot?.dispose();
    activeSlot = null;
    unsubscribeDeferred?.();
    unsubscribeDeferred = null;
    refetchGeneration += 1;
    transitionRefetch({ kind: 'idle' });
    abortDeferredRetries();
    manualRefetchErrors.value = null;
    slotView.value = { ...IDLE_SLOT_VIEW, result: slotView.value.result };
    deferredSnapshot.value = IDLE_FRAGMENT_DEFERRED;
  }

  function syncDeferred(target: FragmentReference): void {
    deferredSnapshot.value = hasDeferred
      ? client.fragmentDeferredState(artifact, target)
      : IDLE_FRAGMENT_DEFERRED;
  }

  function bindTarget(target: FragmentReference): void {
    detach();
    syncDeferred(target);
    unsubscribeDeferred = hasDeferred
      ? client.subscribeFragmentDeferred(artifact, target, (next) => {
          deferredSnapshot.value = next;
        })
      : null;
    activeSlot = bindSlot({
      client,
      document,
      target,
      fragmentOptions: options,
      onChange: syncFromSlot,
      onResult: () => {
        if (activeSlot !== null && hasDeferred) {
          syncDeferred(activeSlot.target);
        }
      },
    });
    syncFromSlot();
    if (artifact.deferred?.some((spec) => spec.client === true) === true) {
      void client.fetchFragmentDeferred(artifact, target).catch(() => undefined);
    }
  }

  function refreshTarget(target: FragmentReference): void {
    if (activeSlot !== null && sameReference(activeSlot.target, target)) {
      activeSlot.refresh();
    } else {
      slotView.value = {
        ...slotView.value,
        result: client.readFragment<TData, ArtifactKey<A>>(document, target),
      };
    }
    syncDeferred(target);
  }

  function clear(): void {
    detach();
    slotView.value = IDLE_SLOT_VIEW;
  }

  const data = computed(() => slotView.value.result?.data ?? null);
  const pending = computed(() => {
    const view = slotView.value;
    if (
      extraPending?.value === true ||
      refetchState.value.kind === 'refetching' ||
      view.recovering ||
      view.status.pending
    ) {
      return true;
    }
    const value = toValue(reference);
    if (value !== null && value !== undefined && (isPending(value) || !isLoaded(value))) {
      return true;
    }
    return data.value !== null && isPending(data.value);
  });
  const partial = computed(() => slotView.value.result?.partial ?? false);
  const deferred = computed(() => deferredSnapshot.value.deferred);
  const hasNext = computed(() => deferredSnapshot.value.hasNext);
  const errors = computed<readonly GraphQLResponseError[] | null>(() =>
    mergeFragmentErrors(
      slotView.value.status.errors,
      deferredSnapshot.value.errors,
      slotView.value.recoveryErrors,
      manualRefetchErrors.value,
    ),
  );

  async function refetchCurrent(): Promise<void> {
    const slot = activeSlot;
    if (slot === null) {
      return;
    }
    const target = slot.target;
    if (document.refetchArtifact === undefined && document.loadRefetchArtifact === undefined) {
      if (DEV) {
        warnOnce(
          `fragment-refetch:${artifact.name}`,
          `${composableName}(${artifact.name}) has no refetch companion artifact: make the ` +
            'fragment target implement Node or configure types.<Type>.resolveQuery, and regenerate.',
        );
      }
      return;
    }
    abortDeferredRetries();
    const controller = new AbortController();
    const generation = ++refetchGeneration;
    transitionRefetch({ kind: 'refetching', generation, controller });
    manualRefetchErrors.value = null;
    slot.cancelRecovery();
    syncFromSlot();
    try {
      const companion = document.refetchArtifact ?? (await resolveRefetchArtifact(document));
      if (!isCurrentRefetch(generation, controller) || activeSlot !== slot) {
        return;
      }
      if (companion !== undefined) {
        const outcome = await client.refetchFragment(
          companion,
          target,
          {},
          {
            policy: 'NetworkOnly',
            signal: controller.signal,
          },
        );
        if (!isCurrentRefetch(generation, controller)) {
          return;
        }
        if (outcome.errors !== null && outcome.errors.length > 0) {
          manualRefetchErrors.value = outcome.errors;
        }
        if (activeSlot !== null) {
          refreshTarget(activeSlot.target);
        }
      }
    } catch (error) {
      if (!isCurrentRefetch(generation, controller)) {
        return;
      }
      manualRefetchErrors.value = normalizeRefetchErrors(error);
    }
    refetchState.value = { kind: 'idle' };
  }

  return {
    client,
    data,
    pending,
    partial,
    errors,
    deferred,
    hasNext,
    bindTarget,
    refreshTarget,
    detach,
    clear,
    activeRef: () => activeSlot?.target ?? null,
    recoveryPromise: () => activeSlot?.recovery ?? Promise.resolve(),
    refetchCurrent,
    retryTarget,
    abortDeferredRetries,
  };
}
