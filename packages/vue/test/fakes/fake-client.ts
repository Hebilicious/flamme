/**
 * The fake client the Vue layer is unit-tested against.
 *
 * `FakeClient` implements the frozen `Client` contract (`packages/runtime/src/client.ts`) and nothing
 * more: the *store* is the real normalized `Cache` (a value export of `@flamme-graphql/runtime`), so
 * masking, fragment granularity, structural sharing, loading frames, optimistic layers and
 * serialize/hydrate all behave exactly as the runtime specifies. What is faked is the network (a
 * queue of requests the test resolves by hand), the store lifecycle (`DocumentStore`, whose value
 * half lands with the client slice) and the client's own read helpers.
 *
 * Nothing is delivered implicitly: a `cache.write` marks keys dirty and a test delivers the
 * notification with `client.flushNow()`, so a re-render can be asserted at an exact moment.
 */
import {
  Cache,
  Pending,
  SubscriptionTransportError,
  type Artifact,
  type ArtifactKind,
  type CacheConfig,
  type CacheMessage,
  type CachePolicy,
  type Client,
  type ClientPlugin,
  type ConnectionSnapshot,
  type FragmentDeferredSnapshot,
  type FragmentKey,
  type FragmentReference,
  type FragmentStatus,
  type GraphQLResponseError,
  type MutationOptions,
  type ObserveOptions,
  type PageInfo,
  type QueryOptions,
  type QueryResult,
  type SendOptions,
  type SerializedCache,
  type SubscriptionHandlers,
  type SubscriptionSelection,
  type SubscribeFn,
  type TransportFn,
  type TransportRequest,
  type TransportResponse,
  type Variables,
} from '@flamme-graphql/runtime';

/** One recorded network request, with the signal the fake never aborts on its own. */
export interface RecordedRequest {
  readonly request: TransportRequest;
  readonly signal: AbortSignal;
}

/** The message the fake's transport rejects with when a request is aborted. */
export class AbortError extends Error {
  constructor() {
    super('The request was aborted');
    this.name = 'AbortError';
  }
}

interface PendingRequest {
  readonly recorded: RecordedRequest;
  readonly settle: (response: TransportResponse) => void;
  readonly fail: (error: unknown) => void;
  readonly done: () => boolean;
}

/**
 * The runtime's frame marker (`loading.ts` keeps it private): `Symbol.for` is what makes two copies
 * of the package agree, and §8.7 documents the symbol as the mechanism. The fake needs it to mark a
 * *merged* container as a frame; the runtime does not export `markLoadingFrame`.
 */
const LOADING_FRAME: unique symbol = Symbol.for('flamme.loadingFrame');

/** Marks a merged container as a loading frame, non-enumerably, exactly as the cache does. */
export function markLoadingFrame<T extends object>(frame: T): T {
  Object.defineProperty(frame, LOADING_FRAME, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return frame;
}

function fragmentSubscriptionKey(reference: FragmentReference, hash: string): FragmentKey {
  const base = `${reference.parent}::${hash}`;
  return Object.keys(reference.variables).length === 0
    ? base
    : `${base}::${stableStringify(reference.variables)}`;
}

/** `true` when a container holds a placeholder *directly*, which is what a frame means (§8.7). */
function hasDirectPlaceholder(value: unknown): boolean {
  return isPlainObject(value) && Object.values(value).some((entry) => entry instanceof Pending);
}

/** The read the fake's helpers perform, with the `@loading` merge the runtime's client must implement. */
interface ReadOutcome<TData> {
  readonly data: TData | null;
  readonly partial: boolean;
  readonly stale: boolean;
}

/**
 * Builds the documented `@loading` view: stored values where the cache has them, the frame's
 * placeholders where it does not (§7.1, §8.7 property 1). The merge copies nothing: a key the normal
 * read already produced keeps its identity, so structural sharing survives it.
 */
function mergeLoading(normal: unknown, frame: unknown): unknown {
  if (normal === undefined || normal === null) {
    return frame;
  }
  if (frame === undefined || frame === null) {
    return normal;
  }
  if (Array.isArray(normal) && Array.isArray(frame)) {
    let changed = false;
    const out: unknown[] = normal.slice();
    for (let index = 0; index < frame.length; index += 1) {
      if (index >= out.length) {
        out.push(frame[index]);
        changed = true;
        continue;
      }
      const merged = mergeLoading(out[index], frame[index]);
      if (merged !== out[index]) {
        out[index] = merged;
        changed = true;
      }
    }
    return changed ? out : normal;
  }
  if (isPlainObject(normal) && isPlainObject(frame)) {
    let changed = false;
    const out: Record<string, unknown> = { ...normal };
    for (const [key, value] of Object.entries(frame)) {
      if (!(key in out)) {
        out[key] = value;
        changed = true;
        continue;
      }
      const merged = mergeLoading(out[key], value);
      if (merged !== out[key]) {
        out[key] = merged;
        changed = true;
      }
    }
    if (!changed) {
      return normal;
    }
    return hasDirectPlaceholder(out) ? markLoadingFrame(out) : out;
  }
  return normal;
}

/** `true` for an object created by an object literal (never an array, never a `Pending`). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The store half of `DocumentStore` (§5.3): subscribe runs immediately, the last unsubscribe cleans
 * up. It is deliberately *not* declared as implementing `DocumentStore`: that class has ECMAScript
 * private fields, so a double can only be attached to it by the conversion in {@link asClient}.
 */
class FakeDocumentStore<TData> {
  readonly #client: FakeClient;
  readonly #artifact: Artifact<ArtifactKind, TData>;
  readonly #variables: Variables;
  readonly #plugins: readonly ClientPlugin[];
  readonly #listeners = new Set<(value: QueryResult<TData>) => void>();
  #state: QueryResult<TData>;
  #unsubscribeCache: (() => void) | null = null;
  #requestId = 0;
  #controller: AbortController | null = null;
  #inFlight: Promise<QueryResult<TData>> | null = null;
  #cleaned = true;

  constructor(client: FakeClient, options: ObserveOptions<TData>) {
    this.#client = client;
    this.#artifact = options.artifact;
    this.#variables = options.variables ?? {};
    this.#plugins = client.config.plugins;
    this.#state = {
      data: options.initialValue ?? null,
      errors: null,
      fetching: options.fetching ?? options.artifact.kind === 'query',
      partial: false,
      stale: false,
      source: null,
      variables: options.variables ?? null,
      extensions: null,
      hasNext: false,
      deferred: {},
    };
    this.#cleaned = false;
  }

  get state(): QueryResult<TData> {
    return this.#state;
  }

  get subscriberCount(): number {
    return this.#listeners.size;
  }

  /** The plugins are carried but never run: the fake's `send` is the pipeline. */
  get plugins(): readonly ClientPlugin[] {
    return this.#plugins;
  }

  subscribe(run: (value: QueryResult<TData>) => void): () => void {
    this.#listeners.add(run);
    run(this.#state);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.#listeners.delete(run);
      if (this.#listeners.size === 0) {
        this.cleanup();
      }
    };
  }

  set(value: QueryResult<TData>): void {
    this.#state = Object.freeze(value);
    for (const listener of Array.from(this.#listeners)) {
      listener(this.#state);
    }
  }

  send(options: SendOptions): Promise<QueryResult<TData>> {
    if (this.#inFlight !== null) {
      return this.#inFlight;
    }
    this.#cleaned = false;
    this.#requestId += 1;
    const requestId = this.#requestId;
    const variables = options.variables ?? this.#variables;
    const policy: CachePolicy =
      options.policy ?? this.#artifact.policy ?? this.#client.cachePolicy();
    const cached = this.#client.readArtifact(this.#artifact, variables);
    const needsNetwork =
      policy !== 'CacheOnly' && (policy !== 'CacheOrNetwork' || cached.partial || cached.stale);

    this.#setState({
      data: cached.data,
      errors: null,
      fetching: needsNetwork,
      partial: cached.partial,
      stale: cached.stale,
      source: cached.data === null ? null : 'cache',
      variables,
      extensions: null,
      hasNext: false,
      deferred: {},
    });
    this.#subscribeCache(variables);

    if (!needsNetwork) {
      return Promise.resolve(this.#state);
    }
    if (options.setup === true) {
      return Promise.resolve(this.#state);
    }

    const controller = new AbortController();
    this.#controller = controller;
    const response = this.#client.dispatch(
      { artifact: this.#artifact, variables },
      controller.signal,
    );
    const promise = response.then((result) => {
      if (requestId !== this.#requestId) {
        return this.#state;
      }
      this.#controller = null;
      this.#inFlight = null;
      const read =
        result.data === null
          ? { data: null, partial: true, stale: false }
          : this.#client.readArtifact(this.#artifact, variables);
      this.#setState({
        data: read.data,
        errors: result.errors ?? null,
        fetching: false,
        partial: read.partial,
        stale: read.stale,
        source: 'network',
        variables,
        extensions: null,
        hasNext: false,
        deferred: {},
      });
      return this.#state;
    });
    this.#inFlight = promise;
    return promise;
  }

  cleanup(): void {
    if (this.#cleaned) {
      return;
    }
    this.#cleaned = true;
    this.#requestId += 1;
    this.#controller?.abort();
    this.#controller = null;
    this.#inFlight = null;
    this.#unsubscribeCache?.();
    this.#unsubscribeCache = null;
  }

  /** Writes a network payload into the cache and re-reads, exactly as the pipeline would. */
  writePayload(
    data: unknown,
    variables: Variables,
    applyUpdates?: readonly ('append' | 'prepend')[],
  ): void {
    this.#client.writeArtifact(this.#artifact, data, variables, applyUpdates);
  }

  #subscribeCache(variables: Variables): void {
    if (this.#unsubscribeCache !== null) {
      return;
    }
    const spec = {
      key: `_ROOT_::${this.#artifact.hash}`,
      rootType: this.#artifact.rootType,
      selection: this.#artifact.selection,
      parentID: '_ROOT_',
      variables: () => variables,
      onMessage: (_message: CacheMessage): void => {
        const next = this.#client.readArtifact(this.#artifact, variables);
        this.#setState({
          ...this.#state,
          data: next.data,
          partial: next.partial,
          stale: next.stale,
          source: 'cache',
        });
      },
    };
    this.#unsubscribeCache = this.#client.cache.subscribe(spec);
  }

  #setState(next: QueryResult<TData>): void {
    this.set(next);
  }
}

/**
 * The fake as the frozen `Client`. `Client` is a class with ECMAScript private fields (the runtime
 * slice implemented it while this slice was in flight), so a double cannot satisfy it structurally;
 * this conversion is the single boundary where the double meets the contract.
 */
export function asClient(fake: FakeClient): Client {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Client` is a class with private fields, so a double can only be attached by a conversion; see the doc comment above
  return fake as unknown as Client;
}

/** The slice of `ClientConfig` the fake reads; the rest of the contract is irrelevant to it. */
export interface FakeClientConfig {
  /** The transport a store dispatches through. */
  readonly fetch: TransportFn;
  /** The subscription transport, when the test provides one. */
  readonly subscribe?: SubscribeFn;
  /** The fallback cache policy a store resolves when neither `send` nor the artifact names one. */
  readonly cachePolicy: CachePolicy;
  /** Carried for parity with `ClientConfig`; the fake's store never runs them. */
  readonly plugins: readonly ClientPlugin[];
}

/**
 * The in-memory, deterministic client double. Every network request is queued until the test resolves
 * it (`resolveNext`, `rejectNext`) and every cache notification is delivered by `flushNow()`.
 */
export class FakeClient {
  readonly cache: Cache;
  readonly config: FakeClientConfig;
  /** Every request the fake's transport was asked to make, in order. */
  readonly sentRequests: RecordedRequest[] = [];
  /** Every `observe` call, so a test can prove two components share one store. */
  readonly observeCalls: { artifact: Artifact; variables: Variables }[] = [];
  /** Every `readFragment` call, so a test can see the eager setup read. */
  readonly fragmentReads: { artifact: Artifact; reference: FragmentReference }[] = [];
  /** Snapshot slots for structural sharing, keyed like a subscription key (§6.5 rule 1). */
  readonly #snapshots = new Map<string, unknown>();
  readonly #pending: PendingRequest[] = [];
  readonly #retained = new Set<{ dispose(): void }>();
  readonly #stores = new Set<FakeDocumentStore<unknown>>();
  #epoch = 0;
  #disposed = false;
  #subscribe: SubscribeFn | undefined;

  constructor(options: { cache?: Cache; subscribe?: SubscribeFn; fetch?: TransportFn } = {}) {
    const cacheConfig: CacheConfig = { defaultKeys: ['id'] };
    this.cache = options.cache ?? new Cache(cacheConfig);
    this.#subscribe = options.subscribe;
    const fetch: TransportFn =
      options.fetch ?? ((request, signal) => this.#record(request, signal));
    this.config = {
      fetch,
      plugins: [],
      cachePolicy: 'CacheOrNetwork',
      ...(options.subscribe === undefined ? {} : { subscribe: options.subscribe }),
    };
  }

  /** The policy a store falls back to when neither `send` nor the artifact names one. */
  cachePolicy(): CachePolicy {
    return this.config.cachePolicy;
  }

  get epoch(): number {
    return this.#epoch;
  }

  observe<TData>(options: ObserveOptions<TData>): FakeDocumentStore<TData> {
    const store = new FakeDocumentStore<TData>(this, options);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- storing a generic store in one set needs the type erased
    this.#stores.add(store as FakeDocumentStore<unknown>);
    this.observeCalls.push({
      artifact: options.artifact,
      variables: options.variables ?? {},
    });
    return store;
  }

  async query<TData>(
    artifact: Artifact<'query', TData>,
    options: QueryOptions = {},
  ): Promise<QueryResult<TData>> {
    const store = this.observe<TData>({
      artifact,
      ...(options.variables === undefined ? {} : { variables: options.variables }),
    });
    const unsubscribe = store.subscribe(() => undefined);
    const result = await store.send({
      ...(options.policy === undefined ? {} : { policy: options.policy }),
      ...(options.variables === undefined ? {} : { variables: options.variables }),
    });
    unsubscribe();
    store.cleanup();
    return result;
  }

  /** The mutation pipeline: an optimistic layer, the response, then resolve or roll back (§5.2). */
  async mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    options: MutationOptions,
  ): Promise<QueryResult<TData>> {
    const layer = this.cache.createLayer(true);
    if (options.optimistic !== undefined) {
      this.cache.write({ selection: artifact.selection, data: options.optimistic, layer });
      this.flushNow();
    }
    const controller = new AbortController();
    try {
      const response = await this.dispatch(
        { artifact, variables: options.variables },
        controller.signal,
        { write: false },
      );
      const failed = (response.errors?.length ?? 0) > 0 && response.data === null;
      if (failed) {
        this.cache.clearLayer(layer, { resolve: false });
        this.flushNow();
        return {
          data: null,
          errors: response.errors ?? null,
          fetching: false,
          partial: true,
          stale: false,
          source: 'network',
          variables: options.variables,
          extensions: null,
          hasNext: false,
          deferred: {},
        };
      }
      this.cache.clearLayer(layer, { resolve: true });
      if (response.data !== undefined && response.data !== null) {
        this.writeArtifact(artifact, response.data, options.variables);
      }
      const read = this.readArtifact(artifact, options.variables);
      return {
        data: read.data,
        errors: response.errors ?? null,
        fetching: false,
        partial: read.partial,
        stale: read.stale,
        source: 'network',
        variables: options.variables,
        extensions: null,
        hasNext: false,
        deferred: {},
      };
    } catch (error) {
      this.cache.clearLayer(layer, { resolve: false });
      this.flushNow();
      throw error;
    }
  }

  subscribe<TData>(
    artifact: Artifact<'subscription', TData>,
    options: QueryOptions = {},
    handlers?: SubscriptionHandlers<TData>,
  ): () => void {
    const subscribe = this.#subscribe;
    if (subscribe === undefined) {
      throw new Error('the fake client was constructed without a subscribe transport');
    }
    const variables = options.variables ?? {};
    const request: TransportRequest = {
      query: artifact.raw,
      operationName: artifact.name,
      hash: artifact.hash,
      variables,
      artifact,
    };
    let closed = false;
    let opened = false;
    let closeTransport: (() => void) | null = null;
    let generation = 0;

    const reportOpened = (): void => {
      if (opened || closed) {
        return;
      }
      opened = true;
      handlers?.open?.();
    };

    const reportClosed = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      stopRestart();
      const close = closeTransport;
      closeTransport = null;
      close?.();
      handlers?.close?.();
    };

    const open = (): void => {
      const currentGen = ++generation;
      const epoch = this.cache.dataEpoch;
      closeTransport = null;
      const close = subscribe(request, {
        next: (value: TransportResponse): void => {
          if (closed || currentGen !== generation || epoch !== this.cache.dataEpoch) {
            return;
          }
          reportOpened();
          if (value.data !== undefined && value.data !== null) {
            this.writeArtifact(artifact, value.data, variables);
          }
          const read = this.cache.read<TData>({
            selection: artifact.selection,
            parent: '_ROOT_',
            variables,
            mask: true,
          });
          const frame: QueryResult<TData> = {
            data: read.data,
            errors: value.errors ?? null,
            fetching: false,
            partial: read.partial,
            stale: read.stale,
            source: 'network',
            variables,
            extensions: value.extensions ?? null,
            hasNext: false,
            deferred: {},
          };
          handlers?.next(frame);
          handlers?.payload?.(frame);
        },
        error: (error: unknown): void => {
          if (closed || currentGen !== generation || epoch !== this.cache.dataEpoch) {
            return;
          }
          const failure =
            error instanceof SubscriptionTransportError
              ? error
              : new SubscriptionTransportError(
                  `The subscription "${artifact.name}" errored before it completed.`,
                  { cause: error },
                );
          handlers?.next({
            data: null,
            errors: [failure],
            fetching: false,
            partial: false,
            stale: false,
            source: null,
            variables,
            extensions: null,
            hasNext: false,
            deferred: {},
          });
          reportClosed();
        },
        complete: (): void => {
          if (closed || currentGen !== generation || epoch !== this.cache.dataEpoch) {
            return;
          }
          reportClosed();
        },
      });
      if (closed || currentGen !== generation || epoch !== this.cache.dataEpoch) {
        close();
        return;
      }
      closeTransport = close;
    };

    const stopRestart = this.cache.onDataCleared(() => {
      if (closed) {
        return;
      }
      const prev = closeTransport;
      closeTransport = null;
      prev?.();
      open();
    });

    open();
    if (!closed) {
      reportOpened();
    }
    return reportClosed;
  }

  readFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | null | undefined,
  ): QueryResult<TData> {
    if (reference === null || reference === undefined) {
      return emptyResult();
    }
    this.fragmentReads.push({ artifact, reference });
    return this.#readResult(artifact, reference.parent, reference.variables);
  }

  subscribeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference,
    listener: (result: QueryResult<TData>) => void,
  ): () => void {
    const spec = {
      key: fragmentSubscriptionKey(reference, artifact.hash),
      rootType: artifact.rootType,
      selection: artifact.selection,
      parentID: reference.parent,
      variables: () => reference.variables,
      onMessage: (): void => {
        listener(this.readFragment(artifact, reference));
      },
    };
    return this.cache.subscribe(spec);
  }

  fragmentStatus(): FragmentStatus {
    return { pending: false, errors: null };
  }

  subscribeFragmentStatus(): () => void {
    return () => undefined;
  }

  fragmentDeferredState(): FragmentDeferredSnapshot {
    return { deferred: {}, hasNext: false, errors: null };
  }

  subscribeFragmentDeferred(): () => void {
    return () => undefined;
  }

  fetchFragmentDeferred(): Promise<void> {
    return Promise.resolve();
  }

  canRetryFragmentDeferred(): boolean {
    return false;
  }

  retryFragmentDeferred(): Promise<void> {
    return Promise.resolve();
  }

  canRetryQueryDeferred(): boolean {
    return false;
  }

  retryQueryDeferred(): Promise<void> {
    return Promise.resolve();
  }

  createSsrStream(): never {
    throw new Error('FakeClient.createSsrStream is not implemented');
  }

  applyStreamPatch(): void {}

  readQuery<TData>(artifact: Artifact<'query', TData>, variables: Variables): QueryResult<TData> {
    return this.#readResult(artifact, '_ROOT_', variables);
  }

  readConnection<TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ): ConnectionSnapshot {
    const data = this.readQuery(artifact, variables).data;
    const path = artifact.refetch?.path ?? [];
    const pageInfo = this.#pageInfo(data, path);
    const connection = readPath(data, path);
    const edges =
      isPlainObject(connection) && Array.isArray(connection['edges']) ? connection['edges'] : [];
    return {
      path,
      ids: [],
      edges: edges.flatMap((edge, index) => {
        const cursor =
          isPlainObject(edge) && typeof edge['cursor'] === 'string' ? edge['cursor'] : null;
        return [{ cursor, id: String(index) }];
      }),
      pageInfo,
      complete: !this.readQuery(artifact, variables).partial,
    };
  }

  async fetchNextPage<TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ): Promise<void> {
    await this.#fetchPage(artifact, variables, 'next');
  }

  async fetchPreviousPage<TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ): Promise<void> {
    await this.#fetchPage(artifact, variables, 'previous');
  }

  serialize(): SerializedCache {
    return this.cache.serialize();
  }

  hydrate(snapshot: SerializedCache): void {
    this.cache.hydrate(snapshot);
  }

  flushNow(): void {
    this.cache.flush();
    this.#epoch += 1;
  }

  retain(disposable: { dispose(): void }): void {
    this.#retained.add(disposable);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const store of this.#stores) {
      store.cleanup();
    }
    this.#stores.clear();
    for (const disposable of Array.from(this.#retained)) {
      disposable.dispose();
    }
    this.#retained.clear();
    for (const pending of this.#pending.splice(0)) {
      pending.fail(new AbortError());
    }
    this.cache.dispose();
  }

  /** Resolves the oldest pending request; asserts there is one. */
  resolveNext(response: TransportResponse): void {
    const pending = this.#pending.shift();
    if (pending === undefined) {
      throw new Error('resolveNext() called with no pending request');
    }
    pending.settle(response);
  }

  /** Rejects the oldest pending request; asserts there is one. */
  rejectNext(error: unknown): void {
    const pending = this.#pending.shift();
    if (pending === undefined) {
      throw new Error('rejectNext() called with no pending request');
    }
    pending.fail(error);
  }

  /** The number of requests the test has not settled yet. */
  get pendingCount(): number {
    return this.#pending.length;
  }

  /** The `pageInfo` at the artifact's `refetch` path, for assertions in tests. */
  pageInfoOf<TData>(artifact: Artifact<'query', TData>, variables: Variables): PageInfo {
    return this.#pageInfo(this.readQuery(artifact, variables).data, artifact.refetch?.path ?? []);
  }

  /** Writes a payload through the artifact's own selection, then delivers the notification. */
  writeArtifact(
    artifact: Artifact,
    data: unknown,
    variables: Variables,
    applyUpdates?: readonly ('append' | 'prepend')[],
  ): void {
    this.cache.write({
      selection: artifact.selection,
      data,
      variables,
      ...(applyUpdates === undefined ? {} : { applyUpdates }),
    });
    this.flushNow();
  }

  /**
   * The masked, loading-aware read of one artifact rooted at a record, typed by the caller: the
   * merged view `readQuery`/`readFragment` produce, without the artifact's own phantom type.
   */
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the type parameter names the shape the caller expects and appears once by design
  readTyped<TData>(artifact: Artifact, parent: string, variables: Variables): TData | null {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the read is untyped by design and the caller names the shape it expects
    return this.#read(artifact, parent, variables).data as TData | null;
  }

  /** A masked read of one record, typed by the caller: the double's untyped read boundary. */
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the type parameter names the shape the caller expects and appears once by design
  readMasked<TData>(
    selection: SubscriptionSelection,
    parent: string,
    variables: Variables = {},
  ): TData | null {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the cache read is untyped by design and the caller names the shape it expects
    return this.cache.read({ selection, parent, variables, mask: true }).data as TData | null;
  }

  /** The masked, loading-aware read of one artifact rooted at a record. */
  readArtifact<TData>(
    artifact: Artifact<ArtifactKind, TData>,
    variables: Variables,
  ): ReadOutcome<TData> {
    return this.#read(artifact, '_ROOT_', variables);
  }

  #readResult<TData>(
    artifact: Artifact<ArtifactKind, TData>,
    parent: string,
    variables: Variables,
  ): QueryResult<TData> {
    const outcome = this.#read(artifact, parent, variables);
    return {
      data: outcome.data,
      errors: null,
      fetching: false,
      partial: outcome.partial,
      stale: outcome.stale,
      source: 'cache',
      variables,
      extensions: null,
      hasNext: false,
      deferred: {},
    };
  }

  #read<TData>(
    artifact: Artifact<ArtifactKind, TData>,
    parent: string,
    variables: Variables,
  ): ReadOutcome<TData> {
    const key = `${parent}::${artifact.hash}::${stableStringify(variables)}`;
    const previous = this.#snapshots.get(key);
    const normal = this.cache.read<TData>({
      selection: artifact.selection,
      parent,
      variables,
      mask: true,
      ...(previous === undefined ? {} : { previous }),
    });
    if (artifact.enableLoadingState === undefined || !normal.partial) {
      this.#snapshots.set(key, normal.data);
      return { data: normal.data, partial: normal.partial, stale: normal.stale };
    }
    const frame = this.cache.read({
      selection: artifact.selection,
      parent,
      variables,
      mask: true,
      loading: true,
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the merge returns the selection's shape, which the artifact's TData names
    const merged = mergeLoading(normal.data, frame.data) as TData | null;
    this.#snapshots.set(key, normal.data);
    return { data: merged, partial: normal.partial, stale: normal.stale };
  }

  #pageInfo(data: unknown, path: readonly string[]): PageInfo {
    const connection = readPath(data, path);
    const raw =
      isPlainObject(connection) && isPlainObject(connection['pageInfo'])
        ? connection['pageInfo']
        : {};
    return {
      startCursor: typeof raw['startCursor'] === 'string' ? raw['startCursor'] : null,
      endCursor: typeof raw['endCursor'] === 'string' ? raw['endCursor'] : null,
      hasNextPage: raw['hasNextPage'] === true,
      hasPreviousPage: raw['hasPreviousPage'] === true,
    };
  }

  async #fetchPage<TData>(
    artifact: Artifact<'query', TData>,
    variables: Variables,
    direction: 'next' | 'previous',
  ): Promise<void> {
    const pageInfo = this.pageInfoOf(artifact, variables);
    const cursor = direction === 'next' ? pageInfo.endCursor : pageInfo.startCursor;
    const response = await this.dispatch(
      {
        artifact,
        variables: { ...variables, [direction === 'next' ? 'after' : 'before']: cursor },
      },
      new AbortController().signal,
      { write: false },
    );
    if (response.data !== undefined && response.data !== null) {
      this.writeArtifact(artifact, response.data, variables, ['append']);
    }
  }

  #record(request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> {
    const recorded: RecordedRequest = { request, signal };
    this.sentRequests.push(recorded);
    let settled = false;
    return new Promise<TransportResponse>((resolve, reject) => {
      const pending: PendingRequest = {
        recorded,
        settle: (response) => {
          settled = true;
          resolve(response);
        },
        fail: (error) => {
          settled = true;
          reject(error);
        },
        done: () => settled,
      };
      this.#pending.push(pending);
      signal.addEventListener('abort', () => {
        if (!settled) {
          const index = this.#pending.indexOf(pending);
          if (index >= 0) {
            this.#pending.splice(index, 1);
          }
          pending.fail(new AbortError());
        }
      });
    });
  }

  /** Runs one request through the transport, writing the payload unless the caller owns that write. */
  async dispatch<TData>(
    input: { artifact: Artifact<ArtifactKind, TData>; variables: Variables },
    signal: AbortSignal,
    options: { readonly write?: boolean } = {},
  ): Promise<{ data: TData | null; errors: readonly GraphQLResponseError[] | null }> {
    const request: TransportRequest = {
      query: input.artifact.raw,
      operationName: input.artifact.name,
      hash: input.artifact.hash,
      variables: input.variables,
      artifact: input.artifact,
    };
    const response = await this.config.fetch(request, signal);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the transport's payload is the artifact's TData by contract
    const data = (response.data ?? null) as TData | null;
    if (data !== null && input.artifact.kind !== 'mutation' && options.write !== false) {
      this.writeArtifact(input.artifact, data, input.variables);
    }
    return { data, errors: response.errors ?? null };
  }
}

/** The empty result a `null` fragment reference reads as (§8.4). */
function emptyResult<TData>(): QueryResult<TData> {
  return {
    data: null,
    errors: null,
    fetching: false,
    partial: true,
    stale: false,
    source: null,
    variables: null,
    extensions: null,
    hasNext: false,
    deferred: {},
  };
}

/** Walks a plain object path, returning `undefined` when any hop is missing. */
function readPath(data: unknown, path: readonly string[]): unknown {
  let current: unknown = data;
  for (const field of path) {
    if (!isPlainObject(current)) {
      return undefined;
    }
    current = current[field];
  }
  return current;
}

/** The dedupe/snapshot key of a variables record: keys sorted so `{a,b}` and `{b,a}` agree (§5.6). */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  if (!isPlainObject(value)) {
    return JSON.stringify(value) ?? 'undefined';
  }
  const keys = Object.keys(value).toSorted();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
