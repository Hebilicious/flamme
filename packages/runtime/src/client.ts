/**
 * The client, its configuration and the transport seam (§5.1).
 *
 * `Client` owns three things: the cache, the plugin list and the in-flight request table that makes
 * §5.6 dedupe work across stores. It never touches `window` and holds no shared cross-client state,
 * so one client per app (or per SSR request) is the whole lifecycle contract.
 *
 * Per-client mutable internals live in a `WeakMap` keyed by the `Client` instance rather than in
 * `#private` fields, so `Client` stays **structurally** typed exactly as §5.1 declares it (a test
 * double that implements the declared surface is still assignable, which is what
 * `packages/runtime/test/cache/fake-client.ts` relies on) and GC reclaims internals with the
 * client. Instances define non-enumerable `__v_skip: true` so Vue's `ref()`/`reactive()` opt out
 * of proxying and preserve the original receiver identity.
 */
import type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  DeferredStatus,
  FragmentReference,
  RecordId,
  Variables,
} from './artifact.js';
import { Cache, type CacheGcConfig, type ConnectionSnapshot } from './cache.js';
import { keyFieldsForType } from './cache/keys.js';
import { NULL_PAGE_INFO } from './cache/page-lite.js';
import { evaluateValue } from './directives.js';
import type { IncrementalPatch } from './incremental.js';
import { NO_DEFERRED } from './deferred-lite.js';
import { createQueryLifecycle, sendMutation } from './lifecycle.js';
import type { QueryLifecycle, QueryLifecycleOptions } from './lifecycle.js';
import { markCompleteSnapshot } from './complete.js';
import { isLoadingFrame, isPending } from './loading.js';
import type { ClientPlugin } from './pipeline.js';
import { requestStateOf } from './pipeline.js';
import type { QueryResult } from './result.js';
import type { HydrateOptions, SerializedCache, SerializedChanges } from './serialize.js';
import { DocumentStore } from './store.js';
import { DisposalStack } from './disposal.js';
import { RequestRegistry, resolveCachePolicy, stableStringify } from './requests.js';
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
  ROOT_RECORD,
  writeDocument,
  type DocumentRead,
} from './reader.js';
import { FragmentStatusTracker, type FragmentStatus } from './fragment-status.js';
import type {
  DeferredOccurrenceTracker,
  FragmentDeferredSnapshot,
  SerializedDeferredOccurrence,
} from './deferred-tracker.js';
import type {
  SerializedStreamPatch,
  SsrDeferredStream,
  SsrStreamOptions,
} from './ssr-stream.js';
import { deriveVariables, marshalInputs } from './variables.js';
import type { ScalarCodecs } from './scalars.js';
import { fragmentKey, fragmentSubscriptionKey, isFragmentRef } from './mask.js';
import { ClientDisposedError, FlammeRuntimeError, NetworkError } from './errors.js';
import { devWarn } from './dev.js';
import { hasTraceObservers, type RequestCause } from './causality.js';
import type { MissingFieldBatcher } from './missing.js';
import {
  syncCreateSsrDeferredStream,
  syncDeferredTrackerCtor,
  syncMissingModule,
} from './sync-fallbacks.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

type MissingModule = ReturnType<typeof syncMissingModule>;

let cachedMissingModule: MissingModule | null = null;
let cachedDeferredTrackerCtor: (new () => DeferredOccurrenceTracker) | null = null;

function getMissingModuleSync(): MissingModule | null {
  if (cachedMissingModule !== null) {
    return cachedMissingModule;
  }
  if (!BROWSER_PROD) {
    cachedMissingModule = syncMissingModule();
    return cachedMissingModule;
  }
  return null;
}

/** Loads `./missing.js` on demand and caches it for synchronous retry-capability checks. */
export async function loadMissingModule(): Promise<MissingModule> {
  const existing = getMissingModuleSync();
  if (existing !== null) {
    return existing;
  }
  const mod = await import('./missing.js');
  cachedMissingModule = mod;
  return mod;
}

const IDLE_FRAGMENT_DEFERRED: FragmentDeferredSnapshot = Object.freeze({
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
  /**
   * Present when the client is configured for persisted queries (additive, §5.1). A transport reads
   * it to decide between sending the id and sending the document; `undefined` means "send the
   * document exactly as before".
   */
  readonly persistedQuery?: PersistedQuerySpec;
  /**
   * Members the transport sends in the body's `extensions`, next to `persistedQuery` (additive). The
   * local-first queue puts a queued mutation's `idempotencyKey` here, so the key reaches the server in
   * both the document and the persisted-query body. `undefined` leaves the body as it was.
   */
  readonly extensions?: Readonly<Record<string, unknown>>;
  /** Per-operation metadata bag forwarded from `QueryOptions`/`MutationOptions`/`SendOptions`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers merged over transport-level headers by `createFetchTransport`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * The APQ marker on a transport request (`research/answers-report.md` Q4): the id is
 * `artifact.hash` (`sha256` of the printed document), sent as
 * `extensions.persistedQuery = { version: 1, sha256Hash }`, and the retry sends the same extension
 * alongside the full document.
 */
export interface PersistedQuerySpec {
  /** The only mode in this slice; the Apollo APQ shape. */
  readonly mode: 'apq';
  /** `sha256` hex of `query`, which is `artifact.hash`. */
  readonly hash: string;
  /** `false` sends the id alone; `true` sends the document too (the retry). */
  readonly sendDocument: boolean;
  /** `true` lets the transport/plugin retry once with `sendDocument: true` on a miss. */
  readonly retryOnNotFound: boolean;
}

/** `persistedQueries` after the defaults are applied; `undefined` keeps the pre-persisted behaviour. */
export interface ResolvedPersistedQueryConfig {
  readonly mode: 'apq';
  /** Default `true`: one retry with the full document when the server does not know the id. */
  readonly retryOnNotFound: boolean;
}

/** `persistedQueries: true` or `{ retryOnNotFound }` enables APQ for every request of a client. */
export type PersistedQueryConfig = boolean | PersistedQueryOptions;

/** Options form of {@link PersistedQueryConfig}. */
export interface PersistedQueryOptions {
  /** Retry once with the full document on `PersistedQueryNotFound`. Default `true`. */
  readonly retryOnNotFound?: boolean;
}

export interface TransportResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
  /**
   * Incremental delivery (§7.13): this part announced more parts. `false`/absent for a single-part
   * response, which is what keeps every non-incremental transport unchanged.
   */
  readonly hasNext?: boolean;
  /**
   * The remaining incremental payloads, already normalized, when the response is multipart. A
   * transport that answers in one part leaves this absent. Consumed once, by the client's cache
   * stage, which merges each patch and commits the result before the next one is read.
   */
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

/**
 * The payload channel `Client.subscribe` delivers a subscription's results to (additive, §8.6).
 *
 * `next` runs synchronously with the store's current result and again after every payload or
 * transport failure, so a composable can mirror `data`/`errors` without touching the raw transport.
 * `open` fires when the transport accepts and `close` fires exactly once when it completes, fails,
 * or the returned unsubscribe runs, which is what a `connected` flag needs.
 */
export interface SubscriptionHandlers<TData = unknown> {
  next(result: QueryResult<TData>): void;
  /**
   * Called once per accepted subscription transport payload, after cache write and read, skipping
   * initial/completion bookkeeping commits and cache-only echoes.
   */
  payload?(result: QueryResult<TData>): void;
  open?(): void;
  close?(): void;
}

export interface ClientConfig {
  readonly fetch: TransportFn;
  /**
   * The client's name in a multi-client app (`spec/spec.md` §4.10): the generated client name the
   * build declared. Absent for a single-schema app, where there is nothing to tell apart.
   */
  readonly name?: string;
  readonly subscribe?: SubscribeFn;
  readonly cache?: Cache;
  readonly plugins?: readonly ClientPlugin[];
  readonly cachePolicy?: CachePolicy;
  /** Cache-key configuration: type name → key fields. The compiler merges schema `@key` with `config.types`. */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  /** Embedded value-object types opted into field-level merging (`cacheMerge` from `$flamme`). */
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  readonly scalars?: ScalarCodecs;
  /** Milliseconds after which a read is stale, forwarded to `CacheConfig.staleTime`. Default `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Cache garbage collection budget and eviction hook, forwarded to `CacheConfig.gc`. */
  readonly gc?: CacheGcConfig;
  /** Hash of the compiled GraphQL schema, forwarded to `CacheConfig.schemaHash`. */
  readonly schemaHash?: string;
  /** Snapshot compatibility scope override, forwarded to `CacheConfig.scope`. */
  readonly scope?: string;
  /** `false` disables all fetching (tests, SSR of a fully hydrated page). */
  readonly enabled?: boolean;
  /**
   * Replaces `createQueryLifecycle` (§5.8) for every store this client creates. Type-only hook for
   * a future `@flamme-graphql/xstate`; `DocumentStore` wraps the result (REQ-2.9, D5).
   */
  readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
  /** `false` makes `send` resolve with the errors in the state instead of rejecting (additive, §12.1). */
  readonly throwOnError?: boolean;
  /** Refetch active subscribed queries when the window regains focus. Default `false`. */
  readonly refetchOnFocus?: boolean;
  /** Refetch active subscribed queries when the browser reconnects (`online` event). Default `false`. */
  readonly refetchOnReconnect?: boolean;
  /**
   * Automatically fetch missing fragment fields via `<Fragment>_Refetch_Query` when a fragment
   * reads `partial: true`. Defaults to `false` in both development and production; opt in per
   * client or per `useFragment` / `useFragments` call (client-mode `@defer` spreads still fetch
   * automatically).
   */
  readonly fetchMissing?: boolean;
  /**
   * Persisted queries (`research/answers-report.md` Q4): send
   * `{ variables, extensions: { persistedQuery: { version: 1, sha256Hash } } }` with the document
   * left out, and retry once with the full document when the server answers
   * `PersistedQueryNotFound`. Absent or `false` (the default) leaves every request byte-identical
   * to the pre-persisted behaviour.
   */
  readonly persistedQueries?: PersistedQueryConfig;
}

/**
 * `ClientConfig` after the defaults are applied. The required members here are exactly the ones the
 * client resolves once, so a plugin or a store reads them without a fallback of its own (§5.1).
 */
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
  /** Resolved {@link PersistedQueryConfig}; absent when persisted queries are off. */
  readonly persistedQueries?: ResolvedPersistedQueryConfig;
}

/** The client: the cache, the plugin list and the §5.6 in-flight table (one per app or SSR request). */
export class Client {
  readonly cache: Cache;
  readonly config: ResolvedClientConfig;

  constructor(config: ClientConfig) {
    if (Reflect.get(config, 'partial') !== undefined) {
      throw new Error(
        'ClientConfig.partial was removed; mark individual queries or fragments with @partial instead.',
      );
    }
    const cache =
      config.cache ??
      new Cache({
        ...(config.keys === undefined ? {} : { keys: config.keys }),
        ...(config.defaultKeys === undefined ? {} : { defaultKeys: config.defaultKeys }),
        ...(config.mergeTypes === undefined ? {} : { mergeTypes: config.mergeTypes }),
        ...(config.scalars === undefined ? {} : { scalars: config.scalars }),
        ...(config.staleTime === undefined ? {} : { staleTime: config.staleTime }),
        ...(config.gc === undefined ? {} : { gc: config.gc }),
        ...(config.schemaHash === undefined ? {} : { schemaHash: config.schemaHash }),
        ...(config.scope === undefined ? {} : { scope: config.scope }),
      });
    this.cache = cache;
    const persisted = resolvePersistedQueries(config.persistedQueries);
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
    const fragmentStatus = new FragmentStatusTracker();
    const windowRefetch = createWindowRefetchCoordinator({
      client: this,
      stores,
      storePolicies,
    });
    const internals: ClientInternals = {
      requests,
      stack: new DisposalStack(),
      stores,
      cleanups,
      storePolicies,
      windowRefetch,
      missingBatcher: null,
      fragmentStatus,
      deferredTracker: null,
      pendingDeferredListeners: new Map(),
      pendingStreamedListeners: new Set(),
      pendingHydrateDeferred: [],
      pendingStreamPatches: [],
      disposed: false,
    };
    cache.onDataCleared(() => {
      internals.missingBatcher?.reset();
      fragmentStatus.clear();
      internals.deferredTracker?.clear();
      internals.pendingHydrateDeferred.length = 0;
      internals.pendingStreamPatches.length = 0;
      requests.abortAll();
      for (const store of Array.from(stores)) {
        store.clearRetainedData();
        if (store.kind === 'query' && store.subscriberCount > 0) {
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
    windowRefetch.sync();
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
      const variables = marshalInputs(artifact, options.variables, this.config.scalars);
      const hit = readDocument<TData>(this.cache, artifact, variables);
      if (hit.hasData && !hit.fetchPartial && !hit.stale) {
        const epoch = this.cache.dataEpoch;
        await Promise.resolve();
        assertAlive(this, 'query');
        if (this.cache.dataEpoch !== epoch) return emptyResult(variables);
        return cachedResult(hit, variables, artifact.partial === true);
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

  /**
   * One-shot mutation: plain network requests share the layer and deduplication contracts of stores.
   *
   * `options.signal` (additive) is bridged into the request's `AbortController` exactly as
   * `Client.query` does, so an interrupt reaches the transport; the mutation plugin already treats
   * an aborted request as a failure and rolls the optimistic layer back. The pipeline records an
   * abort instead of failing, so the post-check below turns it into the rejection a caller that
   * passed a signal expects — without it an interrupted mutation would resolve as if it succeeded.
   */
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

  /**
   * Opens the subscription transport for a store and returns its close function (§8.6).
   *
   * With `handlers` the payload channel is live: `next` receives the store's masked result
   * immediately and after every payload or failure, `open` fires when the transport accepts and
   * `close` fires exactly once when it ends or the returned unsubscribe runs.
   */
  subscribe<TData, TInput = unknown>(
    artifact: Artifact<'subscription', TData, TInput>,
    options: TypedQueryOptions<TInput>,
    handlers: SubscriptionHandlers<TData>,
  ): () => void;
  subscribe<TData, TInput extends Variables>(
    artifact: Artifact<'subscription', TData, TInput>,
    options: Omit<QueryOptions<TInput>, 'variables'> & { readonly variables: TInput },
    handlers: SubscriptionHandlers<TData>,
  ): () => void;
  subscribe<TData, TInput = unknown>(
    artifact: Artifact<'subscription', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
      : [options: TypedQueryOptions<TInput>]
  ): () => void;
  subscribe<TData, TInput extends Variables>(
    artifact: Artifact<'subscription', TData, TInput>,
    options: Omit<QueryOptions<TInput>, 'variables'> & { readonly variables: TInput },
  ): () => void;
  subscribe<TData>(
    artifact: Artifact<'subscription', TData>,
    options: QueryOptions = {},
    handlers?: SubscriptionHandlers<TData>,
  ): () => void {
    assertAlive(this, 'subscribe');
    const internals = internalsOf(this, 'subscribe');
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
  }

  /** Masked read of a fragment from either a raw `FragmentReference` or a masked `$key` value. */
  readFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
  ): QueryResult<TData> {
    assertAlive(this, 'readFragment');
    this.cache.registerFragment(artifact.name, artifact.selection);
    const resolved = resolveFragmentReference(artifact, reference);
    if (resolved === null) {
      return emptyResult<TData>(null);
    }
    const read = readDocument<TData>(this.cache, artifact, resolved.variables, {
      parent: resolved.parent,
      ...(resolved.deferredOccurrence === undefined
        ? {}
        : {
            deferredRequestId: resolved.deferredOccurrence.requestId,
            deferredBasePath: resolved.deferredOccurrence.path,
          }),
    });
    const partialOk = artifact.partial === true;
    const exposed = resolveExposedData({
      read,
      partialAllowed: partialOk,
      allowLoadingFrame: artifact.enableLoadingState !== undefined,
      retained: null,
      optimistic: this.cache.storage.layers.length > 1,
      artifactName: artifact.name,
    });
    return freezeResult<TData>({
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
    });
  }

  /**
   * Writes `data` into the normalized cache through `artifact`'s selection on the record identified
   * by `reference` (a raw `FragmentReference`, a masked `$key`, or a `RecordId` string).
   */
  writeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | RecordId | null | undefined,
    data: Partial<TData> | Readonly<Record<string, unknown>>,
  ): void {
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

  /** The subscription form of `readFragment`: accepts a raw `FragmentReference` or masked `$key` and calls `listener` immediately and on every cache update of the parent. */
  subscribeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
    listener: (result: QueryResult<TData>) => void,
  ): () => void {
    assertAlive(this, 'subscribeFragment');
    this.cache.registerFragment(artifact.name, artifact.selection);
    const resolved = resolveFragmentReference(artifact, reference);
    if (resolved === null) {
      listener(emptyResult<TData>(null));
      return () => {};
    }
    let retained: TData | null = null;
    let previous: TData | null = null;
    const partialOk = artifact.partial === true;
    const emit = (): void => {
      const read = readDocument<TData>(this.cache, artifact, resolved.variables, {
        parent: resolved.parent,
        ...(previous === null ? {} : { previous }),
        ...(resolved.deferredOccurrence === undefined
          ? {}
          : {
              deferredRequestId: resolved.deferredOccurrence.requestId,
              deferredBasePath: resolved.deferredOccurrence.path,
            }),
      });
      const exposed = resolveExposedData({
        read,
        partialAllowed: partialOk,
        allowLoadingFrame: artifact.enableLoadingState !== undefined,
        retained,
        optimistic: this.cache.storage.layers.length > 1,
        artifactName: artifact.name,
      });
      retained = exposed.nextRetained;
      previous = exposed.data;
      listener(
        freezeResult<TData>({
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
      );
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
  fragmentStatus(
    fragmentName: string,
    reference: FragmentReference | null | undefined,
  ): FragmentStatus {
    assertAlive(this, 'fragmentStatus');
    return internalsOf(this, 'fragmentStatus').fragmentStatus.status(
      fragmentName,
      reference,
      this.cache,
    );
  }

  /** Subscribes to in-flight pending and settled error changes for one fragment reference. */
  subscribeFragmentStatus(
    fragmentName: string,
    reference: FragmentReference,
    listener: (status: FragmentStatus) => void,
  ): () => void {
    assertAlive(this, 'subscribeFragmentStatus');
    return internalsOf(this, 'subscribeFragmentStatus').fragmentStatus.subscribe(
      fragmentName,
      reference,
      listener,
      this.cache,
    );
  }

  /** Reads per-occurrence deferred state (`deferred`, `hasNext`, `errors`) for a fragment. */
  fragmentDeferredState(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
  ): FragmentDeferredSnapshot {
    assertAlive(this, 'fragmentDeferredState');
    const specs = artifact.deferred;
    if (
      specs === undefined ||
      specs.length === 0 ||
      reference === null ||
      reference === undefined
    ) {
      return IDLE_FRAGMENT_DEFERRED;
    }
    const tracker = getDeferredTrackerSync(this);
    if (tracker !== null) {
      return tracker.statusForFragment(this.cache, artifact, reference);
    }
    const deferred: Record<string, DeferredStatus> = {};
    let hasNext = false;
    for (const spec of specs) {
      if (
        spec.client === true &&
        (spec.if === undefined || evaluateValue(spec.if, reference.variables) !== false)
      ) {
        deferred[spec.label] = 'pending';
        hasNext = true;
      } else {
        deferred[spec.label] = 'ready';
      }
    }
    return Object.freeze({
      deferred: Object.freeze(deferred),
      hasNext,
      errors: null,
    });
  }

  /** Subscribes to per-occurrence deferred state changes for one fragment reference. */
  subscribeFragmentDeferred(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    listener: (snapshot: FragmentDeferredSnapshot) => void,
  ): () => void {
    assertAlive(this, 'subscribeFragmentDeferred');
    const internals = internalsOf(this, 'subscribeFragmentDeferred');
    const tracker = internals.deferredTracker;
    if (tracker !== null) {
      return tracker.subscribe(reference.parent, () => {
        listener(tracker.statusForFragment(this.cache, artifact, reference));
      });
    }
    let active = true;
    let disposeAttached: (() => void) | null = null;
    const entry: PendingDeferredListener = {
      recordId: reference.parent,
      attach: (attachedTracker) => {
        if (active) {
          disposeAttached = attachedTracker.subscribe(reference.parent, () => {
            listener(attachedTracker.statusForFragment(this.cache, artifact, reference));
          });
        }
      },
    };
    let bucket = internals.pendingDeferredListeners.get(reference.parent);
    if (bucket === undefined) {
      bucket = new Set();
      internals.pendingDeferredListeners.set(reference.parent, bucket);
    }
    bucket.add(entry);
    return () => {
      if (!active) {
        return;
      }
      active = false;
      disposeAttached?.();
      disposeAttached = null;
      const current = internals.pendingDeferredListeners.get(reference.parent);
      if (current !== undefined) {
        current.delete(entry);
        if (current.size === 0) {
          internals.pendingDeferredListeners.delete(reference.parent);
        }
      }
    };
  }

  /** Fetches active client-mode `@defer` spreads owned by a fragment artifact on `reference.parent`. */
  async fetchFragmentDeferred(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
  ): Promise<void> {
    assertAlive(this, 'fetchFragmentDeferred');
    const hasClientSpecs = artifact.deferred?.some(
      (spec) =>
        spec.client === true &&
        spec.fragment !== undefined &&
        artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined,
    );
    if (hasClientSpecs !== true) {
      return;
    }
    const tracker = getDeferredTrackerSync(this) ?? (await ensureClientDeferredTracker(this));
    const batcher = getMissingBatcherSync(this) ?? (await ensureClientMissingBatcher(this));
    const missing = getMissingModuleSync() ?? (await loadMissingModule());
    if (isClientDisposed(this)) {
      return;
    }
    const basePath = reference.deferredOccurrence?.path;
    const parentRequestId = reference.deferredOccurrence?.requestId;
    const entryPathOf = (specPath: readonly (string | number)[]): readonly (string | number)[] =>
      basePath === undefined || basePath.length === 0
        ? specPath
        : specPath.length === 0
          ? basePath
          : [...basePath, ...specPath];
    const snapshot = tracker.statusForFragment(this.cache, artifact, reference);
    const specs = (artifact.deferred ?? []).filter(
      (spec) =>
        spec.client === true &&
        spec.fragment !== undefined &&
        artifact.clientDeferredArtifacts?.[spec.fragment] !== undefined &&
        snapshot.deferred[spec.label] === 'pending' &&
        !tracker.isPending(
          reference.parent,
          spec.sourceLabel ?? spec.label,
          artifact.name,
          basePath === undefined ? undefined : entryPathOf(spec.path),
          parentRequestId,
        ),
    );
    if (specs.length === 0) {
      return;
    }
    const requestId = tracker.allocateRequestId();
    const announcements = specs.map((spec) => ({
      path: entryPathOf(spec.path),
      recordId: reference.parent,
      wireLabel: spec.label,
      ownerFragment: artifact.name,
      ...(parentRequestId === undefined ? {} : { parentRequestId }),
      ...(spec.sourceLabel === undefined ? {} : { sourceLabel: spec.sourceLabel }),
    }));
    tracker.announce(requestId, announcements);
    await Promise.all(
      specs.map(async (spec) => {
        const companion =
          spec.fragment === undefined
            ? undefined
            : artifact.clientDeferredArtifacts?.[spec.fragment];
        if (companion === undefined) {
          return;
        }
        const entryPath = entryPathOf(spec.path);
        const targetRefs = missing.resolveDeferredTargetRefs(
          this.cache,
          artifact,
          spec,
          reference.parent,
          reference.variables,
        );
        const refsToFetch =
          targetRefs.length > 0
            ? targetRefs
            : [{ parent: reference.parent, variables: reference.variables }];
        try {
          const missingBefore = refsToFetch.reduce(
            (total, ref) => total + missing.missingFieldCount(this.cache, companion, ref),
            0,
          );
          const perRef = await Promise.all(
            refsToFetch.map((ref) =>
              batcher.enqueue(
                companion,
                ref,
                DEV
                  ? { cause: { reason: 'client-defer', detail: spec.fragment ?? spec.label } }
                  : undefined,
              ),
            ),
          );
          const errors = perRef.flat();
          const missingAfter = refsToFetch.reduce(
            (total, ref) => total + missing.missingFieldCount(this.cache, companion, ref),
            0,
          );
          const failedDelivery = missingAfter > 0 && missingAfter >= missingBefore;
          if (errors.length > 0 || failedDelivery) {
            tracker.fail(requestId, entryPath, reference.parent, spec.label, errors);
          } else {
            tracker.deliver(requestId, entryPath, reference.parent, spec.label);
          }
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          tracker.fail(requestId, entryPath, reference.parent, spec.label, [err]);
        }
      }),
    );
    tracker.finish(requestId);
  }

  /** `true` when `label` on `artifact` can be retried individually via its keyed refetch companion. */
  canRetryFragmentDeferred(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
    label: string,
  ): boolean {
    assertAlive(this, 'canRetryFragmentDeferred');
    if (reference === null || reference === undefined) {
      return false;
    }
    const missing = getMissingModuleSync();
    if (missing === null) {
      return false;
    }
    return (
      missing.resolveRetryableDeferredTarget(
        this.cache,
        artifact,
        reference.parent,
        reference.variables,
        label,
      ) !== null
    );
  }

  /**
   * Retries a single failed `@defer` fragment occurrence via its keyed refetch companion, clearing
   * `MissingFieldBatcher`'s `#attempted` guard for that occurrence and preserving sibling errors.
   * No-op when the target is not individually refetchable.
   */
  async retryFragmentDeferred(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<void> {
    assertAlive(this, 'retryFragmentDeferred');
    const signal = options?.signal;
    const isAborted = (): boolean => signal?.aborted === true;
    if (isAborted()) {
      return;
    }
    const missing = getMissingModuleSync() ?? (await loadMissingModule());
    if (isClientDisposed(this) || isAborted()) {
      return;
    }
    const resolved = missing.resolveRetryableDeferredTarget(
      this.cache,
      artifact,
      reference.parent,
      reference.variables,
      label,
    );
    if (resolved === null) {
      return;
    }
    const tracker = getDeferredTrackerSync(this) ?? (await ensureClientDeferredTracker(this));
    const batcher = getMissingBatcherSync(this) ?? (await ensureClientMissingBatcher(this));
    if (isClientDisposed(this) || isAborted()) {
      return;
    }
    const basePath = reference.deferredOccurrence?.path;
    const parentRequestId = reference.deferredOccurrence?.requestId;
    const entryPath: readonly (string | number)[] =
      basePath === undefined || basePath.length === 0
        ? resolved.spec.path
        : resolved.spec.path.length === 0
          ? basePath
          : [...basePath, ...resolved.spec.path];

    for (const ref of resolved.refs) {
      batcher.clearAttempted(resolved.companion, ref);
    }

    const epoch = this.cache.dataEpoch;
    const requestId = tracker.allocateRequestId();
    tracker.announce(requestId, [
      {
        path: entryPath,
        recordId: reference.parent,
        wireLabel: resolved.spec.label,
        ownerFragment: artifact.name,
        ...(parentRequestId === undefined ? {} : { parentRequestId }),
        ...(resolved.spec.sourceLabel === undefined
          ? {}
          : { sourceLabel: resolved.spec.sourceLabel }),
      },
    ]);

    await runDeferredRetryFetch({
      cache: this.cache,
      batcher,
      missingFieldCount: missing.missingFieldCount,
      companion: resolved.companion,
      refs: resolved.refs,
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      isStale: () => isClientDisposed(this) || this.cache.dataEpoch !== epoch,
      onAbort: () => {
        tracker.cancel(requestId);
      },
      onComplete: ({ errors, failedDelivery }) => {
        if (errors.length > 0 || failedDelivery) {
          tracker.fail(requestId, entryPath, reference.parent, resolved.spec.label, errors);
        } else {
          tracker.deliver(requestId, entryPath, reference.parent, resolved.spec.label);
        }
        tracker.finish(requestId);
      },
      onError: (error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        tracker.fail(requestId, entryPath, reference.parent, resolved.spec.label, [err]);
        tracker.finish(requestId);
      },
    });
  }

  /** `true` when query-owned `@defer` `label` can be retried individually via its refetch companion. */
  canRetryQueryDeferred(artifact: Artifact<'query'>, variables: Variables, label: string): boolean {
    assertAlive(this, 'canRetryQueryDeferred');
    const missing = getMissingModuleSync();
    if (missing === null) {
      return false;
    }
    const resolvedVariables = marshalQueryVariables(artifact, variables, this.config.scalars);
    return (
      missing.resolveRetryableDeferredTarget(
        this.cache,
        artifact,
        ROOT_RECORD,
        resolvedVariables,
        label,
      ) !== null
    );
  }

  /**
   * Retries a single failed query-owned `@defer` label via its keyed refetch companion without
   * refetching the parent query, clearing `#attempted` for that occurrence and preserving sibling
   * labels and errors.
   */
  async retryQueryDeferred<TData>(
    store: DocumentStore<TData>,
    artifact: Artifact<'query', TData>,
    variables: Variables,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<void> {
    assertAlive(this, 'retryQueryDeferred');
    const signal = options?.signal;
    const isAborted = (): boolean => signal?.aborted === true;
    if (isAborted()) {
      return;
    }
    const missing = getMissingModuleSync() ?? (await loadMissingModule());
    if (isClientDisposed(this) || isAborted()) {
      return;
    }
    const resolvedVariables = marshalQueryVariables(artifact, variables, this.config.scalars);
    const resolved = missing.resolveRetryableDeferredTarget(
      this.cache,
      artifact,
      ROOT_RECORD,
      resolvedVariables,
      label,
    );
    if (resolved === null) {
      return;
    }
    const batcher = getMissingBatcherSync(this) ?? (await ensureClientMissingBatcher(this));
    const tracker = getDeferredTrackerSync(this) ?? (await ensureClientDeferredTracker(this));
    if (isClientDisposed(this) || isAborted()) {
      return;
    }
    const queryKey = `${artifact.hash}::${stableStringify(resolvedVariables)}`;

    for (const ref of resolved.refs) {
      batcher.clearAttempted(resolved.companion, ref);
    }

    const epoch = this.cache.dataEpoch;
    const targetLabel = resolved.spec.label;
    const prev = store.state;
    const nextDeferred: Record<string, DeferredStatus> = {};
    for (const [key, value] of Object.entries(prev.deferred)) {
      if (key === targetLabel) {
        nextDeferred[key] = 'pending';
      } else if (!prev.hasNext && value === 'pending') {
        nextDeferred[key] = 'failed';
      } else {
        nextDeferred[key] = value;
      }
    }
    nextDeferred[targetLabel] = 'pending';
    store.set({
      ...prev,
      deferred: Object.freeze(nextDeferred),
      hasNext: true,
    });

    const targetRecordIds = new Set(resolved.refs.map((ref) => ref.parent));
    const retryTarget = (status: 'ready' | 'failed') => ({
      recordIds: targetRecordIds,
      path: resolved.spec.path,
      ...(resolved.spec.ownerFragment === undefined
        ? {}
        : { ownerFragment: resolved.spec.ownerFragment }),
      status,
    });

    const revertToFailed = (extraErrors?: readonly GraphQLResponseError[]): void => {
      if (isClientDisposed(this) || this.cache.dataEpoch !== epoch) {
        return;
      }
      const current = store.state;
      const reverted: Record<string, DeferredStatus> = {
        ...current.deferred,
        [targetLabel]: 'failed',
      };
      const remainingPending = Object.values(reverted).includes('pending');
      const nextErrors =
        extraErrors === undefined
          ? current.errors
          : tracker.replaceQueryLabelErrors(
              queryKey,
              targetLabel,
              current.errors,
              extraErrors,
              retryTarget('failed'),
            );
      store.set({
        ...current,
        errors: nextErrors,
        deferred: Object.freeze(reverted),
        hasNext: remainingPending,
      });
    };

    await runDeferredRetryFetch({
      cache: this.cache,
      batcher,
      missingFieldCount: missing.missingFieldCount,
      companion: resolved.companion,
      refs: resolved.refs,
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      isStale: () => isClientDisposed(this) || this.cache.dataEpoch !== epoch,
      onAbort: () => {
        revertToFailed();
      },
      onComplete: ({ errors, failedDelivery }) => {
        const nextStatus: 'ready' | 'failed' = failedDelivery ? 'failed' : 'ready';
        const current = store.state;
        const updatedDeferred: Record<string, DeferredStatus> = {
          ...current.deferred,
          [targetLabel]: nextStatus,
        };
        const remainingPending = Object.values(updatedDeferred).includes('pending');
        const deferredRequestId = tracker.queryRequestId(queryKey);
        const read = readDocument<TData>(this.cache, artifact, resolvedVariables, {
          previous: current.data,
          ...(deferredRequestId === undefined ? {} : { deferredRequestId }),
        });
        const partialOk = artifact.partial === true;
        const exposed = resolveExposedData({
          read,
          partialAllowed: partialOk,
          allowLoadingFrame: false,
          retained: current.data,
          optimistic: this.cache.storage.layers.length > 1,
          artifactName: artifact.name,
        });
        const nextErrors = tracker.replaceQueryLabelErrors(
          queryKey,
          targetLabel,
          current.errors,
          errors,
          retryTarget(nextStatus),
        );
        store.set({
          ...current,
          data: exposed.data,
          partial: reportPartial(read.partial, partialOk),
          stale: read.stale,
          source: 'network',
          errors: nextErrors,
          deferred: Object.freeze(updatedDeferred),
          hasNext: remainingPending,
        });
      },
      onError: (error) => {
        const failure =
          error instanceof FlammeRuntimeError
            ? error
            : new NetworkError('Deferred fragment retry request failed.', { cause: error });
        revertToFailed([failure]);
      },
    });
  }

  /** Serializes still-pending `@defer` occurrences for SSR-to-browser handoff. */
  serializePendingDeferred(): readonly SerializedDeferredOccurrence[] {
    assertAlive(this, 'serializePendingDeferred');
    return internalsOf(this, 'serializePendingDeferred').deferredTracker?.serializePending() ?? [];
  }

  /** Hydrates SSR-pending `@defer` and `@stream` occurrences so the browser sees them as `'pending'` until settled. */
  hydratePendingDeferred(entries: readonly SerializedDeferredOccurrence[] | undefined): void {
    assertAlive(this, 'hydratePendingDeferred');
    if (entries === undefined || entries.length === 0) {
      return;
    }
    for (const entry of entries) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        entry.kind === 'list' &&
        typeof entry.recordId === 'string' &&
        typeof entry.fieldKey === 'string'
      ) {
        this.cache.trackSsrStreamList(entry.recordId, entry.fieldKey);
      }
    }
    const tracker = getDeferredTrackerSync(this);
    if (tracker !== null) {
      tracker.hydratePending(entries);
      return;
    }
    internalsOf(this, 'hydratePendingDeferred').pendingHydrateDeferred.push(entries);
    void ensureClientDeferredTracker(this).catch(() => undefined);
  }

  /**
   * Creates a request-scoped streaming SSR `@defer`/`@stream` controller that captures the initial
   * shell snapshot and emits normalized {@link SerializedStreamPatch} deltas as deferred targets
   * settle and `@stream` list chunks arrive.
   */
  createSsrStream(options?: SsrStreamOptions): SsrDeferredStream {
    assertAlive(this, 'createSsrStream');
    if (BROWSER_PROD) {
      throw new Error('Client.createSsrStream() is only available during server-side rendering.');
    }
    const tracker = getDeferredTrackerSync(this);
    if (tracker === null) {
      throw new Error('Client.createSsrStream() requires DeferredOccurrenceTracker.');
    }
    return syncCreateSsrDeferredStream(this, tracker, options);
  }

  /**
   * Applies one streamed SSR `@defer`/`@stream` patch on the browser: validates and merges its
   * normalized cache delta and incremental list chunks into the base layer without overwriting
   * browser mutations, settles matching occurrences, and notifies live subscribers.
   */
  applyStreamPatch(patch: SerializedStreamPatch, options?: Omit<HydrateOptions, 'merge'>): void {
    assertAlive(this, 'applyStreamPatch');
    if (typeof patch !== 'object' || patch === null || patch.v !== 2) {
      return;
    }
    const tracker = getDeferredTrackerSync(this);
    if (tracker === null) {
      internalsOf(this, 'applyStreamPatch').pendingStreamPatches.push({ patch, options });
      void ensureClientDeferredTracker(this).catch(() => undefined);
      return;
    }
    applyStreamPatchWithTracker(this, tracker, patch, options);
  }

  /** The masked cache read of a document, as a `QueryResult` a composable can seed from. */
  readQuery<TData>(artifact: Artifact<'query', TData>, variables: Variables): QueryResult<TData> {
    assertAlive(this, 'readQuery');
    const resolved = marshalInputs(artifact, variables, this.config.scalars);
    const tracker = internalsOf(this, 'readQuery').deferredTracker;
    const queryKey = `${artifact.hash}::${stableStringify(resolved)}`;
    const activeRequestId = tracker?.queryRequestId(queryKey);
    const hydratedRequestId = tracker?.hydratedRequestId();
    const deferredRequestId = activeRequestId ?? hydratedRequestId;
    const read = readDocument<TData>(
      this.cache,
      artifact,
      resolved,
      deferredRequestId === undefined ? undefined : { deferredRequestId },
    );
    const partialOk = artifact.partial === true;
    const exposed = resolveExposedData({
      read,
      partialAllowed: partialOk,
      allowLoadingFrame: false,
      retained: null,
      optimistic: this.cache.storage.layers.length > 1,
      artifactName: artifact.name,
    });
    const base = cachedResult({ ...read, data: exposed.data }, resolved, partialOk);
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
  readConnection<TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ): ConnectionSnapshot {
    assertAlive(this, 'readConnection');
    const resolved = marshalInputs(artifact, variables, this.config.scalars);
    return (
      this.cache.connection(artifact, resolved) ?? {
        path: artifact.refetch?.path ?? [],
        ids: [],
        edges: [],
        pageInfo: { ...NULL_PAGE_INFO },
        complete: false,
      }
    );
  }

  /** Fetches the next page into the cache; `cursorHandlers` owns the cursor arithmetic (§6.8). */
  fetchNextPage(artifact: Artifact, variables: Variables): Promise<void> {
    return fetchPage(this, artifact, variables, 'forward');
  }

  /** Fetches the previous page into the cache (§6.8). */
  fetchPreviousPage(artifact: Artifact, variables: Variables): Promise<void> {
    return fetchPage(this, artifact, variables, 'backward');
  }

  /**
   * Fetches one page of a **paginated fragment** through its companion document (§6.8, §7.3).
   *
   * `companion` is the query artifact the compiler generates for the fragment
   * (`<Name>_Pagination_Query`): the fragment's fields inlined into a query rooted at the fragment's
   * owner type. The owner's key fields are read off `reference.parent` and layered **under** the
   * fragment's own variables and the page's cursor variables, exactly as Houdini's
   * `pagination.ts:62-109` builds them, so `user(id: $id)` resolves to the record the fragment is
   * reading. The request then goes through the same {@link fetchPage} path a query page does:
   * `Infinite` pagination is `NetworkOnly`, the artifact's own policy applies otherwise, the merge
   * direction follows the page direction and `cacheParams.disableSubscriptions` keeps the write from
   * committing anyone's document state.
   *
   * A reference that is a pending loading frame has no owner record to read yet, and a companion
   * that is not a query has no page to fetch: both are no-ops.
   *
   * The page lands on the owner record because the companion's inlined fragment selection keeps the
   * fragment's own `::paginated` field key and its `updates: ['append']` metadata.
   */
  async fetchFragmentPage(
    companion: Artifact,
    reference: FragmentReference,
    direction: 'forward' | 'backward',
    pageVariables: Variables,
  ): Promise<void> {
    assertAlive(this, 'fetchFragmentPage');
    if (isPending(reference) || companion.kind !== 'query') {
      return;
    }
    const refetch = companion.refetch;
    if (refetch === undefined) {
      devWarn(
        `A page request was made for "${companion.name}", which has no @paginate field (FLM4004).`,
        'add @paginate(mode: Infinite) to the connection field the fragment reads',
      );
      return;
    }

    const entity =
      companion.refetchTarget !== undefined
        ? await entityVariablesForTarget(this, reference, companion.refetchTarget)
        : entityVariables(this, reference, refetch.targetType);
    const variables = deriveVariables(companion.input, {
      ...companion.input?.defaults,
      ...entity,
      ...reference.variables,
      ...pageVariables,
    });
    return fetchPage(this, companion, variables, direction, 'fetchFragmentPage');
  }

  /**
   * Fetches only the missing fields of `artifact` for `reference` via its refetch companion,
   * coalescing and deduplicating across all calls in the same microtask tick, and resolves with
   * any GraphQL errors attributed to this reference.
   */
  async fetchMissingFields<TKey = unknown>(
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ): Promise<readonly GraphQLResponseError[]> {
    assertAlive(this, 'fetchMissingFields');
    const { ref: resolved } = unwrapFragmentReference(artifact, reference);
    if (resolved === null) {
      return [];
    }
    const batcher = getMissingBatcherSync(this) ?? (await ensureClientMissingBatcher(this));
    if (isClientDisposed(this)) {
      return [];
    }
    return batcher.enqueue(artifact, resolved, {
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      ...(options?.force === undefined ? {} : { force: options.force }),
      ...(DEV
        ? {
            cause: options?.cause ?? { reason: 'missing-fields', detail: artifact.name },
          }
        : {}),
    });
  }

  /**
   * Refetches a fragment through its refetch companion query (`<Fragment>_Refetch_Query` or
   * `@refetchable(queryName:)`) with updated variables, writing the confirmed result back onto the
   * owning record in the normalized cache.
   */
  async refetchFragment(
    companion: Artifact<'query'>,
    reference: FragmentReference,
    variables: Variables = {},
    options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
  ): Promise<QueryResult> {
    assertAlive(this, 'refetchFragment');
    if (isPending(reference) || companion.kind !== 'query') {
      return emptyResult(variables);
    }
    const target = companion.refetchTarget;
    const entity =
      target !== undefined
        ? await entityVariablesForTarget(this, reference, target)
        : entityVariables(this, reference, companion.refetch?.targetType ?? '');
    const merged = deriveVariables(companion.input, {
      ...companion.input?.defaults,
      ...entity,
      ...reference.variables,
      ...variables,
    });
    return this.query(companion, {
      variables: merged,
      policy: options?.policy ?? 'NetworkOnly',
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      ...(DEV ? { cause: { reason: 'refetch', detail: companion.name } } : {}),
      sendOptions: {
        cacheParams: {
          disableSubscriptions: true,
        },
      },
    });
  }

  /** The one wire format (§6.10). */
  serialize(): SerializedCache {
    assertAlive(this, 'serialize');
    return this.cache.serialize();
  }

  /**
   * The changes since the previous call, for a consumer that already holds the snapshot (§6.10).
   *
   * `{ full: true }` carries the whole snapshot (the cache was hydrated or reset); otherwise the
   * delta names exactly the records, lists and pages that changed. Drain semantics: one change is
   * reported once.
   */
  serializeChanges(): SerializedChanges {
    assertAlive(this, 'serializeChanges');
    return this.cache.serializeChanges();
  }

  /** `true` when {@link Client.serializeChanges} would report anything, without draining it. */
  hasSerializedChanges(): boolean {
    assertAlive(this, 'hasSerializedChanges');
    return this.cache.hasSerializedChanges();
  }

  hydrate(snapshot: SerializedCache, options?: HydrateOptions): void {
    assertAlive(this, 'hydrate');
    this.cache.hydrate(snapshot, options);
  }

  /** Fills the cache from a serialized snapshot without replacing records it already holds (§6.10). */
  hydrateMissing(snapshot: SerializedCache, options?: Omit<HydrateOptions, 'merge'>): void {
    assertAlive(this, 'hydrateMissing');
    this.cache.hydrateMissing(snapshot, options);
  }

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
    internals.missingBatcher?.dispose();
    internals.windowRefetch.dispose();
    internals.fragmentStatus.clear();
    internals.deferredTracker?.clear();
    internals.pendingDeferredListeners.clear();
    internals.pendingStreamedListeners.clear();
    internals.pendingHydrateDeferred.length = 0;
    internals.pendingStreamPatches.length = 0;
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

/** The constructor function equivalent; this is what the Vue plugin calls. */
export function createClient(config: ClientConfig): Client {
  return new Client(config);
}

/**
 * The clients of a multi-client app, keyed by their generated names (`spec/spec.md` §4.10).
 *
 * `N` is the generated `ClientName` union (`$flamme/clients`), so a client the build declares and
 * the runtime forgets, or the reverse, is a type error rather than a request against the wrong
 * endpoint.
 */
export type FlammeClients<N extends string = string> = Readonly<Record<N, Client>>;

/**
 * How a composable and a generated route loader resolve a client by name.
 *
 * A call with no name is the single-schema case and returns the default client; a call with a name
 * is the document's own `Artifact.client`. A name the app does not have throws, because the
 * alternative (falling back to the default client) would send the document to the wrong endpoint.
 */
export interface ClientResolver {
  (name?: string): Client;
  /** Every client, by generated name. */
  readonly clients: FlammeClients;
  /** The names, in the order the app declared them. */
  readonly names: readonly string[];
  /** The client a name-less lookup returns; `undefined` only for an app with no client at all. */
  readonly default: Client | undefined;
}

/**
 * Builds the resolver a multi-client app hands its composables and its router.
 *
 * `defaultName` is the first declared client unless the app names one: the entry a plugin or a test
 * that predates `clients` reaches through `useFlamme()`.
 */
export function createClientResolver<N extends string>(
  clients: FlammeClients<N>,
  defaultName?: string,
  single?: Client,
): ClientResolver {
  const names = Object.keys(clients);
  const byName: Readonly<Record<string, Client | undefined>> = clients;
  const fallbackName = defaultName ?? names[0];
  const fallback = (fallbackName === undefined ? undefined : byName[fallbackName]) ?? single;
  const resolve = (name?: string): Client => {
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

/** `persistedQueries` normalized to the resolved shape; `false`/absent means off. */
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
  readonly policy?: CachePolicy;
  /** The fragment reference a fragment store reads through (§5.3, additive). */
  readonly reference?: FragmentReference;
  /** Override `ClientConfig.refetchOnFocus` for this observed query store. */
  readonly refetchOnFocus?: boolean;
  /** Override `ClientConfig.refetchOnReconnect` for this observed query store. */
  readonly refetchOnReconnect?: boolean;
}

/** Resolved variables type for a typed artifact (`unknown`/`never` fall back to {@link Variables}). */
export type ResolvedArtifactInput<TInput> = unknown extends TInput
  ? Variables
  : [TInput] extends [never]
    ? Variables
    : TInput extends Variables
      ? TInput
      : Variables;

/** `true` when `TInput` has no required keys (`Record<string, never>`, all-optional, or untyped). */
export type OptionalArtifactInput<TInput> =
  Record<never, never> extends ResolvedArtifactInput<TInput> ? true : false;

export interface QueryOptions<TInput = Variables> {
  readonly variables?: TInput;
  readonly policy?: CachePolicy;
  /** Skip the forward pass: install state and subscriptions without a request. */
  readonly setup?: boolean;
  /** Bridged into the request's `AbortController` (used by the router adapter). */
  readonly signal?: AbortSignal;
  readonly fetch?: TransportFn;
  /** Per-operation metadata bag forwarded to `RequestContext` and `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `RequestContext` and `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
  /** DEV-only causal trigger tag describing why this request was sent. */
  readonly cause?: RequestCause;
  /**
   * Observe the first payload of the response this read uses (§7.13, additive).
   *
   * A `@defer`/`@stream` response is several payloads on one request: this read's own when it leads,
   * the leader's when it joins an identical in-flight one. The hook runs with that request's result
   * (`hasNext: true`, every declared target `pending`) while the remaining patches are still on
   * the wire, which is what a route loader settles its navigation on (`@flamme-graphql/router`'s
   * `queryLoader`). The read itself still settles with the whole response, so a caller that awaits
   * it sees the last patch like any other read.
   */
  readonly onFirstPayload?: (result: QueryResult) => void;
  /** The store-level §5.3 send fields `DocumentStore.send` forwards (additive). */
  readonly sendOptions?: {
    readonly silenceEcho?: boolean;
    readonly cacheParams?: {
      readonly disableSubscriptions?: boolean;
      readonly applyUpdates?: readonly ('append' | 'prepend')[];
    };
    readonly optimistic?: Readonly<Record<string, unknown>>;
    /** Per-query persistence TTL in milliseconds for `@flamme-graphql/local`. */
    readonly persistMaxAge?: number;
  };
}

/** Options for a {@link Client.query} or {@link Client.subscribe} call with inferred artifact variables. */
export type TypedQueryOptions<TInput> =
  OptionalArtifactInput<TInput> extends true
    ? QueryOptions<ResolvedArtifactInput<TInput>>
    : Omit<QueryOptions<ResolvedArtifactInput<TInput>>, 'variables'> & {
        readonly variables: ResolvedArtifactInput<TInput>;
      };

export interface MutationOptions<TInput = Variables> {
  readonly variables: TInput;
  /** Applied as an optimistic layer before the request and rolled back on error. */
  readonly optimistic?: Readonly<Record<string, unknown>>;
  /**
   * Bridged into the request's `AbortController`, like `QueryOptions.signal`: an aborted mutation
   * rejects with the abort reason, the transport sees the abort and the optimistic layer is rolled
   * back (additive; existing callers are unaffected).
   */
  readonly signal?: AbortSignal;
  /** Per-operation metadata bag forwarded to `RequestContext` and `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `RequestContext` and `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
  /** DEV-only causal trigger tag describing why this mutation was sent. */
  readonly cause?: RequestCause;
}

interface StoreRefetchPolicy {
  readonly refetchOnFocus?: boolean;
  readonly refetchOnReconnect?: boolean;
}

interface WindowRefetchCoordinator {
  sync(): void;
  dispose(): void;
}

interface PendingDeferredListener {
  readonly recordId: RecordId;
  readonly attach: (tracker: DeferredOccurrenceTracker) => void;
}

interface PendingStreamedListener {
  readonly emit: () => void;
  readonly attach: (tracker: DeferredOccurrenceTracker) => void;
}

interface PendingStreamPatchEntry {
  readonly patch: SerializedStreamPatch;
  readonly options: Omit<HydrateOptions, 'merge'> | undefined;
}

interface ClientInternals {
  readonly requests: RequestRegistry;
  readonly stack: DisposalStack;
  readonly stores: Set<DocumentStore>;
  readonly cleanups: Set<() => void>;
  readonly storePolicies: WeakMap<DocumentStore, StoreRefetchPolicy>;
  readonly windowRefetch: WindowRefetchCoordinator;
  missingBatcher: MissingFieldBatcher | null;
  readonly fragmentStatus: FragmentStatusTracker;
  deferredTracker: DeferredOccurrenceTracker | null;
  readonly pendingDeferredListeners: Map<RecordId, Set<PendingDeferredListener>>;
  readonly pendingStreamedListeners: Set<PendingStreamedListener>;
  readonly pendingHydrateDeferred: (readonly SerializedDeferredOccurrence[])[];
  readonly pendingStreamPatches: PendingStreamPatchEntry[];
  disposed: boolean;
}

const CLIENT_TARGET: unique symbol = Symbol('flamme.clientTarget');
const clientInternals = new WeakMap<Client, ClientInternals>();

/** The `WeakMap`-keyed internals of a client (never part of the declared `Client` surface). */
function internalsOf(client: Client, member: string): ClientInternals {
  const direct = clientInternals.get(client);
  if (direct !== undefined) {
    return direct;
  }
  const target: unknown = Reflect.get(client, CLIENT_TARGET);
  const internals = target instanceof Client ? clientInternals.get(target) : undefined;
  if (internals === undefined) {
    throw new Error(
      `Client.${member} needs a client built by createClient (or new Client); this object is a double.`,
    );
  }
  return internals;
}

/** `true` when `client.dispose()` has run and every further store call must throw FLM4006. */
export function isClientDisposed(client: Client): boolean {
  return internalsOf(client, 'disposed').disposed;
}

/** The client's in-flight request table; the lifecycle dedupes through it (§5.6). */
export function clientRequests(client: Client): RequestRegistry {
  return internalsOf(client, 'requests').requests;
}

/** Registers a live store so `dispose()` can tear it down. */
export function retainStore(
  client: Client,
  store: DocumentStore,
  policy?: StoreRefetchPolicy,
): void {
  const internals = internalsOf(client, 'retainStore');
  internals.stores.add(store);
  if (policy !== undefined) {
    internals.storePolicies.set(store, policy);
  }
  internals.windowRefetch.sync();
}

/** Removes a store that cleaned itself up from the teardown set. */
export function releaseStore(client: Client, store: DocumentStore): void {
  const internals = internalsOf(client, 'releaseStore');
  internals.stores.delete(store);
  internals.windowRefetch.sync();
}

/**
 * Coordinates window `focus` and `online` listeners for a `Client`.
 *
 * Listeners attach only when enabled by client defaults or an observed query store, and detach
 * immediately when no active consumer needs them or when the client is disposed.
 */
function createWindowRefetchCoordinator(options: {
  readonly client: Client;
  readonly stores: ReadonlySet<DocumentStore>;
  readonly storePolicies: WeakMap<DocumentStore, StoreRefetchPolicy>;
}): WindowRefetchCoordinator {
  let focusListener: (() => void) | null = null;
  let onlineListener: (() => void) | null = null;
  let disposed = false;

  function effectiveFocus(store: DocumentStore): boolean {
    const policy = options.storePolicies.get(store);
    return policy?.refetchOnFocus ?? options.client.config.refetchOnFocus ?? false;
  }

  function effectiveReconnect(store: DocumentStore): boolean {
    const policy = options.storePolicies.get(store);
    return policy?.refetchOnReconnect ?? options.client.config.refetchOnReconnect ?? false;
  }

  function refetchMatching(
    predicate: (store: DocumentStore) => boolean,
    cause?: RequestCause,
  ): void {
    if (disposed || !options.client.config.enabled) {
      return;
    }
    for (const store of Array.from(options.stores)) {
      if (
        store.kind === 'query' &&
        store.subscriberCount > 0 &&
        !store.state.fetching &&
        predicate(store)
      ) {
        void store
          .send({
            policy: 'NetworkOnly',
            ...(DEV && cause !== undefined ? { cause } : {}),
          })
          .catch(() => undefined);
      }
    }
  }

  function detachFocus(): void {
    if (focusListener !== null && typeof window !== 'undefined') {
      window.removeEventListener('focus', focusListener);
      focusListener = null;
    }
  }

  function detachOnline(): void {
    if (onlineListener !== null && typeof window !== 'undefined') {
      window.removeEventListener('online', onlineListener);
      onlineListener = null;
    }
  }

  return {
    sync(): void {
      if (disposed || typeof window === 'undefined') {
        return;
      }
      let wantFocus = options.client.config.refetchOnFocus ?? false;
      let wantOnline = options.client.config.refetchOnReconnect ?? false;
      if (!wantFocus || !wantOnline) {
        for (const store of options.stores) {
          if (store.kind !== 'query') {
            continue;
          }
          if (!wantFocus && effectiveFocus(store)) {
            wantFocus = true;
          }
          if (!wantOnline && effectiveReconnect(store)) {
            wantOnline = true;
          }
          if (wantFocus && wantOnline) {
            break;
          }
        }
      }

      if (wantFocus && focusListener === null) {
        focusListener = () => {
          refetchMatching(effectiveFocus, DEV ? { reason: 'focus' } : undefined);
        };
        window.addEventListener('focus', focusListener);
      } else if (!wantFocus) {
        detachFocus();
      }

      if (wantOnline && onlineListener === null) {
        onlineListener = () => {
          refetchMatching(effectiveReconnect, DEV ? { reason: 'reconnect' } : undefined);
        };
        window.addEventListener('online', onlineListener);
      } else if (!wantOnline) {
        detachOnline();
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      detachFocus();
      detachOnline();
    },
  };
}

const observerPlugins = new WeakMap<Client, Set<ClientPlugin>>();

/**
 * Attaches an observation plugin (such as Vue DevTools) to `client` without mutating
 * `client.config.plugins`. Returns a disposer that detaches the plugin.
 */
export function attachObserverPlugin(client: Client, plugin: ClientPlugin): () => void {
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

function lazySubscriptionPlugin(): ClientPlugin {
  let loaded: ClientPlugin | null = null;
  return {
    name: 'subscriptionPlugin',
    start: async (ctx) => {
      const mod = await import('./plugins/subscription.js');
      loaded = mod.subscriptionPlugin();
      await loaded.start?.(ctx);
    },
    network: async (ctx) => {
      const state = requestStateOf(ctx);
      if (state.subscriptionClosed || ctx.signal.aborted) {
        return;
      }
      if (loaded === null) {
        const mod = await import('./plugins/subscription.js');
        loaded = mod.subscriptionPlugin();
      }
      if (state.subscriptionClosed || ctx.signal.aborted) {
        return;
      }
      await loaded.network?.(ctx);
    },
    cleanup: (ctx) => {
      if (loaded !== null) {
        loaded.cleanup?.(ctx);
        return;
      }
      const state = requestStateOf(ctx);
      const close = state.closeSubscription;
      state.closeSubscription = null;
      close?.();
      if (!state.subscriptionClosed) {
        state.subscriptionClosed = true;
        state.onSubscriptionClose?.();
      }
    },
  };
}

/** The default plugin list for one artifact kind, with this client's user plugins (§5.2). */
export function pluginsFor(client: Client, kind: ArtifactKind): readonly ClientPlugin[] {
  const observers = DEV ? observerPlugins.get(client) : undefined;
  const userPlugins =
    observers === undefined || observers.size === 0
      ? client.config.plugins
      : [...client.config.plugins, ...observers];
  const kindPlug =
    kind === 'mutation'
      ? mutationPlugin()
      : kind === 'fragment'
        ? fragmentPlugin()
        : kind === 'subscription'
          ? lazySubscriptionPlugin()
          : queryPlugin();
  return [
    cachePlugin(),
    fetchPlugin(),
    kindPlug,
    ...userPlugins,
    throwOnError({ enabled: client.config.throwOnError ?? true }),
  ];
}

function cachedResult<TData>(
  read: DocumentRead<TData>,
  resolved: Variables,
  partialAllowed: boolean,
): QueryResult<TData> {
  if (!read.partial && read.data !== null && !isLoadingFrame(read.data)) {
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

function assertAlive(client: Client, member: string): void {
  if (isClientDisposed(client)) {
    throw new ClientDisposedError(
      `Client.${member} was called on a client that has been disposed (FLM4006).`,
      { hint: 'create one client per app (or per SSR request) and keep it alive for that request' },
    );
  }
}

/** The lifecycle one one-shot call or page request runs on. */
function lifecycleFor<TData>(
  client: Client,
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

/** Fetches one page and writes it into the cache; the caller adopts it (§6.8). */
async function fetchPage(
  client: Client,
  artifact: Artifact,
  variables: Variables,
  direction: 'forward' | 'backward',
  member?: string,
): Promise<void> {
  assertAlive(client, member ?? (direction === 'forward' ? 'fetchNextPage' : 'fetchPreviousPage'));
  const refetch = artifact.refetch;
  if (refetch === undefined) {
    devWarn(
      `A page request was made for "${artifact.name}", which has no @paginate field (FLM4004).`,
      'add @paginate(mode: SinglePage) to the connection field the document reads',
    );
    return;
  }
  const mode = refetch.mode;
  const policy: CachePolicy =
    mode === 'Infinite' ? 'NetworkOnly' : (artifact.policy ?? client.config.cachePolicy);
  const applyUpdates: readonly ('append' | 'prepend')[] =
    mode !== 'Infinite'
      ? []
      : refetch.method === 'offset'
        ? ['append']
        : [direction === 'forward' ? 'append' : 'prepend'];
  const lifecycle = lifecycleFor(client, artifact, variables);
  try {
    await lifecycle.fetch(variables, {
      policy,
      ...(DEV ? { cause: { reason: 'page', detail: direction } } : {}),
      sendOptions: {
        cacheParams: {
          disableSubscriptions: true,
          ...(applyUpdates.length === 0 ? {} : { applyUpdates }),
        },
      },
    });
  } finally {
    lifecycle.dispose();
  }
}

/**
 * The fragment owner's key fields, read off the record the reference points at (§6.8).
 *
 * A key the record holds no value for is skipped rather than sent as `undefined`: the request would
 * otherwise carry a key the write never produced. Houdini reads the same fields off
 * `reference.parent` in `pagination.ts:62-109`.
 */
async function entityVariablesForTarget(
  client: Client,
  reference: FragmentReference,
  target: NonNullable<Artifact['refetchTarget']>,
): Promise<Record<string, unknown>> {
  const { extractKeyValue } = await loadMissingModule();
  const value = extractKeyValue(client.cache, reference.parent, target);
  return value === undefined ? {} : { [target.argName]: value };
}

function entityVariables(
  client: Client,
  reference: FragmentReference,
  targetType: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keyFieldsForType(client.cache.config, targetType)) {
    const resolved = client.cache.storage.resolve(reference.parent, key);
    if (!resolved.found || resolved.value === undefined || resolved.value === null) {
      continue;
    }
    out[key] = resolved.value;
  }
  return out;
}

function attachDeferredTracker(
  client: Client,
  internals: ClientInternals,
  tracker: DeferredOccurrenceTracker,
): DeferredOccurrenceTracker {
  internals.deferredTracker = tracker;
  for (const bucket of internals.pendingDeferredListeners.values()) {
    for (const listener of bucket) {
      listener.attach(tracker);
    }
  }
  internals.pendingDeferredListeners.clear();
  for (const listener of internals.pendingStreamedListeners) {
    listener.attach(tracker);
  }
  internals.pendingStreamedListeners.clear();
  const pendingHydrate = internals.pendingHydrateDeferred.splice(0);
  for (const entries of pendingHydrate) {
    tracker.hydratePending(entries);
  }
  const pendingPatches = internals.pendingStreamPatches.splice(0);
  for (const item of pendingPatches) {
    applyStreamPatchWithTracker(client, tracker, item.patch, item.options);
  }
  return tracker;
}

/** Returns the client's deferred occurrence tracker synchronously if available, else `null`. */
export function getDeferredTrackerSync(client: Client): DeferredOccurrenceTracker | null {
  const internals = internalsOf(client, 'fragmentDeferredState');
  if (internals.deferredTracker !== null) {
    return internals.deferredTracker;
  }
  const ctor = cachedDeferredTrackerCtor ?? (!BROWSER_PROD ? syncDeferredTrackerCtor() : null);
  if (ctor === null) {
    return null;
  }
  cachedDeferredTrackerCtor = ctor;
  return attachDeferredTracker(client, internals, new ctor());
}

function applyStreamPatchWithTracker(
  client: Client,
  tracker: DeferredOccurrenceTracker,
  patch: SerializedStreamPatch,
  options: Omit<HydrateOptions, 'merge'> | undefined,
): void {
  const hasStreamItems = patch.streamItems !== undefined && patch.streamItems.length > 0;
  const hasCacheDelta =
    patch.records !== undefined ||
    patch.links !== undefined ||
    patch.lists !== undefined ||
    patch.pages !== undefined ||
    hasStreamItems;
  const preExistingLists: (readonly [string, string])[] = [];
  if (patch.pendingDeferred !== undefined && patch.pendingDeferred.length > 0) {
    const base = client.cache.storage.baseLayer();
    for (const entry of patch.pendingDeferred) {
      if (
        entry.kind === 'list' &&
        typeof entry.recordId === 'string' &&
        typeof entry.fieldKey === 'string' &&
        client.cache.storage.has(entry.recordId, entry.fieldKey, base)
      ) {
        preExistingLists.push([entry.recordId, entry.fieldKey]);
      }
    }
  }
  if (hasCacheDelta) {
    client.cache.applyStreamDelta(
      {
        ...(patch.records === undefined ? {} : { records: patch.records }),
        ...(patch.links === undefined ? {} : { links: patch.links }),
        ...(patch.lists === undefined ? {} : { lists: patch.lists }),
        ...(patch.pages === undefined ? {} : { pages: patch.pages }),
        ...(hasStreamItems ? { streamItems: patch.streamItems } : {}),
        ...(patch.fetchedAt === undefined ? {} : { fetchedAt: patch.fetchedAt }),
      },
      options,
    );
  }
  if (patch.pendingDeferred !== undefined && patch.pendingDeferred.length > 0) {
    for (const [recordId, fieldKey] of preExistingLists) {
      client.cache.trackSsrStreamList(recordId, fieldKey, { browserOwned: true });
    }
    client.hydratePendingDeferred(patch.pendingDeferred);
  }
  tracker.applyStreamedSettlements(patch.deferred, patch.hasNext);
  for (const settlement of patch.deferred) {
    if (settlement.fieldKey !== undefined) {
      client.cache.releaseSsrStreamList(settlement.recordId, settlement.fieldKey);
    }
  }
  if (!patch.hasNext) {
    client.cache.clearSsrStreamLists();
  }
  if (hasCacheDelta) {
    client.cache.flush();
  }
}

/** Returns the client's missing-field batcher synchronously if available, else `null`. */
export function getMissingBatcherSync(client: Client): MissingFieldBatcher | null {
  const internals = internalsOf(client, 'fetchMissingFields');
  if (internals.missingBatcher !== null) {
    return internals.missingBatcher;
  }
  const missing = getMissingModuleSync();
  if (missing === null) {
    return null;
  }
  internals.missingBatcher = new missing.MissingFieldBatcher(client, () =>
    isClientDisposed(client),
  );
  return internals.missingBatcher;
}

/** Lazily loads and returns the client's missing-field batcher. */
export async function ensureClientMissingBatcher(client: Client): Promise<MissingFieldBatcher> {
  const existing = getMissingBatcherSync(client);
  if (existing !== null) {
    return existing;
  }
  const { MissingFieldBatcher } = await loadMissingModule();
  const internals = internalsOf(client, 'fetchMissingFields');
  if (internals.missingBatcher === null) {
    internals.missingBatcher = new MissingFieldBatcher(client, () => isClientDisposed(client));
  }
  return internals.missingBatcher;
}

export function clientFragmentStatus(client: Client): FragmentStatusTracker {
  return internalsOf(client, 'fragmentStatus').fragmentStatus;
}

/** Returns the client's deferred occurrence tracker if it has already been initialized, else `null`. */
export function clientDeferredTrackerIfActive(client: Client): DeferredOccurrenceTracker | null {
  return internalsOf(client, 'fragmentDeferredState').deferredTracker;
}

/** Lazily initializes and returns the client's deferred occurrence tracker. */
export async function ensureClientDeferredTracker(
  client: Client,
): Promise<DeferredOccurrenceTracker> {
  const existing = getDeferredTrackerSync(client);
  if (existing !== null) {
    return existing;
  }
  const mod = await import('./deferred-tracker.js');
  cachedDeferredTrackerCtor = mod.DeferredOccurrenceTracker;
  const internals = internalsOf(client, 'fragmentDeferredState');
  if (internals.deferredTracker !== null) {
    return internals.deferredTracker;
  }
  return attachDeferredTracker(client, internals, new mod.DeferredOccurrenceTracker());
}

/** Subscribes to streamed SSR settlement updates without forcing `DeferredOccurrenceTracker` to load. */
export function subscribeClientStreamedDeferred(
  client: Client,
  listener: () => void,
): () => void {
  const internals = internalsOf(client, 'subscribeStreamedDeferred');
  const tracker = internals.deferredTracker;
  if (tracker !== null) {
    return tracker.subscribeStreamed(listener);
  }
  let active = true;
  let disposeAttached: (() => void) | null = null;
  const entry: PendingStreamedListener = {
    emit: listener,
    attach: (attachedTracker) => {
      if (active) {
        disposeAttached = attachedTracker.subscribeStreamed(listener);
      }
    },
  };
  internals.pendingStreamedListeners.add(entry);
  return () => {
    if (!active) {
      return;
    }
    active = false;
    disposeAttached?.();
    disposeAttached = null;
    internals.pendingStreamedListeners.delete(entry);
  };
}

/** The `QueryOptions` a one-shot call builds from its own options. */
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

/** The abort reason of a signal, or a fresh `AbortError`. */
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
  if (unwrapped.ref === null && !unwrapped.excluded && value !== null && value !== undefined) {
    devWarn(
      `The reference for fragment "${artifact.name}" is not a { parent, variables } payload (FLM4002).`,
      'read the fragment through the ` $fragments` entry the parent result carries',
    );
  }
  return unwrapped.ref;
}

function unwrapFragmentReference(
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

/** Freezes a result once; nested data is frozen by the cache's read. */
function freezeResult<TData>(value: QueryResult<TData>): QueryResult<TData> {
  return Object.isFrozen(value) ? value : Object.freeze(value);
}

/** Marshals query variables while preserving stripped client-mode `@defer` variables. */
function marshalQueryVariables(
  artifact: Artifact,
  variables: Variables,
  scalars: Client['config']['scalars'],
): Variables {
  const keepStripped =
    artifact.deferred?.some((spec) => spec.client === true) === true &&
    artifact.stripVariables.length > 0;
  return marshalInputs(
    artifact,
    variables,
    scalars,
    keepStripped ? { keepStripped: true } : undefined,
  );
}

type DeferredRetryPhase = 'running' | 'aborted' | 'settled';

/**
 * Shared state machine for one targeted `@defer` retry fetch (`running -> aborted | settled`).
 * Transitions to `settled` only after publication succeeds so an exception never leaves state pending.
 */
async function runDeferredRetryFetch(params: {
  readonly cache: Cache;
  readonly batcher: MissingFieldBatcher;
  readonly missingFieldCount: MissingModule['missingFieldCount'];
  readonly companion: Artifact<'query'>;
  readonly refs: readonly FragmentReference[];
  readonly signal?: AbortSignal;
  readonly isStale: () => boolean;
  readonly onAbort: () => void;
  readonly onComplete: (outcome: {
    readonly errors: readonly GraphQLResponseError[];
    readonly failedDelivery: boolean;
  }) => void;
  readonly onError: (error: unknown) => void;
}): Promise<void> {
  const {
    cache,
    batcher,
    missingFieldCount,
    companion,
    refs,
    signal,
    isStale,
    onAbort,
    onComplete,
    onError,
  } = params;
  let phase: DeferredRetryPhase = 'running';
  let resolveAbort: (() => void) | null = null;

  const abortNow = (): void => {
    if (phase !== 'running') {
      return;
    }
    phase = 'aborted';
    onAbort();
    resolveAbort?.();
  };

  const abortRace =
    signal === undefined
      ? null
      : new Promise<null>((resolve) => {
          resolveAbort = () => resolve(null);
          signal.addEventListener('abort', abortNow, { once: true });
        });

  try {
    const missingBefore = refs.reduce(
      (total, ref) => total + missingFieldCount(cache, companion, ref),
      0,
    );
    const fetchPromise = Promise.all(
      refs.map((ref) =>
        batcher.enqueue(companion, ref, {
          ...(signal === undefined ? {} : { signal }),
          force: true,
        }),
      ),
    );
    const perRef =
      abortRace === null ? await fetchPromise : await Promise.race([fetchPromise, abortRace]);
    if (phase !== 'running' || perRef === null || signal?.aborted === true || isStale()) {
      abortNow();
      return;
    }
    const errors = perRef.flat();
    const missingAfter = refs.reduce(
      (total, ref) => total + missingFieldCount(cache, companion, ref),
      0,
    );
    const failedDelivery =
      (missingAfter > 0 && missingAfter >= missingBefore) ||
      (missingBefore === 0 && errors.length > 0);
    onComplete({ errors, failedDelivery });
    phase = 'settled';
  } catch (error) {
    if (phase !== 'running' || signal?.aborted === true || isStale()) {
      abortNow();
      return;
    }
    onError(error);
    phase = 'settled';
  } finally {
    signal?.removeEventListener('abort', abortNow);
  }
}
