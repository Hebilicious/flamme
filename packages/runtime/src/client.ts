/**
 * The client, its configuration and the transport seam (§5.1).
 *
 * `Client`, `createClient` and `ResolvedClientConfig` are **contract declarations**: the value half
 * lands with the client slice, which replaces the `declare` statements below with the
 * implementations. Until then they are type-only exports of this package.
 */
import type { Artifact, ArtifactKind, CachePolicy, FragmentReference, Variables } from './artifact.js';
import type { Cache, ConnectionSnapshot } from './cache.js';
import type { QueryLifecycle, QueryLifecycleOptions } from './lifecycle.js';
import type { ClientPlugin } from './pipeline.js';
import type { QueryResult } from './result.js';
import type { SerializedCache } from './serialize.js';
import type { DocumentStore } from './store.js';

export interface TransportRequest {
  /** `artifact.raw` — the operation plus its transitive fragments, already printed. */
  readonly query: string;
  readonly operationName: string;
  /** `artifact.hash`; the document id used for dedupe and persisted queries. */
  readonly hash: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly artifact: Artifact;
}

export interface TransportResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
}

export interface GraphQLResponseError {
  readonly message: string;
  readonly path?: readonly (string | number)[];
  readonly locations?: readonly { readonly line: number; readonly column: number }[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** The transport seam. Always receives a signal; must reject with an AbortError when aborted. */
export type TransportFn = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>;

export type SubscribeFn = (
  request: TransportRequest,
  handlers: {
    readonly next: (value: TransportResponse) => void;
    readonly error: (error: unknown) => void;
    readonly complete: () => void;
  },
) => () => void;

export interface ClientConfig {
  readonly fetch: TransportFn;
  readonly subscribe?: SubscribeFn;
  readonly cache?: Cache;
  readonly plugins?: readonly ClientPlugin[];
  readonly cachePolicy?: CachePolicy;
  readonly partial?: boolean;
  /** Cache-key configuration: type name → key fields. The compiler merges schema `@key` with `config.types`. */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys?: readonly string[];
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>;
  /** `false` disables all fetching (tests, SSR of a fully hydrated page). */
  readonly enabled?: boolean;
  /**
   * Replaces `createQueryLifecycle` (§5.8) for every store this client creates. Type-only hook for
   * a future `@houdini-vue/xstate`; `DocumentStore` wraps the result (REQ-2.9, D5).
   */
  readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
}

/**
 * `ClientConfig` after the defaults are applied. The required members here are exactly the ones the
 * client resolves once, so a plugin or a store reads them without a fallback of its own (§5.1).
 */
export interface ResolvedClientConfig extends ClientConfig {
  readonly cache: Cache;
  readonly plugins: readonly ClientPlugin[];
  readonly cachePolicy: CachePolicy;
  readonly partial: boolean;
  readonly keys: Readonly<Record<string, readonly string[]>>;
  readonly defaultKeys: readonly string[];
  readonly scalars: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>;
  readonly enabled: boolean;
  readonly lifecycle: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>;
}

export declare class Client {
  constructor(config: ClientConfig);

  readonly cache: Cache;
  readonly config: ResolvedClientConfig;
  /** Monotonic counter bumped whenever a notification flush completes. */
  readonly epoch: number;

  /** Constructs a store without sending anything (Houdini's `observe`). */
  observe<TData>(options: ObserveOptions<TData>): DocumentStore<TData>;

  /** One-shot: observe, send, dispose. */
  query<TData>(artifact: Artifact<'query', TData>, options?: QueryOptions): Promise<QueryResult<TData>>;
  mutate<TData>(artifact: Artifact<'mutation', TData>, options: MutationOptions): Promise<QueryResult<TData>>;
  subscribe<TData>(artifact: Artifact<'subscription', TData>, options?: QueryOptions): () => void;

  /** Masked read plus a subscription at fragment granularity. */
  readFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | null | undefined,
  ): QueryResult<TData>;
  subscribeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference,
    listener: (result: QueryResult<TData>) => void,
  ): () => void;

  readQuery<TData>(artifact: Artifact<'query', TData>, variables: Variables): QueryResult<TData>;
  readConnection<TData>(artifact: Artifact<'query', TData>, variables: Variables): ConnectionSnapshot;

  fetchNextPage(artifact: Artifact, variables: Variables): Promise<void>;
  fetchPreviousPage(artifact: Artifact, variables: Variables): Promise<void>;

  serialize(): SerializedCache;
  hydrate(snapshot: SerializedCache): void;

  /** Deliver coalesced notifications now instead of on the next microtask. */
  flushNow(): void;
  /** Register a disposable that outlives no component (detached composable use). */
  retain(disposable: { dispose(): void }): void;

  dispose(): void;
}

/** The constructor function equivalent; this is what the Vue plugin calls. */
export declare function createClient(config: ClientConfig): Client;

export interface ObserveOptions<TData> {
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly policy?: CachePolicy;
}

export interface QueryOptions {
  readonly variables?: Variables;
  readonly policy?: CachePolicy;
  /** Skip the forward pass: install state and subscriptions without a request. */
  readonly setup?: boolean;
  /** Bridged into the request's `AbortController` (used by the router adapter). */
  readonly signal?: AbortSignal;
  readonly fetch?: TransportFn;
}

export interface MutationOptions {
  readonly variables: Variables;
  /** Applied as an optimistic layer before the request and rolled back on error. */
  readonly optimistic?: Readonly<Record<string, unknown>>;
  /** Streamed into the layer when the response arrives with `hasNext`. */
  readonly stream?: boolean;
}
