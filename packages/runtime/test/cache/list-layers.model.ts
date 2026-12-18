/**
 * XState v6 behavioral model for `@list` three-state membership (§6.7), LIFO optimistic cache
 * layers (§6.2), and base-only serialization (§6.10 rule 6).
 */
import { createMachine, types, type EventFromLogic, type SnapshotFrom } from 'xstate';

const MAX_LAYERS = 3;

/** Reference state of `FavoriteSpecies` registration and its per-layer membership stack. */
export interface ListLayersContext {
  readonly registered: boolean;
  readonly layers: readonly (readonly number[] | null)[];
}

/** Observable cache read and base-serialized list state compared after every step. */
export interface ListLayersObservation {
  readonly registered: boolean;
  readonly layerDepth: number;
  readonly partial: boolean;
  readonly hasData: boolean;
  readonly readIds: readonly number[] | null;
  readonly baseSerializedIds: readonly number[] | null;
}

/** Resolves the top-most written membership array across the modeled layer stack. */
function resolvedLayerIds(layers: readonly (readonly number[] | null)[]): readonly number[] | null {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const entry = layers[index];
    if (entry !== null && entry !== undefined) {
      return entry;
    }
  }
  return null;
}

/** Returns the effective membership of `FavoriteSpecies`, or `null` when missing (§6.7). */
function knownModelIds(context: ListLayersContext): readonly number[] | null {
  const stored = resolvedLayerIds(context.layers);
  if (context.registered || stored !== null) {
    return stored ?? [];
  }
  return null;
}

/** Computes the control state matching the `@list` three-state model (§6.7). */
function listStateFor(context: ListLayersContext): 'missing' | 'presentEmpty' | 'presentPopulated' {
  const ids = knownModelIds(context);
  if (ids === null) {
    return 'missing';
  }
  return ids.length === 0 ? 'presentEmpty' : 'presentPopulated';
}

/** Replaces the top layer's membership array in the model stack (used by imperative list ops). */
function writeTopLayer(
  layers: readonly (readonly number[] | null)[],
  nextIds: readonly number[],
): readonly (readonly number[] | null)[] {
  const copy = [...layers];
  copy[copy.length - 1] = [...nextIds];
  return copy;
}

/**
 * Mirrors `seedMembership` (§6.7): writing a `@list` field onto the base layer merges payload ids
 * ahead of any previously confirmed base ids; writing onto an optimistic layer overrides that layer.
 */
function seedTopLayer(
  layers: readonly (readonly number[] | null)[],
  ids: readonly number[],
): readonly (readonly number[] | null)[] {
  const copy = [...layers];
  if (copy.length === 1) {
    const stored = copy[0] ?? [];
    const merged = [...ids];
    for (const id of stored) {
      if (!merged.includes(id)) {
        merged.push(id);
      }
    }
    copy[0] = merged;
  } else {
    copy[copy.length - 1] = [...ids];
  }
  return copy;
}

/** Applies a `@list` payload write onto the top layer and transitions to its resulting state. */
function writeListPayload(
  context: ListLayersContext,
  ids: readonly number[],
): {
  target: '.missing' | '.presentEmpty' | '.presentPopulated';
  context: Partial<ListLayersContext>;
} {
  const nextLayers = seedTopLayer(context.layers, ids);
  const nextContext: ListLayersContext = { registered: true, layers: nextLayers };
  return {
    target: `.${listStateFor(nextContext)}`,
    context: { registered: true, layers: nextLayers },
  };
}

/** Inserts `id` into `ids` at `position`, deduplicating existing membership like `ListManager`. */
function insertId(
  ids: readonly number[],
  id: number,
  position: 'first' | 'last',
): readonly number[] {
  const without = ids.filter((entry) => entry !== id);
  return position === 'first' ? [id, ...without] : [...without, id];
}

/** Upserts `id` into `ids` at `position`, leaving existing order unchanged when already present. */
function upsertId(
  ids: readonly number[],
  id: number,
  position: 'first' | 'last',
): readonly number[] {
  if (ids.includes(id)) {
    return ids;
  }
  return position === 'first' ? [id, ...ids] : [...ids, id];
}

/** Applies a layer-scoped list mutation on top of the current model stack. */
function mutateList(
  context: ListLayersContext,
  transform: (current: readonly number[]) => readonly number[],
):
  | { target: 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayersContext> }
  | undefined {
  if (!context.registered) {
    return undefined;
  }
  const current = knownModelIds(context) ?? [];
  const nextIds = transform(current);
  const nextLayers = writeTopLayer(context.layers, nextIds);
  const nextContext: ListLayersContext = { registered: true, layers: nextLayers };
  const nextState = listStateFor(nextContext);
  return {
    target: nextState === 'presentPopulated' ? 'presentPopulated' : 'presentEmpty',
    context: { layers: nextLayers },
  };
}

/** Merges the topmost optimistic layer into the layer immediately below it. */
function resolveTopLayer(context: ListLayersContext):
  | {
      target: '.missing' | '.presentEmpty' | '.presentPopulated';
      context: Partial<ListLayersContext>;
    }
  | undefined {
  if (context.layers.length <= 1) {
    return undefined;
  }
  const top = context.layers[context.layers.length - 1] ?? null;
  const below = context.layers[context.layers.length - 2] ?? null;
  const nextLayers = context.layers.slice(0, -1);
  nextLayers[nextLayers.length - 1] = top !== null ? top : below;
  const nextContext: ListLayersContext = { ...context, layers: nextLayers };
  return {
    target: `.${listStateFor(nextContext)}`,
    context: { layers: nextLayers },
  };
}

/** Drops the topmost optimistic layer without merging it down. */
function rollbackTopLayer(context: ListLayersContext):
  | {
      target: '.missing' | '.presentEmpty' | '.presentPopulated';
      context: Partial<ListLayersContext>;
    }
  | undefined {
  if (context.layers.length <= 1) {
    return undefined;
  }
  const nextLayers = context.layers.slice(0, -1);
  const nextContext: ListLayersContext = { ...context, layers: nextLayers };
  return {
    target: `.${listStateFor(nextContext)}`,
    context: { layers: nextLayers },
  };
}

/** Applies `CLEAR_REGISTRATIONS` when registered, transitioning to `missing` if no array exists. */
function clearRegistrations(
  context: ListLayersContext,
):
  | { target: 'missing' | 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayersContext> }
  | undefined {
  if (!context.registered) {
    return undefined;
  }
  const nextContext: ListLayersContext = { ...context, registered: false };
  return {
    target: listStateFor(nextContext),
    context: { registered: false },
  };
}

/** State machine for `@list` membership states and LIFO optimistic cache layers. */
export const listLayersModel = createMachine({
  id: 'listLayers',
  schemas: {
    context: types<ListLayersContext>(),
    events: {
      WRITE_EMPTY: types<void>(),
      WRITE_POPULATED: types<{ ids: readonly number[] }>(),
      INSERT: types<{ id: number; position: 'first' | 'last' }>(),
      REMOVE: types<{ id: number }>(),
      TOGGLE: types<{ id: number }>(),
      UPSERT: types<{ id: number; position: 'first' | 'last' }>(),
      PUSH_LAYER: types<void>(),
      RESOLVE_LAYER: types<void>(),
      ROLLBACK_LAYER: types<void>(),
      CLEAR_REGISTRATIONS: types<void>(),
    },
  },
  initial: 'missing',
  context: {
    registered: false,
    layers: [null],
  },
  on: {
    WRITE_EMPTY: ({ context }) => writeListPayload(context, []),
    WRITE_POPULATED: ({ context, event }) => writeListPayload(context, event.ids),
    PUSH_LAYER: ({ context }) => {
      if (context.layers.length >= MAX_LAYERS) {
        return undefined;
      }
      return { context: { layers: [...context.layers, null] } };
    },
    RESOLVE_LAYER: ({ context }) => resolveTopLayer(context),
    ROLLBACK_LAYER: ({ context }) => rollbackTopLayer(context),
  },
  states: {
    missing: {},
    presentEmpty: {
      on: {
        INSERT: ({ context, event }) =>
          mutateList(context, (ids) => insertId(ids, event.id, event.position)),
        REMOVE: ({ context, event }) =>
          mutateList(context, (ids) => ids.filter((entry) => entry !== event.id)),
        TOGGLE: ({ context, event }) =>
          mutateList(context, (ids) =>
            ids.includes(event.id) ? ids.filter((entry) => entry !== event.id) : [...ids, event.id],
          ),
        UPSERT: ({ context, event }) =>
          mutateList(context, (ids) => upsertId(ids, event.id, event.position)),
        CLEAR_REGISTRATIONS: ({ context }) => clearRegistrations(context),
      },
    },
    presentPopulated: {
      on: {
        INSERT: ({ context, event }) =>
          mutateList(context, (ids) => insertId(ids, event.id, event.position)),
        REMOVE: ({ context, event }) =>
          mutateList(context, (ids) => ids.filter((entry) => entry !== event.id)),
        TOGGLE: ({ context, event }) =>
          mutateList(context, (ids) =>
            ids.includes(event.id) ? ids.filter((entry) => entry !== event.id) : [...ids, event.id],
          ),
        UPSERT: ({ context, event }) =>
          mutateList(context, (ids) => upsertId(ids, event.id, event.position)),
        CLEAR_REGISTRATIONS: ({ context }) => clearRegistrations(context),
      },
    },
  },
});

export type ListLayersSnapshot = SnapshotFrom<typeof listLayersModel>;
export type ListLayersEvent = EventFromLogic<typeof listLayersModel>;

/** Projects the list-layer model snapshot onto the observable `Cache` read and wire snapshot. */
export function projectListLayers(snapshot: ListLayersSnapshot): ListLayersObservation {
  const { context } = snapshot;
  const known = knownModelIds(context);
  const base = context.layers[0] ?? null;
  return {
    registered: context.registered,
    layerDepth: context.layers.length,
    partial: known === null,
    hasData: known !== null,
    readIds: known,
    baseSerializedIds: context.registered ? (base ?? []) : null,
  };
}

/** Keeps finite graph traversal compact by keying state on registration, layer depth, and emptiness. */
export function serializeListLayersState(snapshot: ListLayersSnapshot): string {
  const { context } = snapshot;
  const shape = context.layers
    .map((entry) => (entry === null ? 'n' : entry.length === 0 ? 'e' : 'p'))
    .join(',');
  return `${snapshot.value}|reg=${String(context.registered)}|shape=${shape}`;
}
