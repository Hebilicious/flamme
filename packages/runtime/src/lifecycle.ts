/**
 * `QueryLifecycle`: the seam for a future `@flamme-graphql/xstate` (§5.8, D5).
 *
 * `DocumentStore` **wraps** a lifecycle rather than implementing it: it is constructed with the
 * `createQueryLifecycle` result (or `ClientConfig.lifecycle`) and forwards `result`, `snapshot`,
 * `subscribe`, `fetch`, `invalidate` and `dispose`, adding only the store-level surface.
 *
 * `DefaultQueryLifecycle` is the hand-rolled implementation behind `createQueryLifecycle` (D5). It
 * owns the store's state, its listeners, the monotonic request id and the request's abort
 * controller, and it runs the plugin pipeline in `fetch`. Teardown is restartable: `dispose()`
 * aborts, unsubscribes and clears the listeners, and the next `subscribe`/`fetch` starts it again,
 * which is what lets `DocumentStore.cleanup()` and a later subscriber share one store (§5.3).
 */
import type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  FragmentReference,
  Variables,
} from './artifact.js';
import type { Client, QueryOptions, TransportResponse } from './client.js';
import type { ClientPlugin, RequestContext } from './pipeline.js';
import { cleanupPlugins, createRequestContext, requestStateOf, runPipeline } from './pipeline.js';
import { cacheCapabilitiesOf, clientCapabilitiesOf, isLoadingFrameFor } from './capabilities.js';
import { NO_DEFERRED, type QueryResult } from './result.js';
import {
  dedupeConfigOf,
  requestKey,
  resolveCachePolicy,
  stableStringify,
  type InFlightRequest,
  type RequestRegistry,
} from './requests.js';
import { applyOperations } from './plugins/mutation.js';
import { recordTransportFailure } from './plugins/fetch.js';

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

declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_SUBSCRIPTIONS: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_SUBSCRIPTIONS: boolean =
  typeof FLAMME_CAP_SUBSCRIPTIONS === 'undefined' || FLAMME_CAP_SUBSCRIPTIONS;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
import {
  ROOT_RECORD,
  readDocument,
  writeDocument,
  reportPartial,
  resolveExposedData,
} from './reader.js';
import { sameVariables } from './cache/read.js';
import { buildRequest, marshalInputsWith } from './variables-core.js';
import {
  isClientDisposed,
  emptyResult,
  clientRequests,
  clientFragmentStatus,
  pluginsFor,
} from './client.js';
import {
  allocateCorrelationId,
  emitRequestTrace,
  safeErrorMessage,
  type RequestCause,
  type RequestOutcomeKind,
} from './causality.js';
import { ClientDisposedError } from './errors.js';

export interface QueryLifecycle<TData = unknown> {
  /** Current result. Plain object; never a Vue ref (this package does not import vue). */
  readonly result: QueryResult<TData>;
  /** Frozen snapshot identity that changes only when the result changes. */
  readonly snapshot: unknown;
  subscribe(listener: (result: QueryResult<TData>) => void): () => void;
  fetch(variables: Variables, options?: QueryOptions): Promise<QueryResult<TData>>;
  /** Mark the data stale and re-read; does not necessarily hit the network. */
  invalidate(): void;
  dispose(): void;
}

/**
 * The factory the `Client` accepts. A replacement implementation (e.g. `@flamme-graphql/xstate`) is
 * installed with `ClientConfig.lifecycle`; nothing else changes.
 */
export interface QueryLifecycleOptions<TData> {
  readonly client: Client;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  /** Whether automatic background refetches are allowed for this lifecycle. Default `true`. */
  readonly enabled?: boolean | (() => boolean);
  readonly plugins: readonly ClientPlugin[];
  /** The client's in-flight table, so two stores share one request (§5.6, additive). */
  readonly requests?: RequestRegistry;
  /** The fragment reference a fragment store reads through (§5.3, additive). */
  readonly reference?: FragmentReference;
  /** `Client.subscribe`'s payload-channel open hook (additive). */
  readonly onSubscriptionOpen?: () => void;
  /** `Client.subscribe`'s payload-channel close hook (additive). */
  readonly onSubscriptionClose?: () => void;
  /** `Client.subscribe`'s accepted transport payload hook (additive). */
  readonly onSubscriptionPayload?: (result: QueryResult<TData>) => void;
  /** `true` for one-shot calls (`Client.query`/`Client.mutate`) that await network settlement even under `CacheAndNetwork`. */
  readonly awaitNetwork?: boolean;
}

/** The lifecycle every store is built on in v1. */
export interface DefaultQueryLifecycle<TData = unknown> extends QueryLifecycle<TData> {}

/** The outcome of one `fetch`, including the failure the `throwOnError` plugin produced. */
export interface RequestOutcome<TData> {
  readonly result: QueryResult<TData>;
  readonly failure: unknown;
  readonly aborted: boolean;
  readonly abortReason: unknown;
}

/** The hand-rolled lifecycle: state, listeners, request ids, dedupe and the plugin pipeline. */
class DefaultLifecycle<TData = unknown> implements QueryLifecycle<TData> {
  readonly #client: Client;
  readonly #artifact: Artifact<ArtifactKind, TData>;
  readonly #plugins: readonly ClientPlugin[];
  readonly #requests: RequestRegistry | undefined;
  readonly #reference: FragmentReference | null;
  readonly #onSubscriptionOpen: (() => void) | undefined;
  readonly #onSubscriptionClose: (() => void) | undefined;
  readonly #onSubscriptionPayload: ((result: QueryResult<TData>) => void) | undefined;
  readonly #awaitNetwork: boolean;
  readonly #listeners = new Set<(result: QueryResult<TData>) => void>();

  #variables: Variables;
  readonly #enabled: boolean | (() => boolean);
  #subscriptionPolicy: CachePolicy | null = null;
  #requestContext: Readonly<Record<string, unknown>> | undefined;
  #requestHeaders: Readonly<Record<string, string>> | undefined;
  #resending = false;
  #partialRecoveryAttempted = false;
  #retainedData: TData | null = null;
  #result: QueryResult<TData>;
  #requestId = 0;
  #generation = 0;
  #silentRequestId: number | null = null;
  #controller: AbortController | null = null;
  #context: RequestContext<TData> | null = null;
  #subscription: (() => void) | null = null;
  /** Unregisters this request's first-payload observer (`QueryOptions.onFirstPayload`). */
  #stopFirstPayload: (() => void) | null = null;

  constructor(options: QueryLifecycleOptions<TData>, preMarshalled?: Variables) {
    this.#client = options.client;
    this.#artifact = options.artifact;
    this.#plugins = options.plugins;
    this.#requests = options.requests;
    this.#reference = options.reference ?? null;
    this.#onSubscriptionOpen = options.onSubscriptionOpen;
    this.#onSubscriptionClose = options.onSubscriptionClose;
    this.#onSubscriptionPayload = options.onSubscriptionPayload;
    this.#awaitNetwork = options.awaitNetwork === true;
    this.#enabled = options.enabled ?? true;
    this.#variables =
      preMarshalled ??
      resolveInputVariables(
        options.artifact,
        options.variables ?? {},
        options.client.config.scalars,
        cacheCapabilitiesOf(options.client.cache).scalars,
      );
    const deferCap = CAP_DEFER ? clientCapabilitiesOf(options.client).clientDefer : null;
    const tracker = CAP_DEFER ? (deferCap?.trackerIfActive(options.client) ?? null) : null;
    const queryKey =
      !CAP_DEFER || tracker === null
        ? ''
        : `${options.artifact.hash}::${stableStringify(this.#variables)}`;
    const trackedDeferred = !CAP_DEFER
      ? null
      : (tracker?.statusForQuery(
          options.client.cache,
          options.artifact,
          this.#variables,
          queryKey,
        ) ?? null);
    const deferred = !CAP_DEFER
      ? NO_DEFERRED
      : (trackedDeferred?.deferred ??
        (deferCap === null
          ? NO_DEFERRED
          : deferCap.cacheInitialState(options.client, options.artifact, this.#variables)));
    const hasNext = !CAP_DEFER
      ? false
      : (trackedDeferred?.hasNext ?? Object.values(deferred).includes('pending'));
    const initial = options.initialValue ?? null;
    if (
      initial !== null &&
      (!CAP_LOADING || !isLoadingFrameFor(options.client.cache, initial)) &&
      options.client.cache.storage.layers.length === 1
    ) {
      this.#retainedData = initial;
    }
    this.#result = freezeResult<TData>({
      data: initial,
      errors: trackedDeferred?.errors ?? null,
      fetching: options.fetching ?? options.artifact.kind === 'query',
      partial: false,
      stale: false,
      source: null,
      variables: Object.keys(this.#variables).length === 0 ? null : this.#variables,
      extensions: null,
      hasNext,
      deferred,
    });
  }

  /** A plain non-optimistic one-shot leader writes directly to the base layer and settles with one
   * masked read. Joined, incremental and failed responses resume at afterNetwork with the original epoch. */
  static async mutate<T>(
    this: void,
    client: Client,
    artifact: Artifact<'mutation', T>,
    inputs: Variables,
  ): Promise<QueryResult<T>> {
    if (BROWSER_PROD) {
      return emptyResult<T>(inputs);
    }
    const variables = marshalInputsWith(
      artifact,
      inputs,
      client.config.scalars,
      cacheCapabilitiesOf(client.cache).scalars,
    );
    const requests = clientRequests(client);
    const controller = new AbortController();
    const entry = requests.create<T>(requestKey(artifact, variables), 1, controller);
    const cache = client.cache;
    const epoch = cache.dataEpoch;
    await Promise.resolve();
    if (isClientDisposed(client)) return rejectDisposedMutation(entry, variables, requests);
    let response: TransportResponse | null = null;
    let failure: unknown;
    try {
      const transport = client.config.fetch;
      response = await transport(buildRequest(artifact, variables), controller.signal);
      if (
        (CAP_LISTS || CAP_PAGINATE) &&
        response.data !== undefined &&
        response.data !== null &&
        !isClientDisposed(client) &&
        epoch === cache.dataEpoch
      ) {
        const cacheCaps = cacheCapabilitiesOf(cache);
        if (CAP_LISTS && cacheCaps.lists !== null) {
          await cacheCaps.lists.ensureLoaded(cache, artifact);
        }
        if (CAP_PAGINATE && cacheCaps.pages !== null && artifact.refetch !== undefined) {
          await cacheCaps.pages.ensureLoaded(cache);
        }
      }
    } catch (error) {
      response = null;
      failure = error;
    }
    if (isClientDisposed(client)) return rejectDisposedMutation(entry, variables, requests);
    if (
      entry.refs !== 1 ||
      epoch !== cache.dataEpoch ||
      response?.data === undefined ||
      response.data === null ||
      response.hasNext ||
      response.errors?.length
    ) {
      const store = new DefaultLifecycle<T>(
        { client, artifact, requests, plugins: pluginsFor(client, 'mutation') },
        variables,
      );
      return store.#resumeMutate(controller, entry, epoch, response, failure, variables);
    }
    try {
      writeDocument(cache, artifact, response.data, variables);
      if (CAP_LISTS) {
        applyOperations(cache, artifact, response.data, variables, cache.storage.baseLayer());
      }
      if (CAP_PAGINATE && artifact.refetch !== undefined) {
        cache.capturePage(artifact, variables);
      }
      const read = readDocument<T>(cache, artifact, variables);
      const exposed = resolveExposedData({
        read,
        partialAllowed: artifact.partial === true,
        retained: null,
        optimistic: false,
        artifactName: artifact.name,
      });
      const result = freezeResult<T>({
        data: exposed.data,
        partial: reportPartial(read.partial, artifact.partial === true),
        stale: read.stale,
        source: 'network',
        errors: response.errors ?? null,
        extensions: response.extensions ?? null,
        fetching: false,
        variables,
        hasNext: false,
        deferred: NO_DEFERRED,
      });
      entry.result = result;
      entry.resolve(result);
      return result;
    } catch (error) {
      entry.failure = error;
      entry.resolve(emptyResult<T>(variables));
      throw error;
    } finally {
      requests.release(entry);
    }
  }

  /** The current result: a frozen object, replaced rather than mutated on every change. */
  get result(): QueryResult<TData> {
    return this.#result;
  }

  /** The frozen snapshot identity; the result object itself, which changes only when it changes. */
  get snapshot(): unknown {
    return this.#result;
  }

  /** The store's variables as the last non-page request left them. */
  get variables(): Variables {
    return this.#variables;
  }

  /** Subscribe to result changes; the listener runs immediately with the current result (§5.3). */
  subscribe(listener: (result: QueryResult<TData>) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#result);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.#listeners.delete(listener);
    };
  }

  /** Runs one request through the pipeline and resolves with the store's final state. */
  async fetch(variables: Variables, options: QueryOptions = {}): Promise<QueryResult<TData>> {
    const outcome = await this.run(variables, options);
    if (outcome.failure !== undefined) {
      throw outcome.failure;
    }
    return this.#result;
  }

  /** `fetch` without the `throwOnError` rejection, for callers that need the abort reason. */
  async run(variables: Variables, options: QueryOptions = {}): Promise<RequestOutcome<TData>> {
    const client = this.#client;
    if (isClientDisposed(client)) {
      throw new ClientDisposedError(
        'This store belongs to a client that has been disposed, so it can never be delivered (FLM4006).',
        {
          hint: 'create one client per app (or per SSR request) and keep it alive for that request',
        },
      );
    }

    const artifact = this.#artifact;
    const send = options.sendOptions ?? {};
    const pageRequest = CAP_PAGINATE && send.cacheParams?.disableSubscriptions === true;
    const setup = options.setup === true;
    const resolved = this.#resending
      ? variables
      : resolveInputVariables(
          artifact,
          variables,
          client.config.scalars,
          cacheCapabilitiesOf(client.cache).scalars,
        );
    const fallback = artifact.kind === 'mutation' ? 'NetworkOnly' : client.config.cachePolicy;
    const policy = resolveCachePolicy(options.policy, artifact, fallback);
    if (!this.#resending) {
      this.#subscriptionPolicy = policy;
      this.#partialRecoveryAttempted = false;
      if (!setup && !pageRequest) {
        this.#requestContext = options.context;
        this.#requestHeaders = options.headers;
      }
    }
    const subscriptionPolicy = this.#subscriptionPolicy ?? policy;
    const previousRequestId = this.#requestId;
    const previousController = this.#controller;
    const requestId = ++this.#requestId;
    const generation = this.#generation;
    if (!pageRequest) {
      if (!sameVariables(this.#variables, resolved)) {
        this.#retainedData = null;
      }
      this.#variables = resolved;
    }

    const controller = new AbortController();
    this.#controller = controller;
    const detach = bridgeSignal(options.signal, controller);
    const before = this.#result;
    this.#silentRequestId = send.silenceEcho === true ? requestId : null;

    const entry = setup
      ? null
      : this.#acquire(artifact, resolved, controller, requestId, options.context, options.headers);
    const joined = entry !== null && entry.controller !== controller;
    const cause: RequestCause | undefined =
      DEV && !setup ? (options.cause ?? { reason: 'manual' }) : undefined;
    const correlationId = DEV && !setup ? allocateCorrelationId(client) : undefined;
    const startedAt = DEV && !setup ? Date.now() : 0;
    const causes: RequestCause[] | undefined = cause === undefined ? undefined : [cause];
    if (DEV && joined && entry !== null && cause !== undefined) {
      entry.causes?.push(cause);
    } else if (DEV && !setup && !joined && entry !== null && correlationId !== undefined) {
      entry.correlationId = correlationId;
      if (causes !== undefined) {
        entry.causes = causes;
      }
    }
    const emitDeduped = (leaderId: number | undefined): void => {
      if (!DEV || correlationId === undefined || cause === undefined) {
        return;
      }
      const endedAt = Date.now();
      emitRequestTrace(client, {
        correlationId,
        operationName: artifact.name,
        kind: artifact.kind,
        hash: artifact.hash,
        policy,
        cause,
        causes: [cause],
        outcome: 'deduped',
        ...(leaderId === undefined ? {} : { after: leaderId }),
        startedAt,
        endedAt,
        durationMs: Math.max(0, endedAt - startedAt),
        errors: [],
      });
    };
    if (joined && entry !== null && entry.controller === previousController) {
      this.#requestId = previousRequestId;
      this.#controller = previousController;
      detach();
      await entry.promise;
      if (DEV) {
        emitDeduped(entry.correlationId);
      }
      return {
        result: this.#result,
        failure: entry.failure,
        aborted: false,
        abortReason: undefined,
      };
    }
    const releaseLeader = this.#makeReleaseLeader(entry, controller, joined);
    let lastResult = this.#result;
    const ctx = this.#buildContext({
      options,
      controller,
      requestId,
      setup,
      policy,
      subscriptionPolicy,
      resolved,
      send,
      entry,
      releaseLeader,
      onCommitResult: (next) => {
        lastResult = next;
      },
      ...(correlationId === undefined ? {} : { correlationId }),
      ...(cause === undefined ? {} : { cause }),
      ...(causes === undefined ? {} : { causes }),
    });
    this.#context = ctx;
    const state = requestStateOf(ctx);
    if (CAP_DEFER) {
      this.#observeFirstPayload(entry, requestId, generation, options);
    }

    if (
      CAP_FRAGMENTS &&
      !setup &&
      !joined &&
      artifact.kind === 'query' &&
      !pageRequest &&
      policy !== 'CacheOnly' &&
      client.config.enabled
    ) {
      const willFetch =
        policy === 'NetworkOnly' ||
        policy === 'CacheAndNetwork' ||
        (() => {
          const pre = readDocument(client.cache, artifact, resolved);
          return (
            (!pre.hasData && pre.requiredNullPath === undefined) || pre.fetchPartial || pre.stale
          );
        })();
      if (willFetch) {
        const tracker = clientFragmentStatus(client);
        if (tracker !== null) {
          state.fragmentRequestId = tracker.startRequest(client.cache, artifact, resolved);
        }
      }
    }

    try {
      if (entry !== null && joined) {
        const outcome = await this.#join(
          entry,
          controller,
          requestId,
          generation,
          resolved,
          before,
        );
        if (DEV) {
          emitDeduped(entry.correlationId);
        }
        return outcome;
      }
      if (setup) {
        this.#seed(ctx, false);
        const failure = await this.#complete(
          runPipeline(this.#plugins, ctx, { setup: true }),
          entry,
          requestId,
          generation,
          before,
          releaseLeader,
          () => lastResult,
        );
        return { result: this.#result, failure, aborted: false, abortReason: undefined };
      }
      const traceMeta =
        DEV && correlationId !== undefined && cause !== undefined && causes !== undefined
          ? { correlationId, cause, causes, startedAt, ctx }
          : undefined;
      if (policy === 'CacheAndNetwork' && !pageRequest && !this.#awaitNetwork) {
        this.#seed(ctx, true);
        const background = runPipeline(this.#plugins, ctx, { setup: false });
        void this.#complete(
          background,
          entry,
          requestId,
          generation,
          before,
          releaseLeader,
          () => lastResult,
          traceMeta,
        );
        return { result: this.#result, failure: undefined, aborted: false, abortReason: undefined };
      }
      const failure = await this.#complete(
        runPipeline(this.#plugins, ctx, { setup: false }),
        entry,
        requestId,
        generation,
        before,
        releaseLeader,
        () => lastResult,
        traceMeta,
      );
      return {
        result: this.#result,
        failure,
        aborted: state.aborted,
        abortReason: state.abortReason,
      };
    } finally {
      detach();
      if (this.#controller === controller) {
        this.#controller = null;
      }
    }
  }

  /** Marks the data stale and re-reads it, so the next `CacheOrNetwork` send refetches (§6.9). */
  invalidate(): void {
    this.#partialRecoveryAttempted = false;
    this.#client.cache.markRecordStale(ROOT_RECORD);
    const read = readDocument<TData>(this.#client.cache, this.#artifact, this.#variables, {
      previous: this.#result.data,
    });
    const loadingCap = CAP_LOADING ? cacheCapabilitiesOf(this.#client.cache).loading : null;
    const exposed = resolveExposedData({
      read,
      partialAllowed: this.#artifact.partial === true,
      allowLoadingFrame:
        CAP_LOADING && this.#artifact.enableLoadingState !== undefined && this.#result.fetching,
      retained: this.#retainedData,
      optimistic: this.#client.cache.storage.layers.length > 1,
      artifactName: this.#artifact.name,
      ...(CAP_LOADING && loadingCap !== null ? { isLoadingFrame: loadingCap.isLoadingFrame } : {}),
    });
    this.#retainedData = exposed.nextRetained;
    this.commitResult({
      data: exposed.data,
      partial: this.#partial(read.partial),
      stale: true,
      source: read.partial ? 'partial' : 'cache',
    });
  }

  /** Drops any retained complete data immediately on `cache.clearData()`. */
  clearData(): void {
    this.#retainedData = null;
    this.#partialRecoveryAttempted = false;
    this.commitResult({ data: null, errors: null, stale: false, partial: false });
  }

  /** Aborts the request in flight, drops the cache subscription and clears the listeners. */
  dispose(): void {
    this.#generation += 1;
    this.#silentRequestId = null;
    this.#partialRecoveryAttempted = false;
    this.#requestContext = undefined;
    this.#requestHeaders = undefined;
    this.#controller?.abort();
    this.#controller = null;
    this.#subscription?.();
    this.#subscription = null;
    if (CAP_DEFER) {
      this.#stopFirstPayload?.();
      this.#stopFirstPayload = null;
    }
    cleanupPlugins(this.#plugins, this.#context);
    this.#context = null;
    this.#listeners.clear();
    const loadingFrame = CAP_LOADING && isLoadingFrameFor(this.#client.cache, this.#result.data);
    if (this.#result.fetching || loadingFrame) {
      this.#result = freezeResult({
        ...this.#result,
        fetching: false,
        ...(loadingFrame ? { data: null } : {}),
      });
    }
  }

  /** Replaces the result and notifies (backing `DocumentStore.set`). */
  setResult(value: QueryResult<TData>): void {
    this.#result = freezeResult(value);
    this.#notify();
  }

  /** Merges a patch into the result and notifies (the lifecycle's own public commit). */
  commitResult(patch: Partial<QueryResult<TData>>): void {
    const next = mergeResult(this.#result, patch);
    if (next === this.#result) {
      return;
    }
    this.#result = next;
    this.#notify();
  }

  /**
   * Attaches this request's `onFirstPayload` observer to the entry it leads or joined (§7.13).
   *
   * One channel serves both: the leader publishes from the commit that announced `hasNext: true`,
   * a joiner is handed the same result through the entry. The read itself still settles with the
   * whole response, so the observation never changes what `fetch` resolves with.
   */
  #observeFirstPayload(
    entry: InFlightRequest<TData> | null,
    requestId: number,
    generation: number,
    options: QueryOptions,
  ): void {
    if (!CAP_DEFER) {
      return;
    }
    this.#stopFirstPayload?.();
    this.#stopFirstPayload = null;
    const observer = options.onFirstPayload;
    if (entry === null || observer === undefined) {
      return;
    }
    this.#stopFirstPayload = entry.onFirstPayload((result) => {
      if (requestId !== this.#requestId || generation !== this.#generation) {
        return;
      }
      observer(result);
    });
  }

  #makeReleaseLeader(
    entry: InFlightRequest<TData> | null,
    controller: AbortController,
    joined: boolean,
  ): () => void {
    let released = false;
    return () => {
      if (this.#controller === controller) {
        this.#controller = null;
      }
      if (entry !== null && !joined && !released) {
        released = true;
        this.#requests?.detach(entry);
        this.#requests?.release(entry);
      }
    };
  }

  async #resumeMutate(
    controller: AbortController,
    entry: InFlightRequest<TData>,
    epoch: number,
    response: TransportResponse | null,
    failure: unknown,
    variables: Variables,
  ): Promise<QueryResult<TData>> {
    if (BROWSER_PROD) {
      return emptyResult<TData>(variables);
    }
    let lastResult = this.#result;
    const releaseLeader = this.#makeReleaseLeader(entry, controller, false);
    const ctx = this.#buildContext({
      options: {},
      controller,
      requestId: ++this.#requestId,
      setup: false,
      policy: 'NetworkOnly',
      resolved: variables,
      send: {},
      entry,
      releaseLeader,
      onCommitResult: (next) => {
        lastResult = next;
      },
    });
    this.#context = ctx;
    const state = requestStateOf(ctx);
    state.epoch = epoch;
    state.shouldFetch = true;
    state.fetched = true;
    state.response = response;
    if (response === null) {
      recordTransportFailure(state, failure, controller.signal, this.#artifact.name);
    }
    const before = this.#result;
    try {
      ctx.commit({ fetching: true, variables, errors: null });
      const error = await this.#complete(
        runPipeline(this.#plugins, ctx, { setup: true }),
        entry,
        this.#requestId,
        this.#generation,
        before,
        releaseLeader,
        () => lastResult,
      );
      if (error !== undefined) throw error;
      return this.#result;
    } finally {
      this.dispose();
    }
  }

  #buildContext(init: {
    readonly options: QueryOptions;
    readonly controller: AbortController;
    readonly requestId: number;
    readonly setup: boolean;
    readonly policy: CachePolicy;
    readonly subscriptionPolicy?: CachePolicy;
    readonly resolved: Variables;
    readonly send: NonNullable<QueryOptions['sendOptions']>;
    /** The in-flight entry this store leads, when no other store led it first. */
    readonly entry: InFlightRequest<TData> | null;
    readonly releaseLeader: () => void;
    readonly onCommitResult: (next: QueryResult<TData>) => void;
    readonly correlationId?: number;
    readonly cause?: RequestCause;
    readonly causes?: readonly RequestCause[];
  }): RequestContext<TData> {
    return createRequestContext<TData>({
      client: this.#client,
      cache: this.#client.cache,
      artifact: this.#artifact,
      variables: init.resolved,
      storeVariables: this.#variables,
      policy: init.policy,
      subscriptionPolicy: init.subscriptionPolicy ?? init.policy,
      signal: init.controller.signal,
      ...(init.options.context === undefined ? {} : { context: init.options.context }),
      ...(init.options.headers === undefined ? {} : { headers: init.options.headers }),
      requestId: init.requestId,
      ...(DEV && init.correlationId !== undefined ? { correlationId: init.correlationId } : {}),
      ...(DEV && init.cause !== undefined ? { cause: init.cause } : {}),
      ...(DEV && init.causes !== undefined ? { causes: init.causes } : {}),
      setup: init.setup,
      silenceEcho: init.send.silenceEcho === true,
      pageRequest: init.send.cacheParams?.disableSubscriptions === true,
      pageUpdates: init.send.cacheParams?.applyUpdates ?? [],
      ...(init.send.optimistic === undefined ? {} : { optimistic: init.send.optimistic }),
      ...(init.send.persistMaxAge === undefined ? {} : { persistMaxAge: init.send.persistMaxAge }),
      ...(init.options.fetch === undefined ? {} : { fetcher: init.options.fetch }),
      ...(this.#reference === null ? {} : { reference: this.#reference }),
      commit: (patch) => {
        if (init.requestId !== this.#requestId) {
          return;
        }
        const entry = init.entry;
        const previous = this.#result;
        const next = mergeResult(previous, patch);
        init.onCommitResult(next);
        if (patch.fetching === false) {
          init.releaseLeader();
        }
        const changed = next !== previous;
        if (changed) {
          this.#result = next;
          if (this.#silentRequestId !== init.requestId && this.#listeners.size > 0) {
            this.#notify();
          }
        }
        if (entry !== null && entry.controller === init.controller) {
          entry.joins.publish(patch);
          if (CAP_DEFER && patch.hasNext === true) {
            entry.publishFirstPayload(next);
          }
        }
      },
      commitBackground: (patch) => this.#write(patch, false),
      fetchNetwork: async (): Promise<TransportResponse> =>
        this.#client.config.fetch(
          {
            ...buildRequest(this.#artifact, init.resolved),
            ...(init.options.context === undefined ? {} : { context: init.options.context }),
            ...(init.options.headers === undefined ? {} : { headers: init.options.headers }),
          },
          init.controller.signal,
        ),
      installSubscription: (dispose) => {
        if (init.requestId !== this.#requestId) {
          dispose();
          return;
        }
        this.#installSubscription(dispose);
      },
      currentResult: () => this.#result,
      resend: (policy: CachePolicy) => {
        if (!this.#isAutoRefetchEnabled()) {
          return;
        }
        this.#resending = true;
        const pending = this.fetch(this.#variables, {
          policy,
          ...(this.#requestContext === undefined ? {} : { context: this.#requestContext }),
          ...(this.#requestHeaders === undefined ? {} : { headers: this.#requestHeaders }),
          ...(DEV ? { cause: { reason: 'refetch' } } : {}),
        });
        this.#resending = false;
        void pending.catch(() => {});
      },
      canAutoRefetch: () => this.#isAutoRefetchEnabled(),
      tryPartialRecovery: () => {
        if (this.#partialRecoveryAttempted) {
          return false;
        }
        this.#partialRecoveryAttempted = true;
        return true;
      },
      resetPartialRecovery: () => {
        this.#partialRecoveryAttempted = false;
      },
      getRetainedData: () => this.#retainedData,
      setRetainedData: (value) => {
        this.#retainedData = value;
      },
      ...(CAP_SUBSCRIPTIONS && this.#onSubscriptionOpen !== undefined
        ? { onSubscriptionOpen: this.#onSubscriptionOpen }
        : {}),
      ...(CAP_SUBSCRIPTIONS && this.#onSubscriptionClose !== undefined
        ? { onSubscriptionClose: this.#onSubscriptionClose }
        : {}),
      ...(CAP_SUBSCRIPTIONS && this.#onSubscriptionPayload !== undefined
        ? { onSubscriptionPayload: this.#onSubscriptionPayload }
        : {}),
    });
  }

  #acquire(
    artifact: Artifact<ArtifactKind, TData>,
    variables: Variables,
    controller: AbortController,
    requestId: number,
    context: Readonly<Record<string, unknown>> | undefined,
    headers: Readonly<Record<string, string>> | undefined,
  ): InFlightRequest<TData> | null {
    const registry = this.#requests;
    if (registry === undefined) {
      return null;
    }
    const key = requestKey(artifact, variables, context, headers);
    const existing = registry.get<TData>(key);
    if (existing === undefined) {
      return registry.create<TData>(key, requestId, controller);
    }
    if (existing.controller.signal.aborted || dedupeConfigOf(artifact).cancelFirst) {
      registry.cancel(existing);
      return registry.create<TData>(key, requestId, controller);
    }
    return existing;
  }

  /** A store that joined an in-flight request: it follows the leader's commits, then copies its result. */
  async #join(
    entry: InFlightRequest<TData>,
    controller: AbortController,
    requestId: number,
    generation: number,
    resolved: Variables,
    before: QueryResult<TData>,
  ): Promise<RequestOutcome<TData>> {
    entry.refs += 1;
    let joinReleased = false;
    const releaseJoin = (): void => {
      if (this.#controller === controller) {
        this.#controller = null;
      }
      if (!joinReleased) {
        joinReleased = true;
        this.#requests?.release(entry);
      }
    };
    this.#commit(requestId, { fetching: true, variables: resolved, errors: null });
    const leave = entry.joins.add((patch) => {
      if (requestId === this.#requestId && generation === this.#generation) {
        if (patch.fetching === false && this.#controller === controller) {
          this.#controller = null;
        }
        this.#write(patch, false);
      }
    });
    let failure: unknown;
    let shared: QueryResult<TData> | null = null;
    try {
      await entry.promise;
      failure = entry.failure;
      shared = entry.result;
    } finally {
      leave();
      if (CAP_DEFER) {
        this.#stopFirstPayload?.();
        this.#stopFirstPayload = null;
      }
      releaseJoin();
    }
    if (shared !== null && requestId === this.#requestId && generation === this.#generation) {
      this.#commit(requestId, {
        data: shared.data,
        errors: shared.errors,
        partial: shared.partial,
        stale: shared.stale,
        source: shared.source,
        extensions: shared.extensions,
        hasNext: shared.hasNext,
        deferred: shared.deferred,
        fetching: false,
        variables: resolved,
      });
    }
    if (this.#prepareFinish(requestId, generation, before)) {
      this.#notify();
    }
    return { result: this.#result, failure, aborted: false, abortReason: undefined };
  }

  /** Awaits one pipeline run, finalises the state and settles the shared entry. */
  async #complete(
    running: Promise<void>,
    entry: InFlightRequest<TData> | null,
    requestId: number,
    generation: number,
    before: QueryResult<TData>,
    releaseLeader: () => void,
    getLastResult: () => QueryResult<TData>,
    trace?: {
      readonly correlationId: number;
      readonly cause: RequestCause;
      readonly causes: readonly RequestCause[];
      readonly startedAt: number;
      readonly ctx: RequestContext<TData>;
    },
  ): Promise<unknown> {
    let failure: unknown;
    try {
      await running;
    } catch (error) {
      failure = error;
    }
    const shouldNotify = this.#prepareFinish(requestId, generation, before);
    const finalResult =
      requestId === this.#requestId && generation === this.#generation
        ? this.#result
        : getLastResult();
    releaseLeader();
    if (entry !== null) {
      entry.failure = failure;
      entry.result = finalResult;
      entry.resolve(finalResult);
    }
    if (shouldNotify) {
      this.#notify();
    }
    if (DEV && trace !== undefined) {
      const state = requestStateOf(trace.ctx);
      const endedAt = Date.now();
      const errors = trace.ctx.result.errors?.map((err) => err.message) ?? [];
      if (errors.length === 0) {
        const errObj = failure ?? state.error;
        if (errObj !== undefined) {
          errors.push(safeErrorMessage(errObj));
        }
      }
      let outcome: RequestOutcomeKind;
      if (state.aborted) {
        outcome = 'aborted';
      } else if (failure !== undefined || state.error !== undefined || errors.length > 0) {
        outcome = 'failed';
      } else if (!state.fetched && trace.ctx.result.source === 'cache') {
        outcome = 'cache-hit';
      } else {
        outcome = 'network';
      }
      emitRequestTrace(this.#client, {
        correlationId: trace.correlationId,
        operationName: this.#artifact.name,
        kind: this.#artifact.kind,
        hash: this.#artifact.hash,
        policy: trace.ctx.policy,
        cause: trace.cause,
        causes: [...trace.causes],
        outcome,
        ...(trace.cause.after === undefined ? {} : { after: trace.cause.after }),
        startedAt: trace.startedAt,
        endedAt,
        durationMs: Math.max(0, endedAt - trace.startedAt),
        errors,
      });
    }
    if (CAP_DEFER) {
      this.#stopFirstPayload?.();
      this.#stopFirstPayload = null;
    }
    return failure;
  }

  /** Computes the final settled state and reports whether listeners must be notified (§5.2). */
  #prepareFinish(requestId: number, generation: number, before: QueryResult<TData>): boolean {
    if (requestId !== this.#requestId || generation !== this.#generation) {
      return false;
    }
    const produced = this.#result.fetching
      ? freezeResult({ ...this.#result, fetching: false })
      : this.#result;
    if (this.#silentRequestId === requestId) {
      if (Object.is(produced.data, before.data)) {
        this.#result = before;
        return false;
      }
      this.#result = produced;
      return true;
    }
    if (produced === this.#result) {
      return false;
    }
    this.#result = produced;
    return true;
  }

  /** Seeds the store from the cache without a request (`setup: true` and `CacheAndNetwork`). */
  #seed(ctx: RequestContext<TData>, fetching: boolean): void {
    const state = requestStateOf(ctx);
    const reference = this.#reference;
    const parent = reference?.parent ?? ROOT_RECORD;
    const variables = reference?.variables ?? state.storeVariables;
    const read = readDocument<TData>(this.#client.cache, this.#artifact, variables, {
      parent,
      previous: this.#result.data,
      ...(state.layer === null ? {} : { layer: state.layer }),
    });
    const loadingCap = CAP_LOADING ? cacheCapabilitiesOf(this.#client.cache).loading : null;
    const exposed = resolveExposedData({
      read,
      partialAllowed: this.#artifact.partial === true,
      allowLoadingFrame: CAP_LOADING && this.#artifact.enableLoadingState !== undefined && fetching,
      retained: this.#retainedData,
      optimistic: this.#client.cache.storage.layers.length > 1,
      artifactName: this.#artifact.name,
      ...(CAP_LOADING && loadingCap !== null ? { isLoadingFrame: loadingCap.isLoadingFrame } : {}),
    });
    this.#retainedData = exposed.nextRetained;
    if (exposed.data !== null || read.hasData) {
      this.#commit(ctx.requestId, {
        data: exposed.data,
        partial: this.#partial(read.partial),
        stale: read.stale,
        source: read.partial ? 'partial' : 'cache',
        variables: state.storeVariables,
      });
    }
    this.#commit(ctx.requestId, {
      fetching,
      errors: null,
      variables: state.storeVariables,
    });
  }

  #installSubscription(dispose: () => void): void {
    if (this.#context === null) {
      dispose();
      return;
    }
    this.#subscription?.();
    this.#subscription = dispose;
  }

  /**
   * A commit from a stage of `requestId`; a superseded request's write is dropped (§5.6). The return
   * value says whether the store accepted the commit, which is what the leader's fan-out to joined
   * stores is gated on.
   */
  #commit(requestId: number, patch: Partial<QueryResult<TData>>): boolean {
    if (requestId !== this.#requestId) {
      return false;
    }
    this.#write(patch, this.#silentRequestId === requestId);
    return true;
  }

  #write(patch: Partial<QueryResult<TData>>, silent: boolean): void {
    const next = mergeResult(this.#result, patch);
    if (next === this.#result) {
      return;
    }
    this.#result = next;
    if (!silent && this.#listeners.size > 0) {
      this.#notify();
    }
  }

  #notify(): void {
    const result = this.#result;
    for (const listener of Array.from(this.#listeners)) {
      listener(result);
    }
  }

  /** The `partial` flag this store reports (`@partial` declares missing fields fine). */
  #partial(partial: boolean): boolean {
    return reportPartial(partial, this.#artifact.partial === true);
  }

  #isAutoRefetchEnabled(): boolean {
    return typeof this.#enabled === 'function' ? this.#enabled() : this.#enabled;
  }
}

/**
 * The v1 implementation under its public name. It is a value alias rather than a merged
 * `class DefaultQueryLifecycle`, so the frozen `DefaultQueryLifecycle` interface stays the only
 * *type* declaration of that name (REQ-2.9, D5).
 */
export const DefaultQueryLifecycle: new <TData = unknown>(
  options: QueryLifecycleOptions<TData>,
) => DefaultLifecycle<TData> = DefaultLifecycle;

export const sendMutation = DefaultLifecycle.mutate;

/** A `DefaultQueryLifecycle` or any lifecycle that can also replace its result (additive members). */
export interface StoreLifecycle<TData = unknown> extends QueryLifecycle<TData> {
  /** Replace the result and notify (backing `DocumentStore.set`). */
  setResult(value: QueryResult<TData>): void;
  /** Clears retained data immediately when `cache.clearData()` runs. */
  clearData?: () => void;
}

/** The factory behind `ClientConfig.lifecycle`; returns the hand-rolled v1 lifecycle (D5). */
export function createQueryLifecycle<TData>(
  options: QueryLifecycleOptions<TData>,
): QueryLifecycle<TData> {
  return new DefaultLifecycle<TData>(options);
}

/** `true` when a lifecycle exposes the additive members `DocumentStore` uses when it has them. */
export function isStoreLifecycle<TData>(
  lifecycle: QueryLifecycle<TData>,
): lifecycle is StoreLifecycle<TData> {
  return typeof (lifecycle as Partial<StoreLifecycle<TData>>).setResult === 'function';
}

/** The `QueryResult` members a patch may carry. */
const RESULT_KEYS = [
  'data',
  'errors',
  'fetching',
  'partial',
  'stale',
  'source',
  'variables',
  'extensions',
  'hasNext',
  'deferred',
] as const satisfies readonly (keyof QueryResult)[];

function sameDeferred(left: QueryResult['deferred'], right: QueryResult['deferred']): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (left[key] !== right[key]) {
      return false;
    }
  }
  return true;
}

/** Merges a patch into a result, returning the same object when nothing observable changed. */
function mergeResult<TData>(
  current: QueryResult<TData>,
  patch: Partial<QueryResult<TData>>,
): QueryResult<TData> {
  if (
    CAP_DEFER &&
    patch.deferred !== undefined &&
    !sameDeferred(current.deferred, patch.deferred)
  ) {
    return freezeResult({ ...current, ...patch });
  }
  for (const key of RESULT_KEYS) {
    if (key === 'deferred') {
      continue;
    }
    const next = patch[key];
    if (next !== undefined && !Object.is(current[key], next)) {
      return freezeResult({ ...current, ...patch });
    }
  }
  return current;
}

/** Freezes a result once; nested data is frozen by the cache's read. */
function freezeResult<TData>(value: QueryResult<TData>): QueryResult<TData> {
  return Object.isFrozen(value) ? value : Object.freeze(value);
}

/** Bridges an external signal into the request's controller (§11, the router adapter). */
function bridgeSignal(external: AbortSignal | undefined, controller: AbortController): () => void {
  if (external === undefined) {
    return () => {};
  }
  if (external.aborted) {
    controller.abort(external.reason);
    return () => {};
  }
  const onAbort = (): void => {
    controller.abort(external.reason);
  };
  external.addEventListener('abort', onAbort);
  return () => external.removeEventListener('abort', onAbort);
}

function rejectDisposedMutation<T>(
  entry: InFlightRequest<T>,
  variables: Variables,
  requests: RequestRegistry,
): never {
  const error = new ClientDisposedError(
    'The client was disposed while this mutation was in flight (FLM4006).',
    { hint: 'keep the client alive until the mutation settles' },
  );
  entry.failure = error;
  entry.resolve(emptyResult<T>(variables));
  requests.release(entry);
  throw error;
}

/** The transport request one lifecycle fetch builds. */
function resolveInputVariables<TData>(
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
  scalars: Client['config']['scalars'],
  scalarsCap: ReturnType<typeof cacheCapabilitiesOf>['scalars'],
): Variables {
  const keepStripped =
    CAP_DEFER &&
    artifact.deferred?.some((spec) => spec.client === true) === true &&
    artifact.stripVariables.length > 0;
  return marshalInputsWith(
    artifact,
    variables,
    scalars,
    scalarsCap,
    keepStripped ? { keepStripped: true } : undefined,
  );
}
