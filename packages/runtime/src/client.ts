/**
 * The lean `CoreClient` and transport seam (§5.1).
 *
 * `CoreClient` owns the cache, the plugin list, and the §5.6 in-flight request registry without
 * statically importing optional subsystems (`@defer`/`@stream`, `@paginate`, refetch/missing-field
 * recovery, subscriptions, `@loading`, `@required`, `@list`, or SSR snapshots). Direct
 * `new Client(config)` / `createClient(config)` (`./client-full.js`) wraps `CoreClient` with full
 * default capabilities so every existing caller and test keeps 100% identical behavior.
 */
import type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  FragmentReference,
  RecordId,
  Variables,
} from './artifact.js';
import type { Cache, CacheGcConfig, ConnectionSnapshot } from './cache.js';
import { CoreCache } from './cache/index.js';
import {
  cacheCapabilitiesOf,
  clientCapabilitiesOf,
  isLoadingFrameFor,
  missingCapabilityError,
  resolveModularRuntimeCapabilities,
  setClientCapabilities,
  type ResolvedRuntimeCapabilities,
  type RuntimeCapabilities,
  type WindowRefetchCoordinator,
} from './capabilities.js';
import { hasTraceObservers, type RequestCause } from './causality.js';
import { markCompleteSnapshot } from './complete.js';
import type { FragmentDeferredSnapshot, SerializedDeferredOccurrence } from './deferred-tracker.js';
import { devWarn } from './dev.js';
import { DisposalStack } from './disposal.js';
import { ClientDisposedError } from './errors.js';
import { FragmentStatusTracker, type FragmentStatus } from './fragment-status.js';
import type { IncrementalPatch } from './incremental.js';
import { createQueryLifecycle, sendMutation } from './lifecycle.js';
import type { QueryLifecycle, QueryLifecycleOptions } from './lifecycle.js';
import { fragmentKey, fragmentSubscriptionKey, isFragmentRef } from './mask.js';
import type { ClientPlugin } from './pipeline.js';
import { cachePlugin } from './plugins/cache.js';
import { fetchPlugin } from './plugins/fetch.js';
import { fragmentPlugin } from './plugins/fragment.js';
import { mutationPlugin } from './plugins/mutation.js';
import { queryPlugin } from './plugins/query.js';
import { throwOnError } from './plugins/throwOnError.js';
import {
  readDocument,
  reportPartial,
  resolveExposedData,
  writeDocument,
  type DocumentRead,
} from './reader.js';
import { RequestRegistry, resolveCachePolicy, stableStringify } from './requests.js';
import { NO_DEFERRED, type QueryResult } from './result.js';
import type { ScalarCodecs } from './scalars.js';
import type { HydrateOptions, SerializedCache, SerializedChanges } from './serialize.js';
import type { SerializedStreamPatch, SsrDeferredStream, SsrStreamOptions } from './ssr-stream.js';
import { DocumentStore } from './store.js';
import { marshalInputsWith } from './variables-core.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly DEV?: boolean; readonly PROD?: boolean; readonly SSR?: boolean };
};

const DEV: boolean =
  (import.meta as ViteImportMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

const BROWSER_PROD: boolean =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_SUBSCRIPTIONS: boolean | undefined;
declare const FLAMME_CAP_WINDOW_REFETCH: boolean | undefined;
declare const FLAMME_CAP_APQ: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;
declare const FLAMME_CAP_MULTI_CLIENT: boolean | undefined;

const CAP_SNAPSHOT: boolean = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
const CAP_SUBSCRIPTIONS: boolean =
  typeof FLAMME_CAP_SUBSCRIPTIONS === 'undefined' || FLAMME_CAP_SUBSCRIPTIONS;
const CAP_WINDOW_REFETCH: boolean =
  typeof FLAMME_CAP_WINDOW_REFETCH === 'undefined' || FLAMME_CAP_WINDOW_REFETCH;
const CAP_APQ: boolean = typeof FLAMME_CAP_APQ === 'undefined' || FLAMME_CAP_APQ;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
const CAP_MULTI_CLIENT: boolean =
  typeof FLAMME_CAP_MULTI_CLIENT === 'undefined' || FLAMME_CAP_MULTI_CLIENT;

const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = /* @__PURE__ */ Object.freeze({
  deferred: NO_DEFERRED,
  hasNext: false,
  errors: null,
});

export interface TransportRequest {
  /** `artifact.raw` — the operation plus its transitive fragments, already printed. */
  readonly query: string;
  readonly operationName: string;
  /** `artifact.hash`; the document id used for dedupe and persisted queries. */
  readonly hash: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly artifact: Artifact;
  readonly persistedQuery?: PersistedQuerySpec;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface PersistedQuerySpec {
  readonly mode: 'apq';
  readonly hash: string;
  readonly sendDocument: boolean;
  readonly retryOnNotFound: boolean;
}

export interface ResolvedPersistedQueryConfig {
  readonly mode: 'apq';
  readonly retryOnNotFound: boolean;
}

export type PersistedQueryConfig = boolean | PersistedQueryOptions;

export interface PersistedQueryOptions {
  readonly retryOnNotFound?: boolean;
}

export interface TransportResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
  readonly hasNext?: boolean;
  readonly patches?: AsyncIterable<IncrementalPatch>;
}

export interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** The transport seam. Always receives a signal; must reject with an AbortError when aborted. */
export type TransportFn = (
  request: TransportRequest,
  signal: AbortSignal,
) => Promise<TransportResponse>;

export type SubscribeFn = (
  request: TransportRequest,
  handlers: {
    readonly next: (value: TransportResponse) => void;
    readonly error: (error: unknown) => void;
    readonly complete: () => void;
  },
) => () => void;

export interface SubscriptionHandlers<TData = unknown> {
  next(result: QueryResult<TData>): void;
  payload?(result: QueryResult<TData>): void;
  open?(): void;
  close?(): void;
}

export interface ClientConfig {
  readonly fetch: TransportFn;
  readonly name?: string;
  readonly subscribe?: SubscribeFn;
  readonly cache?: Cache;
  readonly plugins?: readonly ClientPlugin[];
  readonly cachePolicy?: CachePolicy;
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  readonly staleTime?: number | 'infinite';
  readonly gc?: CacheGcConfig;
  readonly schemaHash?: string;
  readonly scope?: string;
  readonly enabled?: boolean;
  readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
  readonly throwOnError?: boolean;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
  readonly fetchMissing?: boolean;
  readonly persistedQueries?: PersistedQueryConfig;
  /**
   * Optional runtime capability hooks forwarded to `Cache` and `Client`. Omitting this on
   * `new Client()` / `createClient()` defaults to full behavior; `createModularClient()` enables
   * only the hooks passed here.
   */
  readonly capabilities?: RuntimeCapabilities;
}

export interface ResolvedClientConfig extends ClientConfig {
  readonly cache: Cache;
  readonly plugins: readonly ClientPlugin[];
  readonly cachePolicy: CachePolicy;
  readonly keys: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys: readonly string[];
  readonly scalars: ScalarCodecs;
  readonly enabled: boolean;
  readonly lifecycle: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
  readonly fetchMissing: boolean;
  readonly persistedQueries?: ResolvedPersistedQueryConfig;
}

/**
 * The capability-trimmed client without eager imports of optional subsystems.
 *
 * Use `createModularClient(config)` for modular bundles, or `new Client(config)` / `createClient`
 * for backward-compatible full defaults.
 */
export class CoreClient {
  readonly cache: Cache;
  readonly config: ResolvedClientConfig;

  constructor(config: ClientConfig) {
    if (Reflect.get(config, 'partial') !== undefined) {
      throw new Error(
        'ClientConfig.partial was removed; mark individual queries or fragments with @partial instead.',
      );
    }
    const capabilities = resolveModularRuntimeCapabilities(config.capabilities);
    const cache: Cache =
      config.cache ??
      new CoreCache({
        ...(config.keys === undefined ? {} : { keys: config.keys }),
        ...(config.defaultKeys === undefined ? {} : { defaultKeys: config.defaultKeys }),
        ...(config.mergeTypes === undefined ? {} : { mergeTypes: config.mergeTypes }),
        ...(config.scalars === undefined ? {} : { scalars: config.scalars }),
        ...(config.staleTime === undefined ? {} : { staleTime: config.staleTime }),
        ...(config.gc === undefined ? {} : { gc: config.gc }),
        ...(config.schemaHash === undefined ? {} : { schemaHash: config.schemaHash }),
        ...(config.scope === undefined ? {} : { scope: config.scope }),
        capabilities,
      });
    this.cache = cache;
    setClientCapabilities(this, capabilities);
    const persisted = CAP_APQ ? resolvePersistedQueries(config.persistedQueries) : undefined;
    const { persistedQueries: _configured, ...rest } = config;
    this.config = {
      ...rest,
      cache,
      plugins: config.plugins ?? [],
      cachePolicy: config.cachePolicy ?? 'CacheOrNetwork',
      keys: config.keys ?? {},
      defaultKeys: config.defaultKeys ?? ['id'],
      scalars: config.scalars ?? {},
      enabled: config.enabled ?? true,
      lifecycle: config.lifecycle ?? createQueryLifecycle,
      throwOnError: config.throwOnError ?? true,
      refetchOnFocus: config.refetchOnFocus ?? false,
      refetchOnReconnect: config.refetchOnReconnect ?? false,
      fetchMissing: config.fetchMissing ?? false,
      ...(persisted === undefined ? {} : { persistedQueries: persisted }),
    };
    const requests = new RequestRegistry();
    const stores = new Set<DocumentStore>();
    const cleanups = new Set<() => void>();
    const storePolicies = new WeakMap<DocumentStore, StoreRefetchPolicy>();
    const fragmentStatus = CAP_FRAGMENTS ? new FragmentStatusTracker() : null;
    const windowRefetch = CAP_WINDOW_REFETCH
      ? (capabilities.windowRefetch?.create({
          client: this,
          stores,
          storePolicies,
        }) ?? null)
      : null;
    const internals: ClientInternals = {
      requests,
      stack: new DisposalStack(),
      stores,
      cleanups,
      storePolicies,
      windowRefetch,
      fragmentStatus,
      capabilities,
      disposed: false,
    };
    cache.onDataCleared(() => {
      if (CAP_REFETCH) {
        capabilities.refetch?.reset(this);
      }
      if (CAP_FRAGMENTS) {
        fragmentStatus?.clear();
      }
      if (CAP_DEFER) {
        capabilities.clientDefer?.clear(this);
      }
      requests.abortAll();
      for (const store of Array.from(stores)) {
        store.clearRetainedData();
        if (store.kind === 'query' && store.subscriberCount > 0 && store.enabled) {
          void store.send().catch(() => undefined);
        }
      }
    });
    clientInternals.set(this, internals);
    Object.defineProperty(this, CLIENT_TARGET, {
      get: () => this,
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(this, '__v_skip', {
      value: true,
      enumerable: false,
      writable: false,
      configurable: true,
    });
    if (CAP_WINDOW_REFETCH) {
      windowRefetch?.sync();
    }
  }

  /** Monotonic counter bumped whenever a notification flush completes (the cache's counter). */
  get epoch(): number {
    return this.cache.epoch;
  }

  /** Constructs a store without sending anything (Houdini's `observe`). */
  observe<TData>(options: ObserveOptions<TData>): DocumentStore<TData> {
    assertAlive(this, 'observe');
    const store = new DocumentStore<TData>({
      client: this,
      artifact: options.artifact,
      plugins: pluginsFor(this, options.artifact.kind),
      ...(options.variables === undefined ? {} : { variables: options.variables }),
      ...(options.initialValue === undefined ? {} : { initialValue: options.initialValue }),
      ...(options.fetching === undefined ? {} : { fetching: options.fetching }),
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
      ...(options.policy === undefined ? {} : { policy: options.policy }),
      ...(options.reference === undefined ? {} : { reference: options.reference }),
    });
    retainStore(this, store, {
      ...(options.refetchOnFocus === undefined ? {} : { refetchOnFocus: options.refetchOnFocus }),
      ...(options.refetchOnReconnect === undefined
        ? {}
        : { refetchOnReconnect: options.refetchOnReconnect }),
    });
    return store;
  }

  /** A complete one-shot cache hit needs no live subscription. Other requests use the lifecycle. */
  query<TData, TInput = unknown>(
    artifact: Artifact<'query', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
      : [options: TypedQueryOptions<TInput>]
  ): Promise<QueryResult<TData>>;
  query<TData, TInput extends Variables>(
    artifact: Artifact<'query', TData, TInput>,
    options: Omit<QueryOptions<TInput>, 'variables'> & { readonly variables: TInput },
  ): Promise<QueryResult<TData>>;
  async query<TData>(
    artifact: Artifact<'query', TData>,
    options: QueryOptions = {},
  ): Promise<QueryResult<TData>> {
    assertAlive(this, 'query');
    if (
      this.config.lifecycle === createQueryLifecycle &&
      this.config.plugins.length === 0 &&
      (!DEV || (!observerPlugins.has(this) && !hasTraceObservers(this))) &&
      options.setup !== true &&
      options.sendOptions === undefined &&
      options.signal === undefined &&
      artifact.deferred === undefined &&
      artifact.enableLoadingState === undefined &&
      resolveCachePolicy(options.policy, artifact, this.config.cachePolicy) === 'CacheOrNetwork' &&
      clientRequests(this).size === 0
    ) {
      const variables = marshalInputsWith(
        artifact,
        options.variables,
        this.config.scalars,
        cacheCapabilitiesOf(this.cache).scalars,
      );
      const hit = readDocument<TData>(this.cache, artifact, variables);
      if (hit.hasData && !hit.fetchPartial && !hit.stale) {
        const epoch = this.cache.dataEpoch;
        await Promise.resolve();
        assertAlive(this, 'query');
        if (this.cache.dataEpoch !== epoch) return emptyResult(variables);
        return cachedResult(this.cache, hit, variables, artifact.partial === true);
      }
    }
    const lifecycle = lifecycleFor(this, artifact, options.variables, { awaitNetwork: true });
    try {
      const result = await lifecycle.fetch(options.variables ?? {}, queryOptionsOf(options));
      if (options.signal?.aborted === true) {
        throw abortReasonOf(options.signal);
      }
      if (isClientDisposed(this)) {
        throw new ClientDisposedError(
          'The client was disposed while this query was in flight (FLM4006).',
          { hint: 'keep one client per app (or per SSR request) alive for the whole request' },
        );
      }
      return result;
    } finally {
      lifecycle.dispose();
    }
  }

  /** One-shot mutation sharing the layer and deduplication contracts of stores. */
  mutate<TData, TInput = unknown>(
    artifact: Artifact<'mutation', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [
          options?: Omit<MutationOptions<ResolvedArtifactInput<TInput>>, 'variables'> & {
            readonly variables?: ResolvedArtifactInput<TInput>;
          },
        ]
      : [options: MutationOptions<ResolvedArtifactInput<TInput>>]
  ): Promise<QueryResult<TData>>;
  mutate<TData, TInput extends Variables>(
    artifact: Artifact<'mutation', TData, TInput>,
    options: MutationOptions<TInput>,
  ): Promise<QueryResult<TData>>;
  async mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    options: Omit<MutationOptions, 'variables'> & { readonly variables?: Variables } = {},
  ): Promise<QueryResult<TData>> {
    assertAlive(this, 'mutate');
    const variables = options.variables ?? {};
    if (
      !BROWSER_PROD &&
      options.optimistic === undefined &&
      options.signal === undefined &&
      options.context === undefined &&
      options.headers === undefined &&
      this.config.lifecycle === createQueryLifecycle &&
      this.config.plugins.length === 0 &&
      (!DEV || (!observerPlugins.has(this) && !hasTraceObservers(this))) &&
      this.config.enabled &&
      this.config.persistedQueries === undefined &&
      artifact.deferred === undefined &&
      (artifact.policy ?? 'NetworkOnly') === 'NetworkOnly' &&
      clientRequests(this).size === 0
    ) {
      return sendMutation(this, artifact, variables);
    }
    const lifecycle = lifecycleFor(this, artifact, variables, { awaitNetwork: true });
    try {
      const optimistic = options.optimistic;
      const result = await lifecycle.fetch(variables, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.context === undefined ? {} : { context: options.context }),
        ...(options.headers === undefined ? {} : { headers: options.headers }),
        ...(DEV && options.cause !== undefined ? { cause: options.cause } : {}),
        ...(optimistic === undefined ? {} : { sendOptions: { optimistic } }),
      });
      if (options.signal?.aborted === true) {
        throw abortReasonOf(options.signal);
      }
      return result;
    } finally {
      lifecycle.dispose();
    }
  }

  /** Opens the subscription transport for a store and returns its close function (§8.6). */
  declare subscribe: {
    <TData, TInput = unknown>(
      artifact: Artifact<'subscription', TData, TInput>,
      options: TypedQueryOptions<TInput>,
      handlers: SubscriptionHandlers<TData>,
    ): () => void;
    <TData, TInput extends Variables>(
      artifact: Artifact<'subscription', TData, TInput>,
      options: Omit<QueryOptions<TInput>, 'variables'> & { readonly variables: TInput },
      handlers: SubscriptionHandlers<TData>,
    ): () => void;
    <TData, TInput = unknown>(
      artifact: Artifact<'subscription', TData, TInput>,
      ...args: OptionalArtifactInput<TInput> extends true
        ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
        : [options: TypedQueryOptions<TInput>]
    ): () => void;
    <TData, TInput extends Variables>(
      artifact: Artifact<'subscription', TData, TInput>,
      options: Omit<QueryOptions<TInput>, 'variables'> & { readonly variables: TInput },
    ): () => void;
  };

  /** Masked read of a fragment from either a raw `FragmentReference` or a masked `$key` value. */
  readFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
  ): QueryResult<TData> {
    if (!CAP_FRAGMENTS) {
      return emptyResult<TData>(null);
    }
    assertAlive(this, 'readFragment');
    this.cache.registerFragment(artifact.name, artifact.selection);
    const resolved = resolveFragmentReference(artifact, reference);
    if (resolved === null) {
      return emptyResult<TData>(null);
    }
    return readFragmentSnapshot(this.cache, artifact, resolved, null, null).result;
  }

  /** Writes `data` into the normalized cache through `artifact`'s selection on `reference`. */
  writeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | RecordId | null | undefined,
    data: Partial<TData> | Readonly<Record<string, unknown>>,
  ): void {
    if (!CAP_FRAGMENTS) {
      return;
    }
    assertAlive(this, 'writeFragment');
    this.cache.registerFragment(artifact.name, artifact.selection);
    const resolved =
      typeof reference === 'string'
        ? reference.length === 0
          ? null
          : { parent: reference, variables: {} }
        : resolveFragmentReference(artifact, reference);
    if (resolved === null) {
      return;
    }
    writeDocument(this.cache, artifact, data, resolved.variables, { parent: resolved.parent });
  }

  /** The subscription form of `readFragment`. */
  subscribeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
    listener: (result: QueryResult<TData>) => void,
  ): () => void {
    if (!CAP_FRAGMENTS) {
      return () => {};
    }
    assertAlive(this, 'subscribeFragment');
    this.cache.registerFragment(artifact.name, artifact.selection);
    const resolved = resolveFragmentReference(artifact, reference);
    if (resolved === null) {
      listener(emptyResult<TData>(null));
      return () => {};
    }
    let retained: TData | null = null;
    let previous: TData | null = null;
    const emit = (): void => {
      const next = readFragmentSnapshot(this.cache, artifact, resolved, retained, previous);
      retained = next.retained;
      previous = next.previous;
      listener(next.result);
    };
    emit();
    const stopClear = this.cache.onDataCleared(() => {
      retained = null;
      previous = null;
      emit();
    });
    const stopSub = this.cache.subscribe({
      key: fragmentSubscriptionKey(resolved, artifact.hash),
      rootType: artifact.rootType,
      selection: artifact.selection,
      parentID: resolved.parent,
      variables: () => resolved.variables,
      onMessage: () => emit(),
      ...(artifact.scalars === undefined ? {} : { scalars: artifact.scalars }),
    });
    return () => {
      stopClear();
      stopSub();
    };
  }

  /** Reads the current in-flight pending and settled error state for one fragment reference. */
  declare fragmentStatus: (
    fragmentName: string,
    reference: FragmentReference | null | undefined,
  ) => FragmentStatus;

  /** Subscribes to in-flight pending and settled error changes for one fragment reference. */
  declare subscribeFragmentStatus: (
    fragmentName: string,
    reference: FragmentReference,
    listener: (status: FragmentStatus) => void,
  ) => () => void;

  /** Reads per-occurrence deferred state (`deferred`, `hasNext`, `errors`) for a fragment. */
  declare fragmentDeferredState: (
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
  ) => FragmentDeferredSnapshot;

  /** Subscribes to per-occurrence deferred state changes for one fragment reference. */
  declare subscribeFragmentDeferred: (
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    listener: (snapshot: FragmentDeferredSnapshot) => void,
  ) => () => void;

  /** Fetches active client-mode `@defer` spreads owned by a fragment artifact on `reference.parent`. */
  declare fetchFragmentDeferred: (
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
  ) => Promise<void>;

  /** `true` when `label` on `artifact` can be retried individually via its keyed refetch companion. */
  declare canRetryFragmentDeferred: (
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
    label: string,
  ) => boolean;

  /** Retries a single failed `@defer` fragment occurrence via its keyed refetch companion. */
  declare retryFragmentDeferred: (
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<void>;

  /** `true` when query-owned `@defer` `label` can be retried individually via its refetch companion. */
  declare canRetryQueryDeferred: (
    artifact: Artifact<'query'>,
    variables: Variables,
    label: string,
  ) => boolean;

  /** Retries a single failed query-owned `@defer` label via its keyed refetch companion. */
  declare retryQueryDeferred: <TData>(
    store: DocumentStore<TData>,
    artifact: Artifact<'query', TData>,
    variables: Variables,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<void>;

  /** Serializes still-pending `@defer` occurrences for SSR-to-browser handoff. */
  declare serializePendingDeferred: () => readonly SerializedDeferredOccurrence[];

  /** Hydrates SSR-pending `@defer` and `@stream` occurrences. */
  declare hydratePendingDeferred: (
    entries: readonly SerializedDeferredOccurrence[] | undefined,
  ) => void;

  /** Creates a request-scoped streaming SSR `@defer`/`@stream` controller. */
  declare createSsrStream: (options?: SsrStreamOptions) => SsrDeferredStream;

  /** Applies one streamed SSR `@defer`/`@stream` patch on the browser. */
  declare applyStreamPatch: (
    patch: SerializedStreamPatch,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;

  /** The masked cache read of a document, as a `QueryResult` a composable can seed from. */
  readQuery<TData>(artifact: Artifact<'query', TData>, variables: Variables): QueryResult<TData> {
    assertAlive(this, 'readQuery');
    const resolved = marshalInputsWith(
      artifact,
      variables,
      this.config.scalars,
      cacheCapabilitiesOf(this.cache).scalars,
    );
    const deferCap = CAP_DEFER ? internalsOf(this, 'readQuery').capabilities.clientDefer : null;
    const tracker = CAP_DEFER ? (deferCap?.trackerIfActive(this) ?? null) : null;
    const queryKey =
      !CAP_DEFER || tracker === null ? '' : `${artifact.hash}::${stableStringify(resolved)}`;
    const activeRequestId = CAP_DEFER ? tracker?.queryRequestId(queryKey) : undefined;
    const hydratedRequestId = CAP_DEFER ? tracker?.hydratedRequestId() : undefined;
    const deferredRequestId = activeRequestId ?? hydratedRequestId;
    const read = readDocument<TData>(
      this.cache,
      artifact,
      resolved,
      !CAP_DEFER || deferredRequestId === undefined ? undefined : { deferredRequestId },
    );
    const partialOk = artifact.partial === true;
    const loadingCap = CAP_LOADING ? cacheCapabilitiesOf(this.cache).loading : null;
    const exposed = resolveExposedData({
      read,
      partialAllowed: partialOk,
      allowLoadingFrame: false,
      retained: null,
      optimistic: this.cache.storage.layers.length > 1,
      artifactName: artifact.name,
      ...(CAP_LOADING && loadingCap !== null ? { isLoadingFrame: loadingCap.isLoadingFrame } : {}),
    });
    const base = cachedResult(this.cache, { ...read, data: exposed.data }, resolved, partialOk);
    if (!CAP_DEFER) {
      return base;
    }
    const queryDeferred =
      tracker === null ? null : tracker.statusForQuery(this.cache, artifact, resolved, queryKey);
    if (queryDeferred === null) {
      return base;
    }
    return Object.freeze({
      ...base,
      hasNext: queryDeferred.hasNext,
      deferred: queryDeferred.deferred,
      ...(queryDeferred.errors !== null && base.errors === null
        ? { errors: queryDeferred.errors }
        : {}),
    });
  }

  /** The unmasked connection snapshot of an artifact's paginated field (§6.8). */
  declare readConnection: <TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ) => ConnectionSnapshot;

  /** Fetches the next page into the cache; `cursorHandlers` owns the cursor arithmetic (§6.8). */
  declare fetchNextPage: (artifact: Artifact, variables: Variables) => Promise<void>;

  /** Fetches the previous page into the cache (§6.8). */
  declare fetchPreviousPage: (artifact: Artifact, variables: Variables) => Promise<void>;

  /** Fetches one page of a paginated fragment through its companion document (§6.8, §7.3). */
  declare fetchFragmentPage: (
    companion: Artifact,
    reference: FragmentReference,
    direction: 'forward' | 'backward',
    pageVariables: Variables,
  ) => Promise<void>;

  /** Fetches only the missing fields of `artifact` for `reference` via its refetch companion. */
  declare fetchMissingFields: <TKey = unknown>(
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ) => Promise<readonly GraphQLResponseError[]>;

  /** Refetches a fragment through its refetch companion query. */
  declare refetchFragment: (
    companion: Artifact<'query'>,
    reference: FragmentReference,
    variables?: Variables,
    options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
  ) => Promise<QueryResult>;

  /** The one wire format (§6.10). */
  declare serialize: () => SerializedCache;

  /** The changes since the previous call (§6.10). */
  declare serializeChanges: () => SerializedChanges;

  /** `true` when `Client.serializeChanges` would report anything, without draining it. */
  declare hasSerializedChanges: () => boolean;

  declare hydrate: (snapshot: SerializedCache, options?: HydrateOptions) => void;

  /** Fills the cache from a serialized snapshot without replacing records it already holds (§6.10). */
  declare hydrateMissing: (
    snapshot: SerializedCache,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;

  /** Deliver coalesced notifications now instead of on the next microtask. */
  flushNow(): void {
    this.cache.flush();
  }

  /** Register a disposable that outlives no component (detached composable use). */
  retain(disposable: { dispose(): void }): void {
    internalsOf(this, 'retain').stack.push(() => disposable.dispose());
  }

  /** Aborts every request, tears every store down, runs the stack LIFO and empties the cache. */
  dispose(): void {
    const internals = internalsOf(this, 'dispose');
    if (internals.disposed) {
      return;
    }
    internals.disposed = true;
    if (CAP_REFETCH) {
      internals.capabilities.refetch?.dispose(this);
    }
    if (CAP_WINDOW_REFETCH) {
      internals.windowRefetch?.dispose();
    }
    if (CAP_FRAGMENTS) {
      internals.fragmentStatus?.clear();
    }
    if (CAP_DEFER) {
      internals.capabilities.clientDefer?.dispose(this);
    }
    for (const store of Array.from(internals.stores)) {
      store.cleanup();
    }
    internals.stores.clear();
    internals.requests.abortAll();
    let failure: unknown;
    for (const cleanup of Array.from(internals.cleanups)) {
      try {
        cleanup();
      } catch (error) {
        failure ??= error;
      }
    }
    internals.cleanups.clear();
    try {
      internals.stack.dispose();
    } catch (error) {
      failure ??= error;
    } finally {
      this.cache.dispose();
    }
    if (failure !== undefined) {
      throw failure;
    }
  }
}

if (CAP_FRAGMENTS) {
  Object.assign(CoreClient.prototype, {
    fragmentStatus(
      this: CoreClient,
      fragmentName: string,
      reference: FragmentReference | null | undefined,
    ): FragmentStatus {
      assertAlive(this, 'fragmentStatus');
      return internalsOf(this, 'fragmentStatus').fragmentStatus!.status(
        fragmentName,
        reference,
        this.cache,
      );
    },
    subscribeFragmentStatus(
      this: CoreClient,
      fragmentName: string,
      reference: FragmentReference,
      listener: (status: FragmentStatus) => void,
    ): () => void {
      assertAlive(this, 'subscribeFragmentStatus');
      return internalsOf(this, 'subscribeFragmentStatus').fragmentStatus!.subscribe(
        fragmentName,
        reference,
        listener,
        this.cache,
      );
    },
  });
}

if (CAP_SUBSCRIPTIONS) {
  CoreClient.prototype.subscribe = function <TData>(
    this: CoreClient,
    artifact: Artifact<'subscription', TData>,
    options: QueryOptions = {},
    handlers?: SubscriptionHandlers<TData>,
  ): () => void {
    assertAlive(this, 'subscribe');
    const internals = internalsOf(this, 'subscribe');
    if (internals.capabilities.subscriptions === null) {
      throw missingCapabilityError('subscriptions', 'Client.subscribe');
    }
    let closed = false;
    let teardown: (() => void) | null = null;
    const close = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      internals.cleanups.delete(close);
      teardown?.();
    };
    const lifecycle = lifecycleFor(this, artifact, options.variables, {
      ...(handlers?.open === undefined ? {} : { open: () => handlers.open?.() }),
      ...(handlers?.payload === undefined
        ? {}
        : { payload: (result) => handlers.payload?.(result) }),
      close: () => {
        try {
          handlers?.close?.();
        } finally {
          close();
        }
      },
    });
    const off = lifecycle.subscribe((result) => handlers?.next(result));
    teardown = () => {
      off();
      lifecycle.dispose();
    };
    internals.cleanups.add(close);
    void lifecycle.fetch(options.variables ?? {}, queryOptionsOf(options)).catch(() => {});
    return close;
  };
}

if (CAP_DEFER) {
  Object.assign(CoreClient.prototype, {
    fragmentDeferredState(
      this: CoreClient,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference | null | undefined,
    ): FragmentDeferredSnapshot {
      assertAlive(this, 'fragmentDeferredState');
      const cap = internalsOf(this, 'fragmentDeferredState').capabilities.clientDefer;
      return cap === null
        ? IDLE_FRAGMENT_DEFERRED
        : cap.fragmentDeferredState(this, artifact, reference);
    },
    subscribeFragmentDeferred(
      this: CoreClient,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
      listener: (snapshot: FragmentDeferredSnapshot) => void,
    ): () => void {
      assertAlive(this, 'subscribeFragmentDeferred');
      const cap = internalsOf(this, 'subscribeFragmentDeferred').capabilities.clientDefer;
      return cap === null
        ? () => {}
        : cap.subscribeFragmentDeferred(this, artifact, reference, listener);
    },
    async fetchFragmentDeferred(
      this: CoreClient,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
    ): Promise<void> {
      assertAlive(this, 'fetchFragmentDeferred');
      const cap = internalsOf(this, 'fetchFragmentDeferred').capabilities.clientDefer;
      if (cap === null) {
        return;
      }
      await cap.fetchFragmentDeferred(this, artifact, reference);
    },
    canRetryFragmentDeferred(
      this: CoreClient,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference | null | undefined,
      label: string,
    ): boolean {
      assertAlive(this, 'canRetryFragmentDeferred');
      const cap = internalsOf(this, 'canRetryFragmentDeferred').capabilities.clientDefer;
      return cap === null ? false : cap.canRetryFragmentDeferred(this, artifact, reference, label);
    },
    async retryFragmentDeferred(
      this: CoreClient,
      artifact: Artifact<'fragment'>,
      reference: FragmentReference,
      label: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<void> {
      assertAlive(this, 'retryFragmentDeferred');
      const cap = internalsOf(this, 'retryFragmentDeferred').capabilities.clientDefer;
      if (cap === null) {
        return;
      }
      await cap.retryFragmentDeferred(this, artifact, reference, label, options);
    },
    canRetryQueryDeferred(
      this: CoreClient,
      artifact: Artifact<'query'>,
      variables: Variables,
      label: string,
    ): boolean {
      assertAlive(this, 'canRetryQueryDeferred');
      const cap = internalsOf(this, 'canRetryQueryDeferred').capabilities.clientDefer;
      return cap === null ? false : cap.canRetryQueryDeferred(this, artifact, variables, label);
    },
    async retryQueryDeferred<TData>(
      this: CoreClient,
      store: DocumentStore<TData>,
      artifact: Artifact<'query', TData>,
      variables: Variables,
      label: string,
      options?: { readonly signal?: AbortSignal },
    ): Promise<void> {
      assertAlive(this, 'retryQueryDeferred');
      const cap = internalsOf(this, 'retryQueryDeferred').capabilities.clientDefer;
      if (cap === null) {
        return;
      }
      await cap.retryQueryDeferred(this, store, artifact, variables, label, options);
    },
    serializePendingDeferred(this: CoreClient): readonly SerializedDeferredOccurrence[] {
      assertAlive(this, 'serializePendingDeferred');
      return (
        internalsOf(
          this,
          'serializePendingDeferred',
        ).capabilities.clientDefer?.serializePendingDeferred(this) ?? []
      );
    },
    hydratePendingDeferred(
      this: CoreClient,
      entries: readonly SerializedDeferredOccurrence[] | undefined,
    ): void {
      assertAlive(this, 'hydratePendingDeferred');
      internalsOf(this, 'hydratePendingDeferred').capabilities.clientDefer?.hydratePendingDeferred(
        this,
        entries,
      );
    },
    createSsrStream(this: CoreClient, options?: SsrStreamOptions): SsrDeferredStream {
      assertAlive(this, 'createSsrStream');
      const cap = internalsOf(this, 'createSsrStream').capabilities.clientDefer;
      if (cap === null) {
        throw missingCapabilityError('defer', 'Client.createSsrStream');
      }
      return cap.createSsrStream(this, options);
    },
    applyStreamPatch(
      this: CoreClient,
      patch: SerializedStreamPatch,
      options?: Omit<HydrateOptions, 'merge'>,
    ): void {
      assertAlive(this, 'applyStreamPatch');
      internalsOf(this, 'applyStreamPatch').capabilities.clientDefer?.applyStreamPatch(
        this,
        patch,
        options,
      );
    },
  });
}

if (CAP_PAGINATE) {
  Object.assign(CoreClient.prototype, {
    readConnection<TData>(
      this: CoreClient,
      artifact: Artifact<'query', TData>,
      variables: Variables,
    ): ConnectionSnapshot {
      assertAlive(this, 'readConnection');
      const cap = internalsOf(this, 'readConnection').capabilities.clientPages;
      if (cap === null) {
        throw missingCapabilityError('paginate', 'Client.readConnection');
      }
      return cap.readConnection(this, artifact, variables);
    },
    async fetchNextPage(this: CoreClient, artifact: Artifact, variables: Variables): Promise<void> {
      assertAlive(this, 'fetchNextPage');
      const cap = internalsOf(this, 'fetchNextPage').capabilities.clientPages;
      if (cap === null) {
        throw missingCapabilityError('paginate', 'Client.fetchNextPage');
      }
      await cap.fetchPage(this, artifact, variables, 'forward');
    },
    async fetchPreviousPage(
      this: CoreClient,
      artifact: Artifact,
      variables: Variables,
    ): Promise<void> {
      assertAlive(this, 'fetchPreviousPage');
      const cap = internalsOf(this, 'fetchPreviousPage').capabilities.clientPages;
      if (cap === null) {
        throw missingCapabilityError('paginate', 'Client.fetchPreviousPage');
      }
      await cap.fetchPage(this, artifact, variables, 'backward');
    },
    async fetchFragmentPage(
      this: CoreClient,
      companion: Artifact,
      reference: FragmentReference,
      direction: 'forward' | 'backward',
      pageVariables: Variables,
    ): Promise<void> {
      assertAlive(this, 'fetchFragmentPage');
      const cap = internalsOf(this, 'fetchFragmentPage').capabilities.clientPages;
      if (cap === null) {
        throw missingCapabilityError('paginate', 'Client.fetchFragmentPage');
      }
      await cap.fetchFragmentPage(this, companion, reference, direction, pageVariables);
    },
  });
}

if (CAP_REFETCH) {
  Object.assign(CoreClient.prototype, {
    async fetchMissingFields<TKey = unknown>(
      this: CoreClient,
      artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
      reference: FragmentReference | TKey,
      options?: {
        readonly signal?: AbortSignal;
        readonly force?: boolean;
        readonly cause?: RequestCause;
      },
    ): Promise<readonly GraphQLResponseError[]> {
      assertAlive(this, 'fetchMissingFields');
      const cap = internalsOf(this, 'fetchMissingFields').capabilities.refetch;
      if (cap === null) {
        return [];
      }
      return cap.fetchMissingFields(this, artifact, reference, options);
    },
    async refetchFragment(
      this: CoreClient,
      companion: Artifact<'query'>,
      reference: FragmentReference,
      variables: Variables = {},
      options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
    ): Promise<QueryResult> {
      assertAlive(this, 'refetchFragment');
      const cap = internalsOf(this, 'refetchFragment').capabilities.refetch;
      if (cap === null) {
        throw missingCapabilityError('refetch', 'Client.refetchFragment');
      }
      return cap.refetchFragment(this, companion, reference, variables, options);
    },
  });
}

if (CAP_SNAPSHOT) {
  Object.assign(CoreClient.prototype, {
    serialize(this: CoreClient): SerializedCache {
      assertAlive(this, 'serialize');
      return this.cache.serialize();
    },
    serializeChanges(this: CoreClient): SerializedChanges {
      assertAlive(this, 'serializeChanges');
      return this.cache.serializeChanges();
    },
    hasSerializedChanges(this: CoreClient): boolean {
      assertAlive(this, 'hasSerializedChanges');
      return this.cache.hasSerializedChanges();
    },
    hydrate(this: CoreClient, snapshot: SerializedCache, options?: HydrateOptions): void {
      assertAlive(this, 'hydrate');
      this.cache.hydrate(snapshot, options);
    },
    hydrateMissing(
      this: CoreClient,
      snapshot: SerializedCache,
      options?: Omit<HydrateOptions, 'merge'>,
    ): void {
      assertAlive(this, 'hydrateMissing');
      this.cache.hydrateMissing(snapshot, options);
    },
  });
}

/** Creates a capability-trimmed `Client` containing only the hooks supplied in `config.capabilities`. */
export function createModularClient(config: ClientConfig): CoreClient {
  return new CoreClient(config);
}

/** The clients of a multi-client app, keyed by their generated names (`spec/spec.md` §4.10). */
export type FlammeClients<N extends string = string> = Readonly<Record<N, CoreClient>>;

/** How a composable and a generated route loader resolve a client by name. */
export interface ClientResolver {
  (name?: string): CoreClient;
  readonly clients: FlammeClients;
  readonly names: readonly string[];
  readonly default: CoreClient | undefined;
}

/** Builds the resolver a multi-client app hands its composables and its router. */
export function createClientResolver<N extends string>(
  clients: FlammeClients<N>,
  defaultName?: string,
  single?: CoreClient,
): ClientResolver {
  if (!CAP_MULTI_CLIENT) {
    return Object.assign(
      (): CoreClient => {
        if (single === undefined) {
          throw new Error('No flamme client is available.');
        }
        return single;
      },
      { clients, names: [] as readonly string[], default: single },
    );
  }
  const names = Object.keys(clients);
  const byName: Readonly<Record<string, CoreClient | undefined>> = clients;
  const fallbackName = defaultName ?? names[0];
  const fallback = (fallbackName === undefined ? undefined : byName[fallbackName]) ?? single;
  const resolve = (name?: string): CoreClient => {
    if (name === undefined) {
      if (fallback === undefined) {
        throw new Error(
          'No flamme client is available: build the app with createFlamme({ fetch }) or ' +
            'createFlamme({ clients }) before using a composable.',
        );
      }
      return fallback;
    }
    const client = byName[name];
    if (client === undefined) {
      throw new Error(
        `Unknown flamme client "${name}": this app has ${names.map((entry) => `"${entry}"`).join(', ')}. ` +
          'A document compiled for a client the app does not register would be sent to the wrong endpoint.',
      );
    }
    return client;
  };
  return Object.assign(resolve, { clients, names, default: fallback });
}

function resolvePersistedQueries(
  config: PersistedQueryConfig | undefined,
): ResolvedPersistedQueryConfig | undefined {
  if (config === undefined || config === false) {
    return undefined;
  }
  if (config === true) {
    return { mode: 'apq', retryOnNotFound: true };
  }
  return { mode: 'apq', retryOnNotFound: config.retryOnNotFound ?? true };
}

export interface ObserveOptions<TData> {
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly enabled?: boolean | (() => boolean);
  readonly policy?: CachePolicy;
  readonly reference?: FragmentReference;
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
}

export type ResolvedArtifactInput<TInput> = unknown extends TInput
  ? Variables
  : [TInput] extends [never]
    ? Variables
    : TInput extends Variables
      ? TInput
      : Variables;

export type OptionalArtifactInput<TInput> =
  Record<never, never> extends ResolvedArtifactInput<TInput> ? true : false;

export interface QueryOptions<TInput = Variables> {
  readonly variables?: TInput;
  readonly policy?: CachePolicy;
  readonly setup?: boolean;
  readonly signal?: AbortSignal;
  readonly fetch?: TransportFn;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: RequestCause;
  readonly onFirstPayload?: (result: QueryResult) => void;
  readonly sendOptions?: {
    readonly silenceEcho?: boolean;
    readonly cacheParams?: {
      readonly disableSubscriptions?: boolean;
      readonly applyUpdates?: readonly ('append' | 'prepend')[];
    };
    readonly optimistic?: Readonly<Record<string, unknown>>;
    readonly persistMaxAge?: number;
  };
}

export type TypedQueryOptions<TInput> =
  OptionalArtifactInput<TInput> extends true
    ? QueryOptions<ResolvedArtifactInput<TInput>>
    : Omit<QueryOptions<ResolvedArtifactInput<TInput>>, 'variables'> & {
        readonly variables: ResolvedArtifactInput<TInput>;
      };

export interface MutationOptions<TInput = Variables> {
  readonly variables: TInput;
  readonly optimistic?: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: RequestCause;
}

interface StoreRefetchPolicy {
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
}

interface ClientInternals {
  readonly requests: RequestRegistry;
  readonly stack: DisposalStack;
  readonly stores: Set<DocumentStore>;
  readonly cleanups: Set<() => void>;
  readonly storePolicies: WeakMap<DocumentStore, StoreRefetchPolicy>;
  readonly windowRefetch: WindowRefetchCoordinator | null;
  readonly fragmentStatus: FragmentStatusTracker | null;
  readonly capabilities: ResolvedRuntimeCapabilities;
  disposed: boolean;
}

const CLIENT_TARGET: unique symbol = Symbol('flamme.clientTarget');
const clientInternals = new WeakMap<CoreClient, ClientInternals>();

function internalsOf(client: CoreClient, member: string): ClientInternals {
  const direct = clientInternals.get(client);
  if (direct !== undefined) {
    return direct;
  }
  const target: unknown = Reflect.get(client, CLIENT_TARGET);
  const internals = target instanceof CoreClient ? clientInternals.get(target) : undefined;
  if (internals === undefined) {
    throw new Error(
      `Client.${member} needs a client built by createClient (or new Client); this object is a double.`,
    );
  }
  return internals;
}

/** `true` when `client.dispose()` has run and every further store call must throw FLM4006. */
export function isClientDisposed(client: CoreClient): boolean {
  return internalsOf(client, 'disposed').disposed;
}

/** The client's in-flight request table; the lifecycle dedupes through it (§5.6). */
export function clientRequests(client: CoreClient): RequestRegistry {
  return internalsOf(client, 'requests').requests;
}

/** Registers a live store so `dispose()` can tear it down. */
export function retainStore(
  client: CoreClient,
  store: DocumentStore,
  policy?: StoreRefetchPolicy,
): void {
  const internals = internalsOf(client, 'retainStore');
  internals.stores.add(store);
  if (policy !== undefined) {
    internals.storePolicies.set(store, policy);
  }
  if (CAP_WINDOW_REFETCH) {
    internals.windowRefetch?.sync();
  }
}

/** Removes a store that cleaned itself up from the teardown set. */
export function releaseStore(client: CoreClient, store: DocumentStore): void {
  const internals = internalsOf(client, 'releaseStore');
  internals.stores.delete(store);
  if (CAP_WINDOW_REFETCH) {
    internals.windowRefetch?.sync();
  }
}

const observerPlugins = new WeakMap<CoreClient, Set<ClientPlugin>>();

/** Attaches an observation plugin (such as Vue DevTools) to `client` without mutating `config.plugins`. */
export function attachObserverPlugin(client: CoreClient, plugin: ClientPlugin): () => void {
  let set = observerPlugins.get(client);
  if (set === undefined) {
    set = new Set();
    observerPlugins.set(client, set);
  }
  set.add(plugin);
  return () => {
    set.delete(plugin);
    if (set.size === 0) {
      observerPlugins.delete(client);
    }
  };
}

/** The default plugin list for one artifact kind, with this client's user plugins (§5.2). */
export function pluginsFor(client: CoreClient, kind: ArtifactKind): readonly ClientPlugin[] {
  const observers = DEV ? observerPlugins.get(client) : undefined;
  const userPlugins =
    observers === undefined || observers.size === 0
      ? client.config.plugins
      : [...client.config.plugins, ...observers];
  let kindPlug: ClientPlugin;
  if (kind === 'mutation') {
    kindPlug = mutationPlugin();
  } else if (CAP_FRAGMENTS && kind === 'fragment') {
    kindPlug = fragmentPlugin();
  } else if (CAP_SUBSCRIPTIONS && kind === 'subscription') {
    const subCap = clientCapabilitiesOf(client).subscriptions;
    if (subCap === null) {
      throw missingCapabilityError('subscriptions', 'pluginsFor(subscription)');
    }
    kindPlug = subCap.plugin();
  } else {
    kindPlug = queryPlugin();
  }
  return [
    cachePlugin(),
    fetchPlugin(),
    kindPlug,
    ...userPlugins,
    throwOnError({ enabled: client.config.throwOnError ?? true }),
  ];
}

function readFragmentSnapshot<TData>(
  cache: Cache,
  artifact: Artifact<'fragment', TData>,
  resolved: FragmentReference,
  retained: TData | null,
  previous: TData | null,
): {
  readonly result: QueryResult<TData>;
  readonly retained: TData | null;
  readonly previous: TData | null;
} {
  const read = readDocument<TData>(cache, artifact, resolved.variables, {
    parent: resolved.parent,
    ...(previous === null ? {} : { previous }),
    ...(CAP_DEFER && resolved.deferredOccurrence !== undefined
      ? {
          deferredRequestId: resolved.deferredOccurrence.requestId,
          deferredBasePath: resolved.deferredOccurrence.path,
        }
      : {}),
  });
  const partialOk = artifact.partial === true;
  const loadingCap = CAP_LOADING ? cacheCapabilitiesOf(cache).loading : null;
  const exposed = resolveExposedData({
    read,
    partialAllowed: partialOk,
    allowLoadingFrame: CAP_LOADING && artifact.enableLoadingState !== undefined,
    retained,
    optimistic: cache.storage.layers.length > 1,
    artifactName: artifact.name,
    ...(CAP_LOADING && loadingCap !== null ? { isLoadingFrame: loadingCap.isLoadingFrame } : {}),
  });
  return {
    retained: exposed.nextRetained,
    previous: exposed.data,
    result: freezeResult<TData>({
      data: exposed.data,
      errors: null,
      fetching: false,
      partial: reportPartial(read.partial, partialOk),
      stale: read.stale,
      source: 'cache',
      variables: resolved.variables,
      extensions: null,
      hasNext: false,
      deferred: NO_DEFERRED,
    }),
  };
}

function cachedResult<TData>(
  cache: Cache,
  read: DocumentRead<TData>,
  resolved: Variables,
  partialAllowed: boolean,
): QueryResult<TData> {
  if (
    !read.partial &&
    read.data !== null &&
    (!CAP_LOADING || !isLoadingFrameFor(cache, read.data))
  ) {
    markCompleteSnapshot(read.data);
  }
  return freezeResult<TData>({
    data: read.data,
    errors: null,
    fetching: false,
    partial: reportPartial(read.partial, partialAllowed),
    stale: read.stale,
    source: 'cache',
    variables: resolved,
    extensions: null,
    hasNext: false,
    deferred: NO_DEFERRED,
  });
}

function assertAlive(client: CoreClient, member: string): void {
  if (isClientDisposed(client)) {
    throw new ClientDisposedError(
      `Client.${member} was called on a client that has been disposed (FLM4006).`,
      { hint: 'create one client per app (or per SSR request) and keep it alive for that request' },
    );
  }
}

/** The lifecycle one one-shot call or page request runs on. */
export function lifecycleFor<TData>(
  client: CoreClient,
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables | undefined,
  hooks?: {
    readonly open?: () => void;
    readonly close?: () => void;
    readonly payload?: (result: QueryResult<TData>) => void;
    readonly awaitNetwork?: boolean;
  },
): QueryLifecycle<TData> {
  return client.config.lifecycle({
    client,
    artifact,
    plugins:
      artifact.kind === 'query' &&
      client.config.lifecycle === createQueryLifecycle &&
      client.config.plugins.length === 0 &&
      (!DEV || !observerPlugins.has(client))
        ? [
            cachePlugin(),
            fetchPlugin(),
            throwOnError({ enabled: client.config.throwOnError ?? true }),
          ]
        : pluginsFor(client, artifact.kind),
    requests: clientRequests(client),
    ...(variables === undefined ? {} : { variables }),
    ...(hooks?.open === undefined ? {} : { onSubscriptionOpen: hooks.open }),
    ...(hooks?.close === undefined ? {} : { onSubscriptionClose: hooks.close }),
    ...(hooks?.payload === undefined ? {} : { onSubscriptionPayload: hooks.payload }),
    ...(hooks?.awaitNetwork === true ? { awaitNetwork: true } : {}),
  });
}

/** Returns this client's per-fragment request/error tracker, or `null` when fragments are pruned. */
export function clientFragmentStatus(client: CoreClient): FragmentStatusTracker | null {
  return CAP_FRAGMENTS ? internalsOf(client, 'fragmentStatus').fragmentStatus : null;
}

function queryOptionsOf(options: QueryOptions): QueryOptions {
  return {
    ...(options.variables === undefined ? {} : { variables: options.variables }),
    ...(options.policy === undefined ? {} : { policy: options.policy }),
    ...(options.setup === true ? { setup: true } : {}),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(DEV && options.cause !== undefined ? { cause: options.cause } : {}),
    ...(options.onFirstPayload === undefined ? {} : { onFirstPayload: options.onFirstPayload }),
    ...(options.sendOptions === undefined ? {} : { sendOptions: options.sendOptions }),
  };
}

function abortReasonOf(signal: AbortSignal): unknown {
  const reason: unknown = signal.reason;
  if (reason !== undefined) {
    return reason;
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function resolveFragmentReference(artifact: Artifact, value: unknown): FragmentReference | null {
  const unwrapped = unwrapFragmentReference(artifact, value);
  if (
    DEV &&
    unwrapped.ref === null &&
    !unwrapped.excluded &&
    value !== null &&
    value !== undefined
  ) {
    devWarn(
      `The reference for fragment "${artifact.name}" is not a { parent, variables } payload (FLM4002).`,
      'read the fragment through the ` $fragments` entry the parent result carries',
    );
  }
  return unwrapped.ref;
}

/** Extracts a `FragmentReference` from either a raw reference or a masked `$key` container. */
export function unwrapFragmentReference(
  artifact: Artifact,
  value: unknown,
): { readonly ref: FragmentReference | null; readonly excluded: boolean } {
  if (isFragmentRef(value)) {
    return { ref: value, excluded: false };
  }
  if (typeof value === 'object' && value !== null && fragmentKey in value) {
    const marker = Reflect.get(value, fragmentKey);
    if (typeof marker === 'object' && marker !== null && Object.hasOwn(marker, artifact.name)) {
      const entry = Reflect.get(marker, artifact.name);
      if (entry === undefined) {
        return { ref: null, excluded: true };
      }
      if (isFragmentRef(entry)) {
        return { ref: entry, excluded: false };
      }
    }
  }
  return { ref: null, excluded: false };
}

/** A result for a fragment with no reference (or an absent fragment spread): no data, no errors. */
export function emptyResult<TData>(variables: Variables | null): QueryResult<TData> {
  return freezeResult<TData>({
    data: null,
    errors: null,
    fetching: false,
    partial: false,
    stale: false,
    source: null,
    variables,
    extensions: null,
    hasNext: false,
    deferred: NO_DEFERRED,
  });
}

function freezeResult<TData>(value: QueryResult<TData>): QueryResult<TData> {
  return Object.isFrozen(value) ? value : Object.freeze(value);
}

/** Public structural type alias matching `Client`. */
export type Client = CoreClient;
