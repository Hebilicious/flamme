/**
 * `useFragment` and `usePaginatedFragment` (§8.3, §8.4, D3).
 *
 * The parent hands the child its own masked object, or the value of an aliased spread
 * (`...F(…) @as(name: "x")`, §7.15); the child reads ``reference[' $fragments'][<Name>]`` and
 * subscribes at **fragment** granularity, keyed on the parent record, the fragment's own hash and
 * the arguments the parent bound. The read is synchronous at setup, which is what makes SSR and
 * hydration one pass, and the reference is watched so a different record (or different fragment
 * arguments) re-reads and re-registers. A spread its `@include`/`@skip` excluded hands the child an
 * `undefined` entry: `data` is `null` and nothing is subscribed (§7.6).
 *
 * A fragment that owns a `@paginate` field gets the page surface on top of that read: the compiler
 * emits a companion document (`<FragmentName>_Pagination_Query`) on
 * `artifact.paginationArtifact`, and `Client.fetchFragmentPage` lands a page on the **owner** record.
 * The new edges therefore arrive through `useFragment`'s own subscription, and the handle here never
 * owns a store (§6.8).
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';
import {
  MissingFragmentSpreadError,
  extractPageInfo,
  fragmentKey,
  isClientDeferredReference,
  isFragmentRef,
  isLoaded,
  isPending,
  type Artifact,
  type ArtifactData,
  type ArtifactInput,
  type ArtifactKey,
  type CachePolicy,
  type DeferredState,
  type FragmentDeferredSnapshot,
  type FragmentReference,
  type FragmentStatus,
  type GraphQLResponseError,
  type PageInfo,
  type QueryResult,
  type Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { DEFERRED_RETRY_CONTROL, type DeferredRetryControl } from './deferred.js';
import { warnOnce } from './dev.js';
import { isRecord, sameVariables } from './keys.js';

/** Options accepted by {@link useFragment}. */
export interface UseFragmentOptions {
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

/** Reads the ` $fragments` entry a masked parent carries for one fragment (§3.2, D3). */
function spreadOf(value: unknown, name: string): FragmentReference | null {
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
 * parent's variables: the entry is there with the value `undefined` (§7.6). That is not a missing
 * spread, so nothing is read, nothing is subscribed and nothing is reported.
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
  if (left === right) {
    return true;
  }
  if (left === undefined || right === undefined) {
    return false;
  }
  if (left.requestId !== right.requestId || left.path.length !== right.path.length) {
    return false;
  }
  return left.path.every((step, index) => step === right.path[index]);
}

/** `true` when two references address the same record, variables, and deferred occurrence. */
function sameReference(left: FragmentReference, right: FragmentReference): boolean {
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

interface FragmentSubscriptionCore<TData> {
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
  readonly warnIfMissingSpread: (incoming: unknown) => void;
  readonly registerDisposal: (dispose: () => void) => void;
  readonly activeRef: () => FragmentReference | null;
  readonly recoveryPromise: () => Promise<void>;
  readonly refetchCurrent: () => Promise<void>;
  readonly deferredRetryControl: DeferredRetryControl;
  readonly abortDeferredRetries: () => void;
}

const IDLE_FRAGMENT_STATUS: FragmentStatus = Object.freeze({ pending: false, errors: null });
const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = Object.freeze({
  deferred: Object.freeze({}),
  hasNext: false,
  errors: null,
});

function hasClientDeferredSpreads(artifact: Artifact<'fragment'>): boolean {
  return artifact.deferred?.some((spec) => spec.client === true) === true;
}

function mergeFragmentErrors(
  primary: readonly GraphQLResponseError[] | null,
  secondary: readonly GraphQLResponseError[] | null,
): readonly GraphQLResponseError[] | null {
  if (
    (primary === null || primary.length === 0) &&
    (secondary === null || secondary.length === 0)
  ) {
    return null;
  }
  const merged: GraphQLResponseError[] = [];
  const seen = new Set<string>();
  for (const list of [primary, secondary]) {
    if (list === null) {
      continue;
    }
    for (const error of list) {
      const key = `${JSON.stringify(error.path ?? [])}\0${error.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(error);
      }
    }
  }
  return merged.length === 0 ? null : merged;
}

/**
 * Shared fragment subscription, missing-field recovery, spread diagnostic, and scope-disposal
 * machinery backing both {@link useFragment} and {@link useRefetchableFragment}.
 */
function createFragmentCore<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options: UseFragmentOptions | undefined,
  composableName: string,
  extraPending?: ShallowRef<boolean>,
): FragmentSubscriptionCore<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useClientFor(artifact);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const result = shallowRef<QueryResult<TData> | null>(null);
  const status = shallowRef<FragmentStatus>(IDLE_FRAGMENT_STATUS);
  const deferredSnapshot = shallowRef<FragmentDeferredSnapshot>(IDLE_FRAGMENT_DEFERRED);
  const recoveryErrors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const recovering = shallowRef(false);
  let active: FragmentReference | null = null;
  let unsubscribe: (() => void) | null = null;
  let unsubscribeStatus: (() => void) | null = null;
  let unsubscribeDeferred: (() => void) | null = null;
  let recovery: Promise<void> = Promise.resolve();
  let recoveryGeneration = 0;
  let refetchController: AbortController | null = null;
  const deferredRetryControllers = new Map<string, AbortController>();

  function abortDeferredRetries(): void {
    for (const controller of deferredRetryControllers.values()) {
      controller.abort();
    }
    deferredRetryControllers.clear();
  }

  function shouldFetchMissing(target: FragmentReference): boolean {
    if (document.refetchArtifact === undefined && document.refetchTarget === undefined) {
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

  function hasOptimisticOverlayForTarget(target: FragmentReference): boolean {
    const storage = client.cache.storage;
    if (!storage.hasOptimisticOverlay(target.parent)) {
      return false;
    }
    if (!storage.hasRecord(target.parent, storage.baseLayer())) {
      return true;
    }
    return storage.layers.some((layer) => layer.optimistic && layer.deleted.has(target.parent));
  }

  function triggerMissingRecovery(target: FragmentReference, read: QueryResult<TData>): void {
    if (!read.partial || !shouldFetchMissing(target)) {
      return;
    }
    if (
      status.value.pending ||
      status.value.errors !== null ||
      recoveryErrors.value !== null ||
      hasOptimisticOverlayForTarget(target)
    ) {
      return;
    }
    const generation = ++recoveryGeneration;
    recovering.value = true;
    recoveryErrors.value = null;
    const settled = client
      .fetchMissingFields(document, target)
      .then((errors) => {
        if (generation === recoveryGeneration && errors.length > 0) {
          recoveryErrors.value = errors;
        }
        return undefined;
      })
      .catch((error: unknown) => {
        if (generation === recoveryGeneration) {
          recoveryErrors.value = normalizeRefetchErrors(error);
        }
      })
      .finally(() => {
        if (generation === recoveryGeneration) {
          recovering.value = false;
        }
      });
    recovery = settled;
  }

  function detach(): void {
    unsubscribe?.();
    unsubscribe = null;
    unsubscribeStatus?.();
    unsubscribeStatus = null;
    unsubscribeDeferred?.();
    unsubscribeDeferred = null;
    active = null;
    refetchController?.abort();
    refetchController = null;
    abortDeferredRetries();
    recoveryGeneration += 1;
    recovering.value = false;
    recoveryErrors.value = null;
    status.value = IDLE_FRAGMENT_STATUS;
    deferredSnapshot.value = IDLE_FRAGMENT_DEFERRED;
    recovery = Promise.resolve();
  }

  function bindTarget(target: FragmentReference): void {
    detach();
    active = target;
    const hasDeferred = artifact.deferred !== undefined && artifact.deferred.length > 0;
    const initial = client.readFragment<TData, ArtifactKey<A>>(document, target);
    result.value = initial;
    status.value = client.fragmentStatus(artifact.name, target);
    deferredSnapshot.value = hasDeferred
      ? client.fragmentDeferredState(artifact, target)
      : IDLE_FRAGMENT_DEFERRED;
    unsubscribeStatus = client.subscribeFragmentStatus(artifact.name, target, (next) => {
      status.value = next;
      if (!next.pending && next.errors === null) {
        recoveryErrors.value = null;
      }
      if (
        !next.pending &&
        next.errors === null &&
        active !== null &&
        result.value?.partial === true &&
        !recovering.value
      ) {
        triggerMissingRecovery(active, result.value);
      }
    });
    unsubscribeDeferred = hasDeferred
      ? client.subscribeFragmentDeferred(artifact, target, (next) => {
          deferredSnapshot.value = next;
        })
      : null;
    triggerMissingRecovery(target, initial);
    if (hasClientDeferredSpreads(artifact)) {
      void client.fetchFragmentDeferred(artifact, target).catch(() => undefined);
    }
    unsubscribe = client.subscribeFragment<TData, ArtifactKey<A>>(document, target, (value) => {
      result.value = value;
      if (active !== null && hasDeferred) {
        deferredSnapshot.value = client.fragmentDeferredState(artifact, active);
      }
      if (!value.partial) {
        recoveryErrors.value = null;
      }
      if (active !== null && value.partial && !recovering.value) {
        triggerMissingRecovery(active, value);
      }
    });
  }

  function refreshTarget(target: FragmentReference): void {
    result.value = client.readFragment<TData, ArtifactKey<A>>(document, target);
    deferredSnapshot.value =
      artifact.deferred !== undefined && artifact.deferred.length > 0
        ? client.fragmentDeferredState(artifact, target)
        : IDLE_FRAGMENT_DEFERRED;
  }

  function clear(): void {
    detach();
    result.value = null;
  }

  function warnIfMissingSpread(incoming: unknown): void {
    if (incoming !== null && incoming !== undefined && !excludedSpread(incoming, artifact.name)) {
      const error = new MissingFragmentSpreadError(
        `${composableName}(${artifact.name}) was handed a parent without a \`${artifact.name}\` spread; ` +
          'add `...' +
          artifact.name +
          '` to the parent document or guard the prop with `isLoaded`',
        artifact.name,
        parentOf(incoming),
      );
      warnOnce(`missing-spread:${artifact.name}`, `${error.message} (${error.code})`);
    }
  }

  function registerDisposal(dispose: () => void): void {
    if (getCurrentScope()) {
      onScopeDispose(dispose);
    } else {
      client.retain({ dispose });
      warnOnce(
        'detached-use',
        `${composableName}() was called outside a component scope (a plain function, a test or a route loader); ` +
          'the subscription is retained by the client and disposed with it (D6, §8.10).',
      );
    }
  }

  const data = computed(() => result.value?.data ?? null);
  const pending = computed(() => {
    if (extraPending?.value === true || recovering.value || status.value.pending) {
      return true;
    }
    const value = toValue(reference);
    if (value !== null && value !== undefined && (isPending(value) || !isLoaded(value))) {
      return true;
    }
    return data.value !== null && isPending(data.value);
  });
  const partial = computed(() => result.value?.partial ?? false);
  const deferred = computed(() => deferredSnapshot.value.deferred);
  const hasNext = computed(() => deferredSnapshot.value.hasNext);
  const errors = computed<readonly GraphQLResponseError[] | null>(() =>
    mergeFragmentErrors(
      mergeFragmentErrors(status.value.errors, deferredSnapshot.value.errors),
      recoveryErrors.value,
    ),
  );

  async function refetchCurrent(): Promise<void> {
    const target = active;
    if (target === null) {
      return;
    }
    const companion = document.refetchArtifact;
    if (companion === undefined) {
      warnOnce(
        `fragment-refetch:${artifact.name}`,
        `${composableName}(${artifact.name}) has no refetch companion artifact: make the ` +
          'fragment target implement Node or configure types.<Type>.resolveQuery, and regenerate.',
      );
      return;
    }
    refetchController?.abort();
    abortDeferredRetries();
    const controller = new AbortController();
    refetchController = controller;
    const generation = ++recoveryGeneration;
    recovering.value = true;
    recoveryErrors.value = null;
    try {
      const outcome = await client.refetchFragment(
        companion,
        target,
        {},
        {
          policy: 'NetworkOnly',
          signal: controller.signal,
        },
      );
      if (generation !== recoveryGeneration || controller.signal.aborted) {
        return;
      }
      if (outcome.errors !== null && outcome.errors.length > 0) {
        recoveryErrors.value = outcome.errors;
      }
      if (active !== null) {
        refreshTarget(active);
      }
    } catch (error) {
      if (generation !== recoveryGeneration || controller.signal.aborted) {
        return;
      }
      recoveryErrors.value = normalizeRefetchErrors(error);
    } finally {
      if (refetchController === controller) {
        refetchController = null;
      }
      if (generation === recoveryGeneration) {
        recovering.value = false;
      }
    }
  }

  const deferredRetryControl: DeferredRetryControl = {
    canRetry(label: string): boolean {
      const snapshot = deferredSnapshot.value;
      const current = result.value;
      if (current === null || active === null || snapshot.deferred[label] === undefined) {
        return false;
      }
      return client.canRetryFragmentDeferred(artifact, active, label);
    },
    async retry(label: string): Promise<void> {
      const target = active;
      if (target === null || !client.canRetryFragmentDeferred(artifact, target, label)) {
        return;
      }
      deferredRetryControllers.get(label)?.abort();
      const controller = new AbortController();
      deferredRetryControllers.set(label, controller);
      try {
        await client.retryFragmentDeferred(artifact, target, label, {
          signal: controller.signal,
        });
      } finally {
        if (deferredRetryControllers.get(label) === controller) {
          deferredRetryControllers.delete(label);
        }
      }
    },
  };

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
    warnIfMissingSpread,
    registerDisposal,
    activeRef: () => active,
    recoveryPromise: () => recovery,
    refetchCurrent,
    deferredRetryControl,
    abortDeferredRetries,
  };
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
      core.warnIfMissingSpread(incoming);
      return;
    }
    const active = core.activeRef();
    if (active !== null && sameReference(active, next)) {
      return;
    }
    core.bindTarget(next);
  }

  const stopReference = watch(() => toValue(reference), update, { immediate: true, flush: 'pre' });
  core.registerDisposal(() => {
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
  Object.defineProperty(baseHandle, DEFERRED_RETRY_CONTROL, {
    value: core.deferredRetryControl,
    enumerable: false,
  });

  const thenable: ThenableFragmentHandle<TData> = {
    data: core.data,
    pending: core.pending,
    partial: core.partial,
    errors: core.errors,
    deferred: core.deferred,
    hasNext: core.hasNext,
    refetch: core.refetchCurrent,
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
  Object.defineProperty(thenable, DEFERRED_RETRY_CONTROL, {
    value: core.deferredRetryControl,
    enumerable: false,
  });
  return thenable;
}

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

function normalizeRefetchErrors(error: unknown): readonly GraphQLResponseError[] {
  if (Array.isArray(error)) {
    const valid = error.filter(
      (entry): entry is GraphQLResponseError =>
        isRecord(entry) && typeof entry['message'] === 'string',
    );
    if (valid.length > 0) {
      return valid;
    }
  }
  if (error instanceof Error) {
    return [{ message: error.message }];
  }
  if (isRecord(error) && typeof error['message'] === 'string') {
    return [{ message: error['message'] }];
  }
  return [{ message: String(error) }];
}

type RefetchMachineState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'refetching';
      readonly generation: number;
      readonly controller: AbortController;
    }
  | { readonly kind: 'disposed' };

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
      core.warnIfMissingSpread(incoming);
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

  core.registerDisposal(() => {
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
    const companion = artifact.refetchArtifact;
    if (companion === undefined) {
      warnOnce(
        `fragment-refetch:${artifact.name}`,
        `useRefetchableFragment(${artifact.name}) has no refetch companion artifact: make the ` +
          'fragment target implement Node or configure types.<Type>.resolveQuery, add ' +
          '`@refetchable(queryName: "...")`, and regenerate.',
      );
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
  Object.defineProperty(handle, DEFERRED_RETRY_CONTROL, {
    value: core.deferredRetryControl,
    enumerable: false,
  });
  return handle;
}

/** The reactive paginated-fragment handle of §8.3: the fragment handle plus the page surface. */
export interface PaginatedFragmentHandle<TData> extends FragmentHandle<TData> {
  /**
   * The connection's `pageInfo`, read off the fragment's own data at `artifact.refetch.path`, or
   * `null` when the artifact has no `refetch` spec **or** its method is `offset`.
   *
   * An offset list has no cursors and no `pageInfo` at all (Houdini never computes one), which is
   * also why `useQuery` has no `pageInfo` on that handle: `extractPageInfo` over a plain list would
   * report an all-false page that keeps an arrow alive.
   */
  readonly pageInfo: ComputedRef<PageInfo | null>;
  /** `pageInfo.hasNextPage` under the cursor guard; `false` for a fragment with no page surface. */
  readonly hasNextPage: ComputedRef<boolean>;
  /** `pageInfo.hasPreviousPage` under the cursor guard. Cursor pagination only. */
  readonly hasPreviousPage?: ComputedRef<boolean>;
  /** A next-page request is in flight. */
  readonly loadingNextPage: ComputedRef<boolean>;
  /** A previous-page request is in flight. Cursor pagination only. */
  readonly loadingPreviousPage?: ComputedRef<boolean>;
  /** Fetches the next page and merges it into the owner record; the fragment's read gains the edges. */
  loadNextPage(): Promise<void>;
  /** Fetches the previous page and merges it into the owner record. Cursor pagination only. */
  loadPreviousPage?(): Promise<void>;
}

/** The `usePaginatedFragment` options. */
export interface PaginatedFragmentOptions {
  /**
   * `false` makes the page methods inert (no request, no loading flag). Default `true`. The read
   * surface (`data`, `pending`, `partial`, `pageInfo`) is unaffected.
   */
  readonly enabled?: MaybeRefOrGetter<boolean>;
}

/**
 * The page surface of a fragment that owns a `@paginate` field (§8.3, §6.8).
 *
 * The **method** the compiler recorded decides the surface, exactly as it does for `useQuery`: a
 * cursor connection gets `pageInfo` and both arrows, an offset list gets `loadNextPage` with
 * `limit`/`offset` and nothing cursor-shaped. A page request runs through
 * `Client.fetchFragmentPage`, which merges the companion's defaults, the owner record's key fields
 * and the fragment's own variables into the page input and writes the response to the **owner**
 * record, so `useFragment`'s subscription is what delivers the new edges.
 */
export function usePaginatedFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: PaginatedFragmentOptions,
): PaginatedFragmentHandle<ArtifactData<A>> {
  const client = useClientFor(artifact);
  const fragment = useFragment(reference, artifact);
  const refetch = artifact.refetch;
  const method = refetch?.method ?? 'cursor';
  const pageSize = refetch?.pageSize ?? 0;
  const path = refetch?.path ?? [];
  const companion = artifact.paginationArtifact;
  const loadingNext = shallowRef(false);
  const loadingPrevious = shallowRef(false);

  const pageInfo = computed<PageInfo | null>(() => {
    if (refetch === undefined || method === 'offset') {
      return null;
    }
    const info = extractPageInfo(fragment.data.value, path);
    return {
      ...info,
      hasNextPage: info.hasNextPage && info.endCursor !== null,
      hasPreviousPage: info.hasPreviousPage && info.startCursor !== null,
    };
  });

  const hasNextPage = computed(() => pageInfo.value?.hasNextPage ?? false);

  function currentReference(): FragmentReference | null {
    return spreadOf(toValue(reference), artifact.name);
  }

  function enabled(): boolean {
    return options?.enabled === undefined ? true : toValue(options.enabled);
  }

  function loadedEntries(): number {
    let current: unknown = fragment.data.value;
    for (const field of path) {
      if (!isRecord(current)) {
        return 0;
      }
      current = current[field];
    }
    return Array.isArray(current) ? current.length : 0;
  }

  function warnMissingCompanion(): void {
    warnOnce(
      `fragment-pagination:${artifact.name}`,
      `usePaginatedFragment(${artifact.name}) has no pagination artifact: the fragment has no ` +
        '`@paginate` field, or its generated module predates fragment pagination. Add `@paginate` ' +
        `to the fragment's connection field and regenerate (\`${artifact.name}_Pagination_Query\`); ` +
        'the page methods are a no-op.',
    );
  }

  async function requestPage(
    direction: 'forward' | 'backward',
    loading: ShallowRef<boolean>,
    input: () => Variables | null,
  ): Promise<void> {
    if (companion === undefined) {
      warnMissingCompanion();
      return;
    }
    if (!enabled() || fragment.pending.value) {
      return;
    }
    const target = currentReference();
    if (target === null) {
      return;
    }
    const pageVariables = input();
    if (pageVariables === null) {
      return;
    }
    loading.value = true;
    try {
      await client.fetchFragmentPage(companion, target, direction, pageVariables);
    } finally {
      loading.value = false;
    }
  }

  function cursorPageInput(direction: 'forward' | 'backward', info: PageInfo): Variables {
    return direction === 'forward'
      ? { first: pageSize, after: info.endCursor, last: null, before: null }
      : { last: pageSize, before: info.startCursor, first: null, after: null };
  }

  async function loadForwardPage(): Promise<void> {
    await requestPage('forward', loadingNext, () => {
      const info = pageInfo.value;
      return info !== null && info.hasNextPage ? cursorPageInput('forward', info) : null;
    });
  }

  async function loadBackwardPage(): Promise<void> {
    await requestPage('backward', loadingPrevious, () => {
      const info = pageInfo.value;
      return info !== null && info.hasPreviousPage ? cursorPageInput('backward', info) : null;
    });
  }

  async function loadOffsetPage(): Promise<void> {
    await requestPage('forward', loadingNext, () => ({
      offset: loadedEntries(),
      limit: pageSize,
    }));
  }

  const cursorSurface =
    method === 'offset'
      ? {}
      : {
          hasPreviousPage: computed(() => pageInfo.value?.hasPreviousPage ?? false),
          loadingPreviousPage: computed(() => loadingPrevious.value),
          loadPreviousPage: loadBackwardPage,
        };

  const paginatedHandle: PaginatedFragmentHandle<ArtifactData<A>> = {
    data: fragment.data,
    pending: fragment.pending,
    partial: fragment.partial,
    errors: fragment.errors,
    deferred: fragment.deferred,
    hasNext: fragment.hasNext,
    refetch: () => fragment.refetch(),
    pageInfo,
    hasNextPage,
    loadingNextPage: computed(() => loadingNext.value),
    ...cursorSurface,
    loadNextPage: method === 'offset' ? loadOffsetPage : loadForwardPage,
  };
  const retryControl: unknown = Reflect.get(fragment, DEFERRED_RETRY_CONTROL);
  if (retryControl !== undefined) {
    Object.defineProperty(paginatedHandle, DEFERRED_RETRY_CONTROL, {
      value: retryControl,
      enumerable: false,
    });
  }
  return paginatedHandle;
}
