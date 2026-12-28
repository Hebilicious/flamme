/**
 * The local-first sync status of the app: the §8-facing half of `createFlamme({ local })`.
 *
 * The status is part of the main surface because the whole mode is: a page that renders "offline,
 * your change is saved here" imports this composable from `@flamme-graphql/vue`, the same package it
 * imports `useMutation` and `usePageQuery` from, and never names `@flamme-graphql/local`. The store's own
 * Vue binding (`@flamme-graphql/local/vue`) stays the explicit path, for an app that installs a store
 * itself.
 *
 * Writing is deliberately absent: {@link useSyncStatus} is the read side plus the queue's controls,
 * and `useMutation` is the one mutation entry point. `useLocalFirst()` (the explicit path) still
 * exposes the store's own `mutate`.
 */
import { useLocalFirst } from '@flamme-graphql/local/vue';
import type { LocalError, LocalStatus, StoredMutation } from '@flamme-graphql/local';
import type { ComputedRef, ShallowRef } from 'vue';

/** The reactive sync state of the app's local-first store, plus the queue's controls. */
export interface SyncStatusHandle {
  /** The whole status object, replaced on every change. */
  readonly status: ShallowRef<LocalStatus>;
  /** The platform reports connectivity. */
  readonly online: ComputedRef<boolean>;
  /** Mutations the server has not confirmed yet. */
  readonly pending: ComputedRef<number>;
  /** A delivery pass is running. */
  readonly syncing: ComputedRef<boolean>;
  /** The clock reading of the last full drain, or `null`. */
  readonly lastSyncedAt: ComputedRef<number | null>;
  /** The failure that stopped the queue, or `null`. */
  readonly error: ComputedRef<LocalError | null>;
  /** A 401 or 403 holds the queue until {@link SyncStatusHandle.resume}. */
  readonly awaitingCredentials: ComputedRef<boolean>;
  /** The queue is durable; `false` when the storage adapter refused a read or write. */
  readonly durable: ComputedRef<boolean>;
  /** The signed-in user, `null` when signed out, `undefined` when the store has no user. */
  readonly user: ComputedRef<string | null | undefined>;
  /** The pending queue, oldest first. */
  readonly queue: ShallowRef<readonly StoredMutation[]>;
  /** Sends the queue now. */
  flush(): Promise<void>;
  /** Clears the parked failure and flushes again. */
  retry(): Promise<void>;
  /** Lifts a credentials hold once the user has signed back in, and flushes. */
  resume(): Promise<void>;
  /** Switches to another user, or to nobody, without a reload; see `LocalFirst.setUser`. */
  setUser(user: string | null): Promise<void>;
  /** Drops a queued entry and undoes its local write. */
  discard(id: string): Promise<void>;
}

/**
 * The local-first sync state, reactive for the template.
 *
 * ```vue
 * const { online, pending } = useSyncStatus()
 * ```
 *
 * Throws when the app has no store, which is the one thing that cannot be silent: enable the mode
 * with `createFlamme({ local: true })`.
 */
export function useSyncStatus(): SyncStatusHandle {
  const local = useLocalFirst();
  return {
    status: local.status,
    queue: local.queue,
    online: local.online,
    pending: local.pending,
    syncing: local.syncing,
    lastSyncedAt: local.lastSyncedAt,
    error: local.error,
    awaitingCredentials: local.awaitingCredentials,
    durable: local.durable,
    user: local.user,
    flush: () => local.flush(),
    retry: () => local.retry(),
    resume: () => local.resume(),
    setUser: (user) => local.setUser(user),
    discard: (id) => local.discard(id),
  };
}
