/**
 * `@flamme/local/vue` — the Vue binding of the local-first layer (§8 conventions).
 *
 * `vue` is a **peer dependency of this entry point only**: `@flamme/local` itself imports nothing from
 * Vue (the runtime's rule for the framework-agnostic half), and an app that never renders the sync
 * status never loads this module. Every reactive value is a `shallowRef` written by a store
 * subscription plus `computed` selectors over it; the store and its cache are never wrapped in
 * `reactive`/`ref`, so a raw write from the queue can never bypass the cache's bookkeeping.
 *
 * ```ts
 * const local = createLocalFirst({ client })
 * await local.hydrate()
 * app.use(localFirstPlugin(local))
 *
 * // in a component
 * const { online, pending } = useLocalFirst()
 * ```
 */
import {
  computed,
  getCurrentScope,
  inject,
  onScopeDispose,
  shallowRef,
  type App,
  type ComputedRef,
  type InjectionKey,
  type ShallowRef,
} from 'vue';
import type { Artifact } from '@flamme/runtime';

import type {
  LocalError,
  LocalFirst,
  LocalMutationOutcome,
  LocalMutateOptions,
  LocalStatus,
  StoredMutation,
} from './types.js';

/** The injection key {@link localFirstPlugin} provides and {@link useLocalFirst} reads. */
export const LOCAL_KEY: InjectionKey<LocalFirst> = Symbol.for('flamme.local');

/** Installs a store: `app.use(localFirstPlugin(local))`. */
export function localFirstPlugin(local: LocalFirst): { install(app: App): void } {
  return {
    install(app: App): void {
      app.provide(LOCAL_KEY, local);
    },
  };
}

/** The reactive sync state and the mutating surface a component uses. */
export interface LocalFirstHandle {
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
  /** The pending queue, oldest first. */
  readonly queue: ShallowRef<readonly StoredMutation[]>;
  /** Applies a mutation locally and queues it; the same call the store exposes. */
  mutate(artifact: Artifact<'mutation'>, options: LocalMutateOptions): Promise<LocalMutationOutcome>;
  /** Sends the queue now. */
  flush(): Promise<void>;
  /** Drops a queued entry and undoes its local write. */
  discard(id: string): Promise<void>;
  /** Clears the parked failure and flushes again. */
  retry(): Promise<void>;
}

/**
 * The local-first handle of the app's store, reactive for the template.
 *
 * ```vue
 * const { online, pending, mutate } = useLocalFirst()
 * ```
 */
export function useLocalFirst(): LocalFirstHandle {
  const local = inject(LOCAL_KEY);
  if (local === undefined) {
    throw new Error(
      'no local-first store found; call app.use(localFirstPlugin(local)) with the store createLocalFirst() returned',
    );
  }
  const status = shallowRef<LocalStatus>(local.status);
  const queue = shallowRef<readonly StoredMutation[]>(local.queue);
  const off = local.subscribe((event) => {
    if (event.type !== 'change') {
      return;
    }
    status.value = event.payload;
    queue.value = local.queue;
  });
  if (getCurrentScope() !== undefined) {
    onScopeDispose(off);
  }
  return {
    status,
    queue,
    online: computed(() => status.value.online),
    pending: computed(() => status.value.pending),
    syncing: computed(() => status.value.syncing),
    lastSyncedAt: computed(() => status.value.lastSyncedAt),
    error: computed(() => status.value.error),
    mutate: (artifact, options) => local.mutate(artifact, options),
    flush: () => local.flush(),
    discard: (id) => local.discard(id),
    retry: () => local.retry(),
  };
}
