/**
 * The plugin pipeline (§5.2, D5).
 *
 * Five stages in a forward pass (`start`, `beforeNetwork`, `network`) and a backward pass (`end`,
 * `afterNetwork`); `setup: true` skips the forward pass entirely. `cleanup` is a hook, never a
 * stage. The runner itself lands with the client slice.
 */
import type { Artifact, ArtifactKind, CachePolicy, Variables } from './artifact.js';
import type { Cache, CacheLayer } from './cache.js';
import type { Client, TransportResponse } from './client.js';
import type { QueryResult } from './result.js';

export type PipelineStage = 'start' | 'beforeNetwork' | 'network' | 'afterNetwork' | 'end';

export interface RequestContext<TData = unknown> {
  readonly client: Client;
  readonly cache: Cache;
  readonly artifact: Artifact<ArtifactKind, TData>;
  readonly variables: Variables;
  readonly policy: CachePolicy;
  readonly signal: AbortSignal;
  /** Monotonic per store; a plugin that sees a different id has been superseded. */
  readonly requestId: number;
  /** The request was created with `setup: true`. */
  readonly setup: boolean;
  /** Suppress a write when the new data is identical to the previous data. */
  readonly silenceEcho: boolean;
  /** The optimistic layer currently open for this request, if any. */
  readonly layer: CacheLayer | null;
  readonly result: QueryResult<TData>;
  /** Merge a partial result into the store and notify subscribers. */
  commit(patch: Partial<QueryResult<TData>>): void;
  /** Perform the transport call (only meaningful inside `network`). */
  fetchNetwork(): Promise<TransportResponse>;
}

export interface ClientPlugin {
  readonly name: string;
  start?(ctx: RequestContext): void | Promise<void>;
  beforeNetwork?(ctx: RequestContext): void | Promise<void>;
  network?(ctx: RequestContext): void | Promise<void>;
  afterNetwork?(ctx: RequestContext): void | Promise<void>;
  end?(ctx: RequestContext): void | Promise<void>;
  /** Called when the last subscriber leaves, or on `client.dispose()`. */
  cleanup?(ctx: RequestContext): void;
}
