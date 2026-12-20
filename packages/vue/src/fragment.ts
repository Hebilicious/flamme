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
  type FragmentReference,
  type GraphQLResponseError,
  type PageInfo,
  type QueryResult,
  type Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';
import { isRecord, sameVariables } from './keys.js';

/** Options accepted by {@link useFragment}. */
export interface UseFragmentOptions {
  /**
   * Automatically fetch missing fields via the fragment's refetch companion when cached data is
   * partial. Defaults to `client.config.fetchMissing` (enabled in development by default so HMR
   * edits recover automatically; always active for client-mode `@defer` spreads).
   */
  readonly fetchMissing?: boolean;
}

/** The reactive fragment handle: the fragment's own data and its parent's pending state. */
export interface FragmentHandle<TData> {
  /** The fragment's masked selection, or `null` when the parent did not spread the fragment. */
  readonly data: ComputedRef<TData | null>;
  /** The parent's frame for this fragment is a placeholder, or the read produced a loading frame. */
  readonly pending: ComputedRef<boolean>;
  /**
   * Some of the fragment's fields are absent from the cache (§5.4). This is the signal a
   * `@defer`ed fragment reports before its patch lands: the reference exists, the fields do not, and
   * `data` is an object with them missing rather than `null`.
   */
  readonly partial: ComputedRef<boolean>;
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

/** `true` when two references address the same record with the same variables. */
function sameReference(left: FragmentReference, right: FragmentReference): boolean {
  return left.parent === right.parent && sameVariables(left.variables, right.variables);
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

  const client = useClientFor(artifact);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const result = shallowRef<QueryResult<TData> | null>(null);
  const recovering = shallowRef(false);
  let current: FragmentReference | null = null;
  let unsubscribe: (() => void) | null = null;
  let recoveryPromise: Promise<void> = Promise.resolve();
  let recoveryGeneration = 0;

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

  function triggerMissingRecovery(target: FragmentReference, read: QueryResult<TData>): void {
    if (!read.partial || !shouldFetchMissing(target)) {
      return;
    }
    const generation = ++recoveryGeneration;
    recovering.value = true;
    const settled = client
      .fetchMissingFields(document, target)
      .catch(() => undefined)
      .finally(() => {
        if (generation === recoveryGeneration) {
          recovering.value = false;
        }
      });
    recoveryPromise = settled;
  }

  function detach(): void {
    unsubscribe?.();
    unsubscribe = null;
    current = null;
    recoveryGeneration += 1;
    recovering.value = false;
    recoveryPromise = Promise.resolve();
  }

  /** Re-reads and re-registers whenever the reference (or its variables) changes. */
  function update(incoming: unknown): void {
    const next = spreadOf(incoming, artifact.name);
    if (next === null) {
      detach();
      result.value = null;
      if (incoming !== null && incoming !== undefined && !excludedSpread(incoming, artifact.name)) {
        const error = new MissingFragmentSpreadError(
          `useFragment(${artifact.name}) was handed a parent without a \`${artifact.name}\` spread; ` +
            'add `...' +
            artifact.name +
            '` to the parent document or guard the prop with `isLoaded`',
          artifact.name,
          parentOf(incoming),
        );
        warnOnce(`missing-spread:${artifact.name}`, `${error.message} (${error.code})`);
      }
      return;
    }
    if (current !== null && sameReference(current, next)) {
      return;
    }
    detach();
    current = next;
    const initial = client.readFragment<TData, ArtifactKey<A>>(document, next);
    result.value = initial;
    triggerMissingRecovery(next, initial);
    unsubscribe = client.subscribeFragment<TData, ArtifactKey<A>>(document, next, (value) => {
      result.value = value;
      if (current !== null && value.partial && !recovering.value) {
        triggerMissingRecovery(current, value);
      }
    });
  }

  const stopReference = watch(() => toValue(reference), update, { immediate: true, flush: 'pre' });

  function dispose(): void {
    stopReference();
    detach();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    warnOnce(
      'detached-use',
      'useFragment() was called outside a component scope (a plain function, a test or a route loader); ' +
        'the subscription is retained by the client and disposed with it (D6, §8.10).',
    );
  }

  const data = computed(() => result.value?.data ?? null);
  const pending = computed(() => {
    if (recovering.value) {
      return true;
    }
    const value = toValue(reference);
    if (value !== null && value !== undefined && (isPending(value) || !isLoaded(value))) {
      return true;
    }
    return data.value !== null && isPending(data.value);
  });
  const partial = computed(() => result.value?.partial ?? false);
  const baseHandle: FragmentHandle<TData> = { data, pending, partial };

  return {
    data,
    pending,
    partial,
    // oxlint-disable-next-line unicorn/no-thenable -- intentional PromiseLike handle so `await useFragment(...)` suspends under <Suspense>
    then<TResult1 = FragmentHandle<TData>, TResult2 = never>(
      onfulfilled?: ((value: FragmentHandle<TData>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): PromiseLike<TResult1 | TResult2> {
      return recoveryPromise.then(() => baseHandle).then(onfulfilled, onrejected);
    },
  };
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
  /** GraphQL or transport errors from the most recent `refetch(...)`, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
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
  type TData = ArtifactData<A>;

  const client = useClientFor(artifact);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'fragment', TData, unknown, ArtifactKey<A>>;
  const result = shallowRef<QueryResult<TData> | null>(null);
  const recovering = shallowRef(false);
  const refetching = shallowRef(false);
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);

  let state: RefetchMachineState = { kind: 'idle' };
  let nextGeneration = 0;
  let baseRef: FragmentReference | null = null;
  let activeRef: FragmentReference | null = null;
  let overrideVariables: Variables | null = null;
  let unsubscribe: (() => void) | null = null;
  let recoveryGeneration = 0;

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

  function triggerMissingRecovery(target: FragmentReference, read: QueryResult<TData>): void {
    if (!read.partial || !shouldFetchMissing(target)) {
      return;
    }
    const generation = ++recoveryGeneration;
    recovering.value = true;
    void client
      .fetchMissingFields(document, target)
      .catch(() => undefined)
      .finally(() => {
        if (generation === recoveryGeneration) {
          recovering.value = false;
        }
      });
  }

  function detachSubscription(): void {
    unsubscribe?.();
    unsubscribe = null;
    activeRef = null;
    recoveryGeneration += 1;
    recovering.value = false;
  }

  function bindTarget(target: FragmentReference): void {
    detachSubscription();
    activeRef = target;
    const initial = client.readFragment<TData, ArtifactKey<A>>(document, target);
    result.value = initial;
    triggerMissingRecovery(target, initial);
    unsubscribe = client.subscribeFragment<TData, ArtifactKey<A>>(document, target, (value) => {
      result.value = value;
      if (activeRef !== null && value.partial && !recovering.value) {
        triggerMissingRecovery(activeRef, value);
      }
    });
  }

  function updateFromParent(incoming: unknown): void {
    const next = spreadOf(incoming, artifact.name);
    if (next === null) {
      cancelRefetch();
      detachSubscription();
      baseRef = null;
      overrideVariables = null;
      errors.value = null;
      result.value = null;
      if (incoming !== null && incoming !== undefined && !excludedSpread(incoming, artifact.name)) {
        const error = new MissingFragmentSpreadError(
          `useRefetchableFragment(${artifact.name}) was handed a parent without a \`${artifact.name}\` spread; ` +
            'add `...' +
            artifact.name +
            '` to the parent document or guard the prop with `isLoaded`',
          artifact.name,
          parentOf(incoming),
        );
        warnOnce(`missing-spread:${artifact.name}`, `${error.message} (${error.code})`);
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
    bindTarget(next);
  }

  const stopReference = watch(() => toValue(reference), updateFromParent, {
    immediate: true,
    flush: 'pre',
  });

  function dispose(): void {
    stopReference();
    transition({ kind: 'disposed' });
    detachSubscription();
    baseRef = null;
    overrideVariables = null;
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    warnOnce(
      'detached-use',
      'useRefetchableFragment() was called outside a component scope (a plain function, a test or a route loader); ' +
        'the subscription is retained by the client and disposed with it (D6, §8.10).',
    );
  }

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
    transition({ kind: 'refetching', generation, controller });
    errors.value = null;

    const patch = isRecord(variables) ? variables : {};
    const nextVariables: Variables = {
      ...target.variables,
      ...overrideVariables,
      ...patch,
    };

    try {
      const outcome = await client.refetchFragment(companion, target, nextVariables, {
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
        if (activeRef === null || !sameReference(activeRef, rebound)) {
          bindTarget(rebound);
        } else {
          result.value = client.readFragment<TData, ArtifactKey<A>>(document, rebound);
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

  const data = computed(() => result.value?.data ?? null);
  const pending = computed(() => {
    if (refetching.value || recovering.value) {
      return true;
    }
    const value = toValue(reference);
    if (value !== null && value !== undefined && (isPending(value) || !isLoaded(value))) {
      return true;
    }
    return data.value !== null && isPending(data.value);
  });
  const partial = computed(() => result.value?.partial ?? false);

  return {
    data,
    pending,
    partial,
    refetching: computed(() => refetching.value),
    errors,
    refetch,
  };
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
  /** The path from the fragment's root to the list it pages; empty without a `@paginate` field. */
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

  /** The `{ parent, variables }` reference a page request goes through, or `null` with no spread. */
  function currentReference(): FragmentReference | null {
    return spreadOf(toValue(reference), artifact.name);
  }

  /** `true` unless the caller disabled the page surface. */
  function enabled(): boolean {
    return options?.enabled === undefined ? true : toValue(options.enabled);
  }

  /** How many entries the fragment's own list holds right now: `countPage` for an embedded list. */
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

  /**
   * Runs one page request behind the shared gates. `input` builds the page variables, or returns
   * `null` when the arrow for that direction is not usable: a `false` predicate performs no request
   * at all, which is the whole point of the arrow.
   */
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

  /** The cursor page input of §6.8: `first`/`after` forward, `last`/`before` backward. */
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

  return {
    data: fragment.data,
    pending: fragment.pending,
    partial: fragment.partial,
    pageInfo,
    hasNextPage,
    loadingNextPage: computed(() => loadingNext.value),
    ...cursorSurface,
    loadNextPage: method === 'offset' ? loadOffsetPage : loadForwardPage,
  };
}
