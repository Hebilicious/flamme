/**
 * `QueryLifecycle`: the seam for a future `@houdini-vue/xstate` (§5.8, D5).
 *
 * `DocumentStore` **wraps** a lifecycle rather than implementing it: it is constructed with the
 * `createQueryLifecycle` result (or `ClientConfig.lifecycle`) and forwards `result`, `snapshot`,
 * `subscribe`, `fetch`, `invalidate` and `dispose`, adding only the store-level surface.
 *
 * `createQueryLifecycle` is a contract declaration here; the hand-rolled implementation lands with
 * the client slice (D5), after which it becomes a value export.
 */
import type { Artifact, ArtifactKind, Variables } from './artifact.js';
import type { Client, QueryOptions } from './client.js';
import type { ClientPlugin } from './pipeline.js';
import type { QueryResult } from './result.js';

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
 * The factory the `Client` accepts. A replacement implementation (e.g. `@houdini-vue/xstate`) is
 * installed with `ClientConfig.lifecycle`; nothing else changes.
 */
export interface QueryLifecycleOptions<TData> {
  readonly client: Client;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables?: Variables;
  readonly initialValue?: TData | null;
  readonly fetching?: boolean;
  readonly plugins: readonly ClientPlugin[];
}

/** The factory behind `ClientConfig.lifecycle`; the implementation lands with the client slice. */
export declare function createQueryLifecycle<TData>(
  options: QueryLifecycleOptions<TData>,
): QueryLifecycle<TData>;

/** The lifecycle every store is built on in v1. */
export interface DefaultQueryLifecycle<TData> extends QueryLifecycle<TData> {}
