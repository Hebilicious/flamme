/**
 * Structural interfaces matching `@flamme-graphql/local` so `@flamme-graphql/vue` emits
 * self-contained `.d.ts` declarations that never require `@flamme-graphql/local` to be installed.
 */
import type {
  Artifact,
  Client,
  ClientPlugin,
  GraphQLResponseError,
  Variables,
} from '@flamme-graphql/runtime';

/** Why the local-first queue stopped. */
export type LocalErrorKind =
  | 'graphql'
  | 'transport'
  | 'storage'
  | 'auth'
  | 'forbidden'
  | 'user'
  | 'stack';

/** One failure reported by a local-first store. */
export interface LocalError {
  /** Which rule produced the failure. */
  readonly kind: LocalErrorKind;
  /** The queue entry the failure belongs to, or `null`. */
  readonly mutationId: string | null;
  /** A human-readable message. */
  readonly message: string;
  /** The response's GraphQL errors, when present. */
  readonly errors: readonly GraphQLResponseError[] | null;
  /** The HTTP status of a transport failure that had one, else `null`. */
  readonly status: number | null;
  /** The clock reading of the failure. */
  readonly at: number;
}

/** Reactive sync state snapshot reported by a local-first store. */
export interface LocalStatus {
  /** Whether the platform reports connectivity. */
  readonly online: boolean;
  /** Queue entries the server has not confirmed yet. */
  readonly pending: number;
  /** A delivery pass is running. */
  readonly syncing: boolean;
  /** The clock reading of the last full drain, or `null`. */
  readonly lastSyncedAt: number | null;
  /** The failure that last stopped the queue, or `null`. */
  readonly error: LocalError | null;
  /** Delivery is held on credentials until `resume()` or `retry()`. */
  readonly awaitingCredentials: boolean;
  /** Deliveries are serialized across tabs via Web Locks and BroadcastChannel. */
  readonly coordinated: boolean;
  /** The signed-in user, `null` when signed out, `undefined` when unscoped. */
  readonly user: string | null | undefined;
  /** Unscoped entries waiting for `adoptUnscoped()`. */
  readonly unscopedPending: number;
  /** Whether the latest snapshot write succeeded and storage is readable. */
  readonly durable: boolean;
}

/** One queued mutation entry in a local-first store. */
export interface StoredMutation {
  /** Stable id and idempotency key. */
  readonly id: string;
  /** The mutation artifact. */
  readonly artifact: Artifact<'mutation'>;
  /** The variables the mutation was queued with. */
  readonly variables: Variables;
  /** The optimistic payload written locally, when supplied. */
  readonly optimistic?: Variables;
  /** The clock reading of the enqueue. */
  readonly createdAt: number;
  /** Delivery attempts that ended in a retryable failure. */
  readonly attempts: number;
  /** Set once an attempt has left the client. */
  readonly sent?: true;
  /** The user the entry was queued for, when scoped. */
  readonly user?: string;
  /** Parked failure metadata, when parked. */
  readonly parked?: LocalError;
  /** Monotonic revision incremented on park/unpark transitions. */
  readonly parkRevision?: number;
}

/** What a local-first `mutate()` call did. */
export type LocalMutationOutcome<TData = unknown> =
  | { readonly status: 'confirmed'; readonly id: string; readonly data: TData }
  | { readonly status: 'queued'; readonly id: string }
  | { readonly status: 'parked'; readonly id: string; readonly error: LocalError };

/** Options for one local-first `mutate()` call. */
export interface LocalMutateOptions {
  /** The mutation's variables. */
  readonly variables: Variables;
  /** Optional optimistic payload written into an optimistic layer before delivery. */
  readonly optimistic?: Variables;
}

/** Events delivered by `LocalFirst.subscribe()`. */
export type LocalEvent =
  | { readonly type: 'change'; readonly payload: LocalStatus }
  | { readonly type: 'queued'; readonly payload: StoredMutation }
  | {
      readonly type: 'confirmed';
      readonly payload: { readonly mutation: StoredMutation; readonly data: unknown };
    }
  | {
      readonly type: 'parked';
      readonly payload: { readonly mutation: StoredMutation; readonly error: LocalError };
    }
  | { readonly type: 'error'; readonly payload: LocalError }
  | { readonly type: 'synced'; readonly payload: { readonly lastSyncedAt: number } };

/**
 * Structural contract for a local-first store (`createLocalFirst()` from `@flamme-graphql/local`).
 */
export interface LocalFirst {
  /** The current sync state. */
  readonly status: LocalStatus;
  /** The pending queue, oldest first. */
  readonly queue: readonly StoredMutation[];
  /** Pipeline plugin attached to the client. */
  readonly plugin: ClientPlugin;
  /** Binds the store to the client it mirrors. */
  connect(client: Client): void;
  /** Restores the persisted snapshot and re-applies queued optimistic layers. */
  restore(): Promise<void>;
  /**
   * Retired name of {@link LocalFirst.restore}.
   *
   * @deprecated Use {@link LocalFirst.restore}.
   */
  readonly hydrate: never;
  /** Schedules a coalesced snapshot persist. */
  schedulePersist(): void;
  /** Writes the confirmed cache and queue to the adapter now. */
  persist(): Promise<void>;
  /** Sends queued mutations in order. */
  flush(): Promise<void>;
  /** Applies a mutation locally, queues it durably, and delivers it. */
  mutate<TData = unknown>(
    artifact: Artifact<'mutation', TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>>;
  /** Drops a queued entry and undoes its local write. */
  discard(id: string): Promise<void>;
  /** Clears a parked failure, retry backoff, and credentials hold, then flushes. */
  retry(): Promise<void>;
  /** Lifts a credentials hold and flushes. */
  resume(): Promise<void>;
  /** The signed-in user, `null` when signed out, `undefined` when unscoped. */
  readonly user: string | null | undefined;
  /** Switches to another user or signed-out state without a reload. */
  setUser(user: string | null): Promise<void>;
  /** Adopts unscoped entries into the signed-in user's queue. */
  adoptUnscoped(): Promise<number>;
  /** Subscribes to store events; returns an unsubscribe callback. */
  subscribe(listener: (event: LocalEvent) => void): () => void;
  /** Removes listeners, cancels timers, and detaches from the client. */
  dispose(): void;
}
