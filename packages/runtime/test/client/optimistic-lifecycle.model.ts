/**
 * XState v6 behavioral model for client optimistic mutations and `@optimisticKey` remapping,
 * deleted-temporary cleanup, network-failure rollback, and abort lifecycles (§7.14).
 */
import { createMachine, types, type EventFromLogic, type SnapshotFrom } from 'xstate';

/** Reference state of confirmed list ids and any single in-flight optimistic mutation. */
export interface OptimisticLifecycleContext {
  readonly confirmedIds: readonly string[];
  readonly pendingCreate: { readonly name: string; readonly serverId: number } | null;
  readonly pendingToggleId: string | null;
}

/** Observable layer depth, live/serialized list membership, and temporary-id leakage check. */
export interface OptimisticLifecycleObservation {
  readonly layerDepth: number;
  readonly liveListIds: readonly string[];
  readonly serializedListIds: readonly string[];
  readonly hasOptimisticIdInSerialized: boolean;
}

/** Toggles a record id inside an ordered list, matching `ListManager.toggle`. */
function toggleRecordId(ids: readonly string[], recordId: string): readonly string[] {
  return ids.includes(recordId) ? ids.filter((entry) => entry !== recordId) : [...ids, recordId];
}

/** State machine for client optimistic create (`@optimisticKey`) and toggle mutation lifecycles. */
export const optimisticLifecycleModel = createMachine({
  id: 'optimisticLifecycle',
  schemas: {
    context: types<OptimisticLifecycleContext>(),
    events: {
      START_CREATE: types<{ name: string; serverId: number }>(),
      START_TOGGLE: types<{ id: number }>(),
      DELETE_TEMP: types<void>(),
      SERVER_CONFIRM: types<void>(),
      SERVER_FAIL: types<void>(),
      ABORT: types<void>(),
      FLUSH_CACHE: types<void>(),
    },
  },
  initial: 'idle',
  context: {
    confirmedIds: ['Species:1', 'Species:2'],
    pendingCreate: null,
    pendingToggleId: null,
  },
  states: {
    idle: {
      on: {
        START_CREATE: ({ context, event }) => {
          const targetId = `Species:${event.serverId}`;
          if (context.confirmedIds.includes(targetId)) {
            return undefined;
          }
          return {
            target: 'createPending',
            context: { pendingCreate: { name: event.name, serverId: event.serverId } },
          };
        },
        START_TOGGLE: {
          target: 'togglePending',
          context: ({ event }) => ({ pendingToggleId: `Species:${event.id}` }),
        },
      },
    },
    createPending: {
      on: {
        DELETE_TEMP: {
          target: 'createTempDeleted',
        },
        SERVER_CONFIRM: {
          target: 'idle',
          context: ({ context }) => ({
            confirmedIds:
              context.pendingCreate === null
                ? context.confirmedIds
                : [...context.confirmedIds, `Species:${context.pendingCreate.serverId}`],
            pendingCreate: null,
          }),
        },
        SERVER_FAIL: {
          target: 'idle',
          context: { pendingCreate: null },
        },
        ABORT: {
          target: 'idle',
          context: { pendingCreate: null },
        },
      },
    },
    createTempDeleted: {
      on: {
        SERVER_CONFIRM: {
          target: 'idle',
          context: { pendingCreate: null },
        },
        SERVER_FAIL: {
          target: 'idle',
          context: { pendingCreate: null },
        },
        ABORT: {
          target: 'idle',
          context: { pendingCreate: null },
        },
      },
    },
    togglePending: {
      on: {
        SERVER_CONFIRM: {
          target: 'idle',
          context: ({ context }) => ({
            confirmedIds:
              context.pendingToggleId === null
                ? context.confirmedIds
                : toggleRecordId(context.confirmedIds, context.pendingToggleId),
            pendingToggleId: null,
          }),
        },
        SERVER_FAIL: {
          target: 'idle',
          context: { pendingToggleId: null },
        },
        ABORT: {
          target: 'idle',
          context: { pendingToggleId: null },
        },
      },
    },
  },
});

export type OptimisticLifecycleSnapshot = SnapshotFrom<typeof optimisticLifecycleModel>;
export type OptimisticLifecycleEvent = EventFromLogic<typeof optimisticLifecycleModel>;

/** Projects the optimistic-lifecycle model onto the observable list and layer invariants. */
export function projectOptimisticLifecycle(
  snapshot: OptimisticLifecycleSnapshot,
): OptimisticLifecycleObservation {
  const { context } = snapshot;
  if (snapshot.matches('createPending')) {
    return {
      layerDepth: 2,
      liveListIds: [...context.confirmedIds, 'Species:@@optimistic:*'],
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInSerialized: false,
    };
  }
  if (snapshot.matches('createTempDeleted')) {
    return {
      layerDepth: 2,
      liveListIds: context.confirmedIds,
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInSerialized: false,
    };
  }
  if (snapshot.matches('togglePending') && context.pendingToggleId !== null) {
    return {
      layerDepth: 2,
      liveListIds: toggleRecordId(context.confirmedIds, context.pendingToggleId),
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInSerialized: false,
    };
  }
  return {
    layerDepth: 1,
    liveListIds: context.confirmedIds,
    serializedListIds: context.confirmedIds,
    hasOptimisticIdInSerialized: false,
  };
}

/** Collapses confirmed record ids to state + list size for compact `testPaths()` traversal. */
export function serializeOptimisticLifecycleState(snapshot: OptimisticLifecycleSnapshot): string {
  return `${snapshot.value}|n=${snapshot.context.confirmedIds.length}`;
}
