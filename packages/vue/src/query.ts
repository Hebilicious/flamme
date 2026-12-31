/**
 * `useQuery` (§8.3).
 *
 * One `shallowRef` for the store's snapshot, seeded synchronously from the cache read at setup so SSR
 * and the first client render see the same values, plus `computed` selectors the template reads.
 * The pagination surface lives here and nowhere else; a page request runs through the runtime's
 * `cursorHandlers` (§6.8), which owns the cursor arithmetic, the page-cache hit test and the
 * arrow predicates, and never flips `fetching`.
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
  cursorHandlers,
  isPending,
  marshalInputs,
  offsetHandlers,
  stableStringify,
  type Artifact,
  type Client,
  type DeferredState,
  type ArtifactData,
  type ArtifactInput,
  type CachePolicy,
  type ConnectionSnapshot,
  type DataSource,
  type DocumentStore,
  type GraphQLResponseError,
  type PageInfo,
  type QueryResult,
  type RequestCause,
  type Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV: boolean =
  ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env !== undefined &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env!.DEV ===
      true) ||
  ((import.meta as ImportMeta & { readonly env?: { readonly PROD?: boolean } }).env?.PROD !==
    true &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env === undefined &&
    typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');
import {
  DEFERRED_RETRY_CONTROL,
  isVariables,
  sameVariables,
  type DeferredRetryControl,
} from './keys.js';
import { createQueryRefreshController, type QueryRefreshConfig } from './refresh.js';
import {
  acquireStore,
  markStoreFetching,
  releaseStore,
  settleStoreFetching,
  trackStoreSend,
  updateStoreEnabled,
  type StoreEntry,
} from './stores.js';

function changedVariableNames(
  previous: Variables | null | undefined,
  next: Variables | null | undefined,
): readonly string[] {
  const prevRecord = previous ?? {};
  const nextRecord = next ?? {};
  const keys = new Set([...Object.keys(prevRecord), ...Object.keys(nextRecord)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (stableStringify(prevRecord[key]) !== stableStringify(nextRecord[key])) {
      changed.push(key);
    }
  }
  return changed.toSorted();
}

const clientRefreshDisposers = new WeakMap<Client, Set<() => void>>();

function bindRefreshToClient(client: Client, stop: () => void): () => void {
  let active = clientRefreshDisposers.get(client);
  if (active === undefined) {
    active = new Set();
    clientRefreshDisposers.set(client, active);
    const owned = active;
    client.retain({
      dispose: () => {
        for (const fn of owned) {
          fn();
        }
        owned.clear();
      },
    });
  }
  active.add(stop);
  return () => {
    active.delete(stop);
  };
}

/** The reactive query handle of §8.3. */
export interface QueryHandle<TData> {
  /** The result's data, including the loading branch of a `@loading` selection. */
  readonly data: ShallowRef<TData | null>;
  /** The GraphQL errors of the last response, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** A request is in flight for the current variables. */
  readonly fetching: ComputedRef<boolean>;
  /** Some selected fields are absent from the cache. */
  readonly partial: ComputedRef<boolean>;
  /** The data is present but known to be out of date. */
  readonly stale: ComputedRef<boolean>;
  /** Incremental delivery: the transport still has `@defer`/`@stream` patches to deliver (§7.13). */
  readonly hasNext: ComputedRef<boolean>;
  /** Per-label delivery state of this document's `@defer`/`@stream` targets (§7.13). */
  readonly deferred: ComputedRef<DeferredState>;
  /** Where the current data came from. */
  readonly source: ComputedRef<DataSource | null>;
  /** The variables the handle is currently using. */
  readonly variables: ShallowRef<Variables | null>;
  /**
   * The paginated connection's `pageInfo`, or `null` when the artifact has no `refetch` spec.
   *
   * **Cursor pagination only.** An offset-paginated list has no cursors and no `pageInfo`
   * (Houdini never computes one), so the property is absent from that handle rather than reported as
   * an all-false page that keeps an arrow live.
   */
  readonly pageInfo?: ComputedRef<PageInfo | null>;
  /** The unmasked connection snapshot behind {@link QueryHandle.pageInfo}; cursor pagination only. */
  readonly connection?: ComputedRef<ConnectionSnapshot | null>;
  /** `pageInfo.hasNextPage`; cursor pagination only. */
  readonly hasNextPage?: ComputedRef<boolean>;
  /** `pageInfo.hasPreviousPage`; cursor pagination only. */
  readonly hasPreviousPage?: ComputedRef<boolean>;
  /** A next-page request is in flight. */
  readonly loadingNextPage: ComputedRef<boolean>;
  /** A previous-page request is in flight; cursor pagination only. */
  readonly loadingPreviousPage?: ComputedRef<boolean>;
  /** Fetches and merges the next page. */
  loadNextPage(): Promise<void>;
  /** Fetches and merges the previous page; cursor pagination only. */
  loadPreviousPage?(): Promise<void>;
  /** Re-sends with `NetworkOnly` and replaces the data. */
  refetch(): Promise<void>;
  /** The shared store behind this handle (advanced). */
  readonly store: DocumentStore<TData>;
  /**
   * Resolves once the request this handle started has settled (it never starts one).
   *
   * The awaited SSR read (§8.11) needs the data before `setup` returns: `useQuery` has already sent
   * by then, so this joins that request through the §5.6 in-flight table rather than issuing a
   * second one. A handle that sent nothing (disabled, `fetchOnMount: false`) resolves immediately,
   * and a failed request resolves too: the failure is on `errors`, which is what a render shows.
   *
   * Optional because a handle need not own a request: every handle `useQuery` builds implements it,
   * while a route query handle (which always has a loader) has nothing to await.
   */
  settled?(): Promise<void>;
}

/** The `useQuery` options of §8.3. */
export interface UseQueryOptions {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client;
  /** Cache policy for the requests this handle makes. */
  readonly policy?: CachePolicy;
  /** `false` pauses the query without unsubscribing (the data stays). */
  readonly enabled?: MaybeRefOrGetter<boolean>;
  /** Default `true`; `false` defers the first request to `refetch()`. */
  readonly fetchOnMount?: boolean;
  /** Keep the previous data visible while a variable change is in flight. Default `true`. */
  readonly keepPreviousData?: boolean;
  /**
   * Poll interval in milliseconds. Automatically pauses while `document.visibilityState === 'hidden'`
   * and stops on unmount or when `enabled` is `false`. Values `<= 0`, `null`, or `undefined` disable
   * polling.
   */
  readonly pollInterval?: MaybeRefOrGetter<number | null | undefined>;
  /** Refetch when the window regains focus or becomes visible. Defaults to `client.config.refetchOnFocus`. */
  readonly refetchOnFocus?: MaybeRefOrGetter<boolean | undefined>;
  /** Refetch when the browser reconnects (`online` event). Defaults to `client.config.refetchOnReconnect`. */
  readonly refetchOnReconnect?: MaybeRefOrGetter<boolean | undefined>;
  /** Per-query persistence TTL in milliseconds for `@flamme-graphql/local`. */
  readonly persistMaxAge?: number;
  /** Per-operation metadata bag forwarded to `RequestContext` and `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `RequestContext` and `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * `true` when sending `policy` against an uncached or stale `seed` is expected to fetch from the
 * network, so frame 0 reports `fetching: true` synchronously before `runPipeline()` yields.
 */
function expectsInitialFetch(
  policy: CachePolicy,
  seed: QueryResult | undefined,
  clientEnabled: boolean,
): boolean {
  if (!clientEnabled || policy === 'CacheOnly') {
    return false;
  }
  if (policy === 'CacheOrNetwork') {
    if (seed === undefined) {
      return true;
    }
    if (!seed.stale && (seed.hasNext || seed.errors !== null)) {
      return false;
    }
    return seed.data === null || isPending(seed.data) || seed.stale;
  }
  return true;
}

/** Reads the resolved variables of a `MaybeRefOrGetter`, or `null` when none were given. */
function readVariables<A extends Artifact<'query'>>(
  variables: MaybeRefOrGetter<ArtifactInput<A>> | undefined,
): Variables | null {
  if (variables === undefined) {
    return null;
  }
  const value: unknown = toValue(variables);
  return isVariables(value) ? value : null;
}

/** The `DocumentStore` behind a query handle, shared per `(artifact, variables)` (§8.3). */
export function useQuery<A extends Artifact<'query'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseQueryOptions,
): QueryHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useClientFor(artifact, options?.client);
  const fetchOnMount = options?.fetchOnMount ?? true;
  const keepPreviousData = options?.keepPreviousData ?? true;
  const resolvedVariables = readVariables(variables);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'query', TData>;

  const initialVariables: Variables = resolvedVariables ?? {};
  const seed = client.readQuery<TData>(document, initialVariables);
  const storeOptions =
    options?.context === undefined && options?.headers === undefined
      ? undefined
      : {
          ...(options.context === undefined ? {} : { context: options.context }),
          ...(options.headers === undefined ? {} : { headers: options.headers }),
        };
  let entry: StoreEntry<TData> = acquireStore(
    client,
    document,
    initialVariables,
    seed.data,
    storeOptions,
  );
  const activeEntry = shallowRef<StoreEntry<TData>>(entry);

  const view = shallowRef<{
    readonly result: QueryResult<TData>;
    readonly data: TData | null;
    readonly errors: readonly GraphQLResponseError[] | null;
  }>({
    result: entry.store.state,
    data: seed.data,
    errors: seed.errors,
  });
  const result = computed(() => view.value.result);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- derived from the single atomic view ref so sync watchers never observe data and fetching torn apart
  const data = computed<TData | null>({
    get: () => view.value.data,
    set: (next) => {
      view.value = { ...view.value, data: next };
    },
  }) as unknown as ShallowRef<TData | null>;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- derived from the single atomic view ref so sync watchers never observe errors and fetching torn apart
  const errors = computed<readonly GraphQLResponseError[] | null>({
    get: () => view.value.errors,
    set: (next) => {
      view.value = { ...view.value, errors: next };
    },
  }) as unknown as ShallowRef<readonly GraphQLResponseError[] | null>;
  const variablesRef = shallowRef<Variables | null>(resolvedVariables);
  const loadingNext = shallowRef(false);
  const loadingPrevious = shallowRef(false);
  let inFlight: Promise<unknown> | null = null;
  let hasFetched = false;
  let switchedFrom: TData | null = null;
  let awaitingSwitchFetch = false;
  const deferredRetryControllers = new Map<string, AbortController>();

  function abortDeferredRetries(): void {
    for (const controller of deferredRetryControllers.values()) {
      controller.abort();
    }
    deferredRetryControllers.clear();
  }

  function apply(next: QueryResult<TData>): void {
    const keepOldData =
      keepPreviousData &&
      switchedFrom !== null &&
      (next.fetching || awaitingSwitchFetch) &&
      next.errors === null &&
      (next.data === null || isPending(next.data));
    let nextData = view.value.data;
    if (!keepOldData) {
      switchedFrom = null;
      awaitingSwitchFetch = false;
      nextData = next.data;
    }
    if (!next.fetching) {
      settleStoreFetching(entry);
    }
    view.value = {
      result: next,
      data: nextData,
      errors: next.errors,
    };
    if (next.fetching) {
      markStoreFetching(entry);
    }
  }

  function subscribeCurrent(): () => void {
    return entry.store.subscribe(apply);
  }

  let unsubscribe: () => void = subscribeCurrent();
  let autoFetchRegistered = false;

  function enabled(): boolean {
    return options?.enabled === undefined ? true : toValue(options.enabled);
  }

  function canAutoFetch(): boolean {
    return enabled() && (fetchOnMount || hasFetched);
  }

  function syncAutoFetch(): void {
    const next = canAutoFetch();
    if (next === autoFetchRegistered) {
      return;
    }
    autoFetchRegistered = next;
    updateStoreEnabled(entry, next ? 1 : -1);
  }

  function releaseAutoFetch(target: StoreEntry<TData>): void {
    if (!autoFetchRegistered) {
      return;
    }
    autoFetchRegistered = false;
    updateStoreEnabled(target, -1);
  }

  syncAutoFetch();

  function refreshConfig(): QueryRefreshConfig {
    const rawInterval = options?.pollInterval === undefined ? null : toValue(options.pollInterval);
    const focusOption =
      options?.refetchOnFocus === undefined ? undefined : toValue(options.refetchOnFocus);
    const reconnectOption =
      options?.refetchOnReconnect === undefined ? undefined : toValue(options.refetchOnReconnect);
    return {
      enabled: enabled(),
      pollInterval: rawInterval ?? null,
      refetchOnFocus: focusOption ?? client.config.refetchOnFocus ?? false,
      refetchOnReconnect: reconnectOption ?? client.config.refetchOnReconnect ?? false,
    };
  }

  function sendTracked(
    target: StoreEntry<TData>,
    policy: CachePolicy | undefined,
    cause: RequestCause | undefined,
    seedForTarget?: QueryResult<TData>,
  ): Promise<unknown> {
    const effectivePolicy: CachePolicy = policy ?? document.policy ?? client.config.cachePolicy;
    const currentSeed =
      effectivePolicy === 'CacheOrNetwork'
        ? (seedForTarget ?? client.readQuery<TData>(document, variablesRef.value ?? {}))
        : undefined;
    const run = (): Promise<unknown> =>
      target.store.send({
        variables: variablesRef.value ?? {},
        ...(policy === undefined ? {} : { policy }),
        ...(options?.persistMaxAge === undefined ? {} : { persistMaxAge: options.persistMaxAge }),
        ...(options?.context === undefined ? {} : { context: options.context }),
        ...(options?.headers === undefined ? {} : { headers: options.headers }),
        ...(DEV && cause !== undefined ? { cause } : {}),
      });
    return expectsInitialFetch(effectivePolicy, currentSeed, client.config.enabled)
      ? trackStoreSend(target, run)
      : run();
  }

  /** Fires the store's request, swallowing the rejection: failures surface through `errors`. */
  function sendInBackground(
    target: StoreEntry<TData>,
    policy?: CachePolicy,
    cause?: RequestCause,
    seedForTarget?: QueryResult<TData>,
  ): Promise<void> {
    hasFetched = true;
    target.started = true;
    const settled = sendTracked(target, policy, cause, seedForTarget).then(
      () => undefined,
      () => undefined,
    );
    inFlight = settled;
    return settled;
  }

  /** The automatic send: once per store, gated by `enabled` and by `fetchOnMount` on first mount. */
  function startIfNeeded(cause?: RequestCause, seedForTarget?: QueryResult<TData>): boolean {
    if (entry.started || !enabled()) {
      return entry.store.state.fetching || entry.pendingFetch.value;
    }
    if (!fetchOnMount && !hasFetched) {
      return false;
    }
    void sendInBackground(entry, options?.policy, cause, seedForTarget);
    return true;
  }

  function switchVariables(next: Variables | null): void {
    const vars = next ?? {};
    if (variablesRef.value !== null && sameVariables(variablesRef.value, vars)) {
      return;
    }
    const prevVars = variablesRef.value ?? initialVariables;
    const changed = DEV ? changedVariableNames(prevVars, vars) : undefined;
    abortDeferredRetries();
    variablesRef.value = next;
    const previous = entry;
    releaseAutoFetch(previous);
    unsubscribe();
    const nextSeed = client.readQuery<TData>(document, vars);
    switchedFrom = keepPreviousData ? data.value : null;
    awaitingSwitchFetch =
      keepPreviousData &&
      switchedFrom !== null &&
      (nextSeed.data === null || isPending(nextSeed.data));
    entry = acquireStore(client, document, vars, nextSeed.data, storeOptions);
    activeEntry.value = entry;
    unsubscribe = subscribeCurrent();
    syncAutoFetch();
    const started = startIfNeeded(
      DEV
        ? {
            reason: 'variables',
            ...(changed !== undefined && changed.length > 0 ? { changedVariables: changed } : {}),
          }
        : undefined,
      nextSeed,
    );
    if (
      awaitingSwitchFetch &&
      !started &&
      !entry.store.state.fetching &&
      !entry.pendingFetch.value
    ) {
      awaitingSwitchFetch = false;
      switchedFrom = null;
      data.value = entry.store.state.data;
    }
    releaseStore(client, previous);
  }

  const stopVariables = watch(
    () => (variables === undefined ? null : readVariables(variables)),
    switchVariables,
    {
      flush: 'pre',
    },
  );
  const stopEnabled = watch(
    () => enabled(),
    (on) => {
      syncAutoFetch();
      if (on) {
        if (entry.started && (entry.store.state.stale || entry.store.state.data === null)) {
          entry.started = false;
        }
        startIfNeeded(DEV ? { reason: 'enabled' } : undefined);
      }
    },
    { flush: 'pre' },
  );

  startIfNeeded(DEV ? { reason: 'mount' } : undefined, seed);

  const refresh = createQueryRefreshController(refreshConfig(), (reason) => {
    if (!enabled() || entry.store.state.fetching) {
      return undefined;
    }
    return sendInBackground(
      entry,
      'NetworkOnly',
      DEV && reason !== undefined ? { reason } : undefined,
    );
  });

  const stopRefresh = watch(
    refreshConfig,
    (next) => {
      refresh.update(next);
    },
    { flush: 'pre' },
  );

  let unbindClientRefresh: (() => void) | null = null;
  const stopDataClear = client.cache.onDataCleared(() => {
    abortDeferredRetries();
    switchedFrom = null;
    awaitingSwitchFetch = false;
    data.value = null;
    if (entry.enabledRefs === 0) {
      entry.started = false;
    }
  });

  function dispose(): void {
    abortDeferredRetries();
    stopDataClear?.();
    unbindClientRefresh?.();
    unbindClientRefresh = null;
    refresh.dispose();
    stopRefresh();
    stopVariables();
    stopEnabled();
    releaseAutoFetch(entry);
    unsubscribe();
    releaseStore(client, entry);
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
    unbindClientRefresh = bindRefreshToClient(client, () => {
      refresh.dispose();
    });
  } else {
    client.retain({ dispose });
    if (DEV) {
      warnOnce(
        'detached-use',
        'useQuery() was called outside a component scope (a plain function, a test or a route loader); ' +
          'the query is retained by the client and disposed with it (D6, §8.10).',
      );
    }
  }

  const method = artifact.refetch?.method ?? 'cursor';
  const pages = cursorHandlers(document, client);
  const offsets = offsetHandlers(document, client);
  const connection = computed<ConnectionSnapshot | null>(() => {
    const snapshot = data.value;
    if (artifact.refetch === undefined || variablesRef.value === null) {
      return null;
    }
    if (snapshot === null) {
      return client.readConnection<TData>(document, variablesRef.value);
    }
    return client.readConnection<TData>(document, variablesRef.value);
  });
  const pageInfo = computed<PageInfo | null>(() => {
    const snapshot = connection.value;
    if (snapshot === null) {
      return null;
    }
    const info = snapshot.pageInfo;
    return {
      ...info,
      hasNextPage: info.hasNextPage && info.endCursor !== null,
      hasPreviousPage: info.hasPreviousPage && info.startCursor !== null,
    };
  });

  async function loadPage(
    direction: 'forward' | 'backward',
    loading: ShallowRef<boolean>,
  ): Promise<void> {
    loading.value = true;
    try {
      if (variablesRef.value !== null) {
        const pageVariables = marshalInputs(document, variablesRef.value);
        await (direction === 'forward'
          ? pages.loadNextPage(pageVariables)
          : pages.loadPreviousPage(pageVariables));
      }
    } finally {
      loading.value = false;
    }
  }

  async function loadOffsetPage(loading: ShallowRef<boolean>): Promise<void> {
    loading.value = true;
    try {
      if (variablesRef.value !== null) {
        await offsets.loadNextPage(marshalInputs(document, variablesRef.value));
      }
    } finally {
      loading.value = false;
    }
  }

  const cursorSurface =
    method === 'offset'
      ? {}
      : {
          connection,
          pageInfo,
          hasNextPage: computed(() => pageInfo.value?.hasNextPage ?? false),
          hasPreviousPage: computed(() => pageInfo.value?.hasPreviousPage ?? false),
          loadingPreviousPage: computed(() => loadingPrevious.value),
          loadPreviousPage: async (): Promise<void> => {
            await loadPage('backward', loadingPrevious);
          },
        };

  const deferredRetryControl: DeferredRetryControl = {
    canRetry(label: string): boolean {
      const current = result.value;
      const vars = variablesRef.value ?? {};
      if (current.data === null) {
        return false;
      }
      return client.canRetryQueryDeferred(document, vars, label);
    },
    async retry(label: string): Promise<void> {
      const targetEntry = entry;
      const vars = variablesRef.value ?? {};
      if (!client.canRetryQueryDeferred(document, vars, label)) {
        return;
      }
      deferredRetryControllers.get(label)?.abort();
      const controller = new AbortController();
      deferredRetryControllers.set(label, controller);
      try {
        await client.retryQueryDeferred(targetEntry.store, document, vars, label, {
          signal: controller.signal,
        });
      } finally {
        if (deferredRetryControllers.get(label) === controller) {
          deferredRetryControllers.delete(label);
        }
      }
    },
  };

  const handle: QueryHandle<TData> = {
    data,
    errors,
    fetching: computed(() => result.value.fetching || activeEntry.value.pendingFetch.value),
    partial: computed(() => result.value.partial),
    stale: computed(() => result.value.stale),
    hasNext: computed(() => result.value.hasNext),
    deferred: computed(() => result.value.deferred),
    source: computed(() => result.value.source),
    variables: variablesRef,
    ...cursorSurface,
    loadingNextPage: computed(() => loadingNext.value),
    async loadNextPage(): Promise<void> {
      if (method === 'offset') {
        await loadOffsetPage(loadingNext);
      } else {
        await loadPage('forward', loadingNext);
      }
    },
    async refetch(): Promise<void> {
      abortDeferredRetries();
      hasFetched = true;
      entry.started = true;
      syncAutoFetch();
      await sendTracked(entry, 'NetworkOnly', DEV ? { reason: 'refetch' } : undefined);
    },
    get store(): DocumentStore<TData> {
      return entry.store;
    },
    async settled(): Promise<void> {
      await inFlight;
    },
  };
  Object.defineProperty(handle, DEFERRED_RETRY_CONTROL, {
    value: deferredRetryControl,
    enumerable: false,
  });
  return handle;
}
