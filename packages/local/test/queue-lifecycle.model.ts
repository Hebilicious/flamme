/**
 * XState v6 behavioral model for `@flamme/local`'s offline mutation queue, optimistic layers,
 * persistence/rehydration, server-wins conflicts, idempotency receipts, and parking/auth-hold
 * recovery.
 */
import { createMachine, types, type EventFromLogic, type SnapshotFrom } from 'xstate';

/** One queued local mutation tracked by the model. */
export interface QueuedOp {
  readonly kind: 'setName' | 'toggleFavorite';
  readonly name?: string;
  readonly optimisticFavorite?: boolean;
  readonly committedOnServer?: boolean;
}

/** Reference context tracking server state, confirmed base cache, queue, and error mode. */
export interface QueueLifecycleContext {
  readonly serverName: string;
  readonly serverFavorite: boolean;
  readonly baseName: string;
  readonly baseFavorite: boolean;
  readonly queue: readonly QueuedOp[];
  readonly executions: number;
  readonly errorKind: 'transport' | 'graphql' | 'auth' | null;
  readonly awaitingCredentials: boolean;
}

/** Observable state compared between the model projection and the real local-first harness. */
export interface QueueLifecycleObservation {
  readonly online: boolean;
  readonly pending: number;
  readonly visibleName: string | null;
  readonly visibleFavorite: boolean | null;
  readonly favoritesIds: readonly number[];
  readonly baseName: unknown;
  readonly baseFavorite: unknown;
  readonly storedBaseName: unknown;
  readonly storedBaseFavorite: unknown;
  readonly storedQueueLength: number;
  readonly errorKind: string | null;
  readonly awaitingCredentials: boolean;
  readonly executions: number;
}

const MAX_QUEUED = 3;

const INITIAL_CONTEXT: QueueLifecycleContext = {
  serverName: 'Bulbasaur',
  serverFavorite: false,
  baseName: 'Bulbasaur',
  baseFavorite: false,
  queue: [],
  executions: 0,
  errorKind: null,
  awaitingCredentials: false,
};

/** Builds a queued `SetName` operation for the model queue. */
function queuedName(name: string): QueuedOp {
  return { kind: 'setName', name };
}

/** Builds a queued `ToggleFavorite` operation for the model queue. */
function queuedToggle(optimisticFavorite: boolean, committedOnServer = false): QueuedOp {
  return committedOnServer
    ? { kind: 'toggleFavorite', optimisticFavorite, committedOnServer: true }
    : { kind: 'toggleFavorite', optimisticFavorite };
}

/** Computes the species name visible through the base cache plus queued optimistic layers. */
function visibleNameOf(context: QueueLifecycleContext): string {
  let name = context.baseName;
  for (const op of context.queue) {
    if (op.kind === 'setName' && op.name !== undefined) {
      name = op.name;
    }
  }
  return name;
}

/** Computes the favorite flag visible through the base cache plus queued optimistic layers. */
function visibleFavoriteOf(context: QueueLifecycleContext): boolean {
  let favorite = context.baseFavorite;
  for (const op of context.queue) {
    if (op.kind === 'toggleFavorite' && op.optimisticFavorite !== undefined) {
      favorite = op.optimisticFavorite;
    }
  }
  return favorite;
}

/** Computes whether Species:1 is in `FavoriteSpecies` after replaying every queued toggle op. */
function favoritesMembershipOf(context: QueueLifecycleContext): boolean {
  let inList = context.baseFavorite;
  for (const op of context.queue) {
    if (op.kind === 'toggleFavorite') {
      inList = !inList;
    }
  }
  return inList;
}

/** Applies a FIFO drain of the queued operations against the model's server and base cache. */
function drainQueue(context: QueueLifecycleContext, conflictName?: string): QueueLifecycleContext {
  let { serverName, serverFavorite, baseName, baseFavorite, executions } = context;
  for (const op of context.queue) {
    if (op.kind === 'setName' && op.name !== undefined) {
      serverName = conflictName ?? op.name;
      baseName = serverName;
      executions += 1;
    } else if (op.kind === 'toggleFavorite') {
      if (op.committedOnServer !== true) {
        serverFavorite = !serverFavorite;
        executions += 1;
      }
      baseFavorite = serverFavorite;
    }
  }
  return {
    serverName,
    serverFavorite,
    baseName,
    baseFavorite,
    queue: [],
    executions,
    errorKind: null,
    awaitingCredentials: false,
  };
}

/** State machine for `@flamme/local`'s queue, persistence, conflict, and recovery lifecycle. */
export const queueLifecycleModel = createMachine({
  id: 'queueLifecycle',
  schemas: {
    context: types<QueueLifecycleContext>(),
    events: {
      GO_OFFLINE: types<void>(),
      GO_ONLINE_AND_FLUSH: types<void>(),
      GO_ONLINE_CONFLICT: types<{ serverName: string }>(),
      MUTATE_NAME: types<{ name: string }>(),
      MUTATE_TOGGLE: types<void>(),
      MUTATE_TOGGLE_FAIL_TRANSPORT: types<void>(),
      MUTATE_TOGGLE_DROP_RESPONSE: types<void>(),
      MUTATE_TOGGLE_FAIL_GRAPHQL: types<void>(),
      MUTATE_TOGGLE_FAIL_AUTH: types<void>(),
      FIRE_RETRY: types<void>(),
      RETRY: types<void>(),
      RESUME: types<void>(),
      DISCARD_HEAD: types<void>(),
      RELOAD: types<void>(),
      FLUSH: types<void>(),
    },
  },
  initial: 'synced',
  context: INITIAL_CONTEXT,
  states: {
    synced: {
      on: {
        GO_OFFLINE: { target: 'offlineIdle' },
        MUTATE_NAME: {
          context: ({ context, event }) => ({
            serverName: event.name,
            baseName: event.name,
            executions: context.executions + 1,
          }),
        },
        MUTATE_TOGGLE: {
          context: ({ context }) => {
            const next = !context.serverFavorite;
            return {
              serverFavorite: next,
              baseFavorite: next,
              executions: context.executions + 1,
            };
          },
        },
        MUTATE_TOGGLE_FAIL_TRANSPORT: {
          target: 'retrying',
          context: ({ context }) => ({
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'transport' as const,
          }),
        },
        MUTATE_TOGGLE_DROP_RESPONSE: {
          target: 'retrying',
          context: ({ context }) => ({
            serverFavorite: !context.serverFavorite,
            executions: context.executions + 1,
            queue: [queuedToggle(!visibleFavoriteOf(context), true)],
            errorKind: 'transport' as const,
          }),
        },
        MUTATE_TOGGLE_FAIL_GRAPHQL: {
          target: 'parked',
          context: ({ context }) => ({
            executions: context.executions + 1,
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'graphql' as const,
          }),
        },
        MUTATE_TOGGLE_FAIL_AUTH: {
          target: 'awaitingCredentials',
          context: ({ context }) => ({
            queue: [queuedToggle(!visibleFavoriteOf(context))],
            errorKind: 'auth' as const,
            awaitingCredentials: true,
          }),
        },
        RELOAD: {
          target: 'synced',
        },
      },
    },
    offlineIdle: {
      on: {
        GO_ONLINE_AND_FLUSH: { target: 'synced' },
        MUTATE_NAME: {
          target: 'offlineQueued',
          context: ({ context, event }) => ({
            queue: [...context.queue, queuedName(event.name)],
          }),
        },
        MUTATE_TOGGLE: {
          target: 'offlineQueued',
          context: ({ context }) => ({
            queue: [...context.queue, queuedToggle(!visibleFavoriteOf(context))],
          }),
        },
        RELOAD: {
          target: 'offlineIdle',
        },
      },
    },
    offlineQueued: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        MUTATE_TOGGLE: ({ context }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedToggle(!visibleFavoriteOf(context))],
            },
          };
        },
        DISCARD_HEAD: ({ context }) => {
          if (context.queue.length <= 1) {
            return { target: 'offlineIdle', context: { queue: [] } };
          }
          return { context: { queue: context.queue.slice(1) } };
        },
        GO_ONLINE_AND_FLUSH: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        GO_ONLINE_CONFLICT: ({ context, event }) => {
          if (!context.queue.some((op) => op.kind === 'setName')) {
            return undefined;
          }
          return {
            target: 'synced',
            context: drainQueue(context, event.serverName),
          };
        },
        RELOAD: {
          target: 'offlineQueued',
        },
      },
    },
    retrying: {
      on: {
        FIRE_RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        FLUSH: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RESUME: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: {
          target: 'synced',
          context: ({ context }) => drainQueue({ ...context, queue: context.queue.slice(1) }),
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
    parked: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: {
          target: 'synced',
          context: ({ context }) => drainQueue({ ...context, queue: context.queue.slice(1) }),
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
    awaitingCredentials: {
      on: {
        MUTATE_NAME: ({ context, event }) => {
          if (context.queue.length >= MAX_QUEUED) {
            return undefined;
          }
          return {
            context: {
              queue: [...context.queue, queuedName(event.name)],
            },
          };
        },
        RESUME: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        RETRY: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
        DISCARD_HEAD: ({ context }) => {
          if (context.queue.length <= 1) {
            return undefined;
          }
          return {
            context: {
              queue: context.queue.slice(1),
              errorKind: null,
            },
          };
        },
        RELOAD: {
          target: 'synced',
          context: ({ context }) => drainQueue(context),
        },
      },
    },
  },
});

export type QueueLifecycleSnapshot = SnapshotFrom<typeof queueLifecycleModel>;
export type QueueLifecycleEvent = EventFromLogic<typeof queueLifecycleModel>;

/** Projects the model snapshot onto the exact observable fields read from the real harness. */
export function projectQueueLifecycle(snapshot: QueueLifecycleSnapshot): QueueLifecycleObservation {
  const { context } = snapshot;
  const online = !snapshot.matches('offlineIdle') && !snapshot.matches('offlineQueued');
  return {
    online,
    pending: context.queue.length,
    visibleName: visibleNameOf(context),
    visibleFavorite: visibleFavoriteOf(context),
    favoritesIds: favoritesMembershipOf(context) ? [1] : [],
    baseName: context.baseName,
    baseFavorite: context.baseFavorite,
    storedBaseName: context.baseName,
    storedBaseFavorite: context.baseFavorite,
    storedQueueLength: context.queue.length,
    errorKind: context.errorKind,
    awaitingCredentials: context.awaitingCredentials,
    executions: context.executions,
  };
}

/**
 * Collapses equivalent context values for finite graph traversal in `testPaths()` while keeping
 * queue shape, conflict eligibility, and error state distinct.
 */
export function serializeQueueLifecycleState(snapshot: QueueLifecycleSnapshot): string {
  const { context } = snapshot;
  const shape = context.queue
    .map((op) => `${op.kind}:${op.committedOnServer === true ? 'sent' : 'new'}`)
    .join(',');
  return `${JSON.stringify(snapshot.value)}|q=${shape}|err=${context.errorKind ?? 'none'}|auth=${String(context.awaitingCredentials)}`;
}
