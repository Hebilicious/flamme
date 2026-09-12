/**
 * `DocumentStore` (§5.3).
 *
 * The store is a contract declaration here; the implementation lands with the client slice. It
 * wraps a `QueryLifecycle` (§5.8) and adds only the store-level surface.
 */
import type { Artifact, ArtifactKind, CachePolicy, Variables } from './artifact.js';
import type { Client } from './client.js';
import type { QueryLifecycle } from './lifecycle.js';
import type { ClientPlugin } from './pipeline.js';
import type { QueryResult } from './result.js';

export declare class DocumentStore<TData = unknown> {
  constructor(options: DocumentStoreOptions<TData>);

  /** Frozen snapshot. Replaced (never mutated) on every notification. */
  get state(): QueryResult<TData>;

  /** Subscribe to result changes. The first subscriber starts the store; the last unsubscribe tears it down. */
  subscribe(run: (value: QueryResult<TData>) => void): () => void;

  /** Run the pipeline. Resolves with the final result of this request (or the shared in-flight one). */
  send(options: SendOptions): Promise<QueryResult<TData>>;

  /** Write a new result and notify. Frozen before delivery. */
  set(value: QueryResult<TData>): void;

  /** Abort in-flight work, drop the cache subscription, dispose the request's layer. Idempotent. */
  cleanup(): void;

  readonly subscriberCount: number;
}

export interface DocumentStoreOptions<TData> {
  readonly client: Client;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly enabled?: boolean;
  readonly plugins: readonly ClientPlugin[];
  /** Resolved instance; defaults to `createQueryLifecycle(...)` (§5.8). */
  readonly lifecycle?: QueryLifecycle<TData>;
}

/**
 * §5.3 declares this interface as `SendOptions<TData>`, but none of its fields mentions `TData`
 * (`optimistic` is `Readonly<Record<string, unknown>>`); an unused type parameter is a compile
 * error under this repo's `noUnusedParameters`, so the parameter is not declared. `TData` stays on
 * the store's own `send`, where it is carried by `QueryResult<TData>`.
 */
export interface SendOptions {
  readonly variables?: Variables;
  readonly policy?: CachePolicy;
  readonly setup?: boolean;
  readonly silenceEcho?: boolean;
  readonly cacheParams?: {
    /** Do not register a cache subscription for this request (page requests). */
    readonly disableSubscriptions?: boolean;
    /** Merge directions to apply when writing the payload. */
    readonly applyUpdates?: readonly ('append' | 'prepend')[];
  };
  readonly optimistic?: Readonly<Record<string, unknown>>;
}
