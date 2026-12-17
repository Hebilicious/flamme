/**
 * Model-based tests for `@flamme/runtime`:
 * 1. `@list` three-state transitions (§6.7) combined with LIFO optimistic cache layers (§6.2) and
 *    base-only serialization/hydration (§6.10 rule 6).
 * 2. Client optimistic mutations and `@optimisticKey` remapping/rollback/abort lifecycles (§7.14).
 *
 * Uses XState v6 (`createMachine` + `types`) with `@xstate/test` (`testPaths`, `checkUnhandled`,
 * `assertTestCoverage`, and `propertyTest` with shrinking) against the real `Cache` and `Client`.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMachine, types, type EventFromLogic, type SnapshotFrom } from 'xstate';
import { assertTestCoverage, propertyTest, testPaths, type TestSut } from '@xstate/test';

import {
  Cache,
  NetworkError,
  UnknownListError,
  createClient,
  type Artifact,
  type CacheLayer,
  type Client,
  type FieldSpec,
  type SubscriptionSelection,
} from '../src/index.js';
import { resetOptimisticIds } from '../src/optimistic.js';
import {
  CONFIG,
  ROOT,
  favoritesSelection,
  infoPayload,
  infoSelection,
  speciesPayload,
} from './cache/fixture.js';
import { createMockTransport, flush, type MockTransport } from './helpers/mockTransport.js';

const SPECIES_IDS = [1, 2, 3] as const;
const MAX_LAYERS = 3;

interface ListLayerContext {
  readonly registered: boolean;
  readonly layers: readonly (readonly number[] | null)[];
}

interface ListLayerObservation {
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
function knownModelIds(context: ListLayerContext): readonly number[] | null {
  const stored = resolvedLayerIds(context.layers);
  if (context.registered || stored !== null) {
    return stored ?? [];
  }
  return null;
}

/** Computes the control state matching the `@list` three-state model (§6.7). */
function listStateFor(context: ListLayerContext): 'missing' | 'presentEmpty' | 'presentPopulated' {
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
  context: ListLayerContext,
  ids: readonly number[],
): { target: 'missing' | 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayerContext> } {
  const nextLayers = seedTopLayer(context.layers, ids);
  const nextContext: ListLayerContext = { registered: true, layers: nextLayers };
  return {
    target: listStateFor(nextContext),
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
  context: ListLayerContext,
  transform: (current: readonly number[]) => readonly number[],
): { target: 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayerContext> } | undefined {
  if (!context.registered) {
    return undefined;
  }
  const current = knownModelIds(context) ?? [];
  const nextIds = transform(current);
  const nextLayers = writeTopLayer(context.layers, nextIds);
  const nextContext: ListLayerContext = { registered: true, layers: nextLayers };
  const nextState = listStateFor(nextContext);
  return {
    target: nextState === 'presentPopulated' ? 'presentPopulated' : 'presentEmpty',
    context: { layers: nextLayers },
  };
}

/** Merges the topmost optimistic layer into the layer immediately below it. */
function resolveTopLayer(
  context: ListLayerContext,
):
  | { target: 'missing' | 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayerContext> }
  | undefined {
  if (context.layers.length <= 1) {
    return undefined;
  }
  const top = context.layers[context.layers.length - 1] ?? null;
  const below = context.layers[context.layers.length - 2] ?? null;
  const nextLayers = context.layers.slice(0, -1);
  nextLayers[nextLayers.length - 1] = top !== null ? top : below;
  const nextContext: ListLayerContext = { ...context, layers: nextLayers };
  return {
    target: listStateFor(nextContext),
    context: { layers: nextLayers },
  };
}

/** Drops the topmost optimistic layer without merging it down. */
function rollbackTopLayer(
  context: ListLayerContext,
):
  | { target: 'missing' | 'presentEmpty' | 'presentPopulated'; context: Partial<ListLayerContext> }
  | undefined {
  if (context.layers.length <= 1) {
    return undefined;
  }
  const nextLayers = context.layers.slice(0, -1);
  const nextContext: ListLayerContext = { ...context, layers: nextLayers };
  return {
    target: listStateFor(nextContext),
    context: { layers: nextLayers },
  };
}

const listLayerMachine = createMachine({
  id: 'listLayers',
  schemas: {
    context: types<ListLayerContext>(),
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
  states: {
    missing: {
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
    },
    presentEmpty: {
      on: {
        WRITE_EMPTY: ({ context }) => writeListPayload(context, []),
        WRITE_POPULATED: ({ context, event }) => writeListPayload(context, event.ids),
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
        PUSH_LAYER: ({ context }) => {
          if (context.layers.length >= MAX_LAYERS) {
            return undefined;
          }
          return { context: { layers: [...context.layers, null] } };
        },
        RESOLVE_LAYER: ({ context }) => resolveTopLayer(context),
        ROLLBACK_LAYER: ({ context }) => rollbackTopLayer(context),
        CLEAR_REGISTRATIONS: ({ context }) => {
          if (!context.registered) {
            return undefined;
          }
          const nextContext: ListLayerContext = { ...context, registered: false };
          return {
            target: listStateFor(nextContext),
            context: { registered: false },
          };
        },
      },
    },
    presentPopulated: {
      on: {
        WRITE_EMPTY: ({ context }) => writeListPayload(context, []),
        WRITE_POPULATED: ({ context, event }) => writeListPayload(context, event.ids),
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
        PUSH_LAYER: ({ context }) => {
          if (context.layers.length >= MAX_LAYERS) {
            return undefined;
          }
          return { context: { layers: [...context.layers, null] } };
        },
        RESOLVE_LAYER: ({ context }) => resolveTopLayer(context),
        ROLLBACK_LAYER: ({ context }) => rollbackTopLayer(context),
        CLEAR_REGISTRATIONS: ({ context }) => {
          if (!context.registered) {
            return undefined;
          }
          const nextContext: ListLayerContext = { ...context, registered: false };
          return {
            target: listStateFor(nextContext),
            context: { registered: false },
          };
        },
      },
    },
  },
});

type ListLayerSnapshot = SnapshotFrom<typeof listLayerMachine>;
type ListLayerEvent = EventFromLogic<typeof listLayerMachine>;

/** Projects the list-layer model snapshot onto the observable `Cache` read and wire snapshot. */
function projectListLayerModel(snapshot: ListLayerSnapshot): ListLayerObservation {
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

/** Parses `Species:<n>` record ids back to their numeric species ids. */
function numericIds(recordIds: readonly string[]): readonly number[] {
  return recordIds.map((id) => Number(id.replace('Species:', '')));
}

/** Seeds a fresh `Cache` with `_ROOT_` and species 1..3 so list reads always resolve records. */
function createSeededListCache(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: infoSelection,
    parent: ROOT,
    data: infoPayload(),
    variables: { id: 1 },
  });
  for (const id of SPECIES_IDS) {
    cache.storage.set(`Species:${id}`, 'id', id, cache.storage.baseLayer());
    cache.storage.set(`Species:${id}`, 'name', `Species-${id}`, cache.storage.baseLayer());
  }
  return cache;
}

const listLayerSut: TestSut<ListLayerSnapshot, ListLayerEvent> = {
  create() {
    const cache = createSeededListCache();
    const optimisticLayers: CacheLayer[] = [];

    return {
      send(event: ListLayerEvent): void {
        const topLayer = cache.storage.topLayer();
        switch (event.type) {
          case 'WRITE_EMPTY':
            cache.write({
              selection: favoritesSelection,
              parent: ROOT,
              data: { favorites: [] },
              variables: {},
              layer: topLayer,
            });
            return;
          case 'WRITE_POPULATED':
            cache.write({
              selection: favoritesSelection,
              parent: ROOT,
              data: {
                favorites: event.ids.map((id) => speciesPayload({ id, name: `Species-${id}` })),
              },
              variables: {},
              layer: topLayer,
            });
            return;
          case 'INSERT':
            if (!cache.lists.has('FavoriteSpecies')) {
              expect(() => cache.list('FavoriteSpecies')).toThrow(UnknownListError);
              return;
            }
            cache
              .list('FavoriteSpecies')
              .insert(`Species:${event.id}`, event.position, { layer: topLayer });
            return;
          case 'REMOVE':
            if (!cache.lists.has('FavoriteSpecies')) {
              expect(() => cache.list('FavoriteSpecies')).toThrow(UnknownListError);
              return;
            }
            cache.list('FavoriteSpecies').remove(`Species:${event.id}`, { layer: topLayer });
            return;
          case 'TOGGLE':
            if (!cache.lists.has('FavoriteSpecies')) {
              expect(() => cache.list('FavoriteSpecies')).toThrow(UnknownListError);
              return;
            }
            cache.list('FavoriteSpecies').toggle(`Species:${event.id}`, { layer: topLayer });
            return;
          case 'UPSERT':
            if (!cache.lists.has('FavoriteSpecies')) {
              expect(() => cache.list('FavoriteSpecies')).toThrow(UnknownListError);
              return;
            }
            cache
              .list('FavoriteSpecies')
              .upsert(`Species:${event.id}`, event.position, { layer: topLayer });
            return;
          case 'PUSH_LAYER':
            optimisticLayers.push(cache.createLayer(true));
            return;
          case 'RESOLVE_LAYER': {
            const top = optimisticLayers.pop();
            if (top === undefined) {
              throw new Error('RESOLVE_LAYER sent with no open optimistic layer');
            }
            cache.clearLayer(top, { resolve: true });
            return;
          }
          case 'ROLLBACK_LAYER': {
            const top = optimisticLayers.pop();
            if (top === undefined) {
              throw new Error('ROLLBACK_LAYER sent with no open optimistic layer');
            }
            cache.clearLayer(top, { resolve: false });
            return;
          }
          case 'CLEAR_REGISTRATIONS':
            cache.lists.clear();
            return;
        }
      },
      read(): ListLayerObservation {
        const read = cache.read<{ readonly favorites?: readonly { readonly id?: number }[] }>({
          selection: favoritesSelection,
          parent: ROOT,
          variables: {},
        });
        const serialized = cache.serialize();
        const serializedList = serialized.lists['FavoriteSpecies'];
        return {
          registered: cache.lists.has('FavoriteSpecies'),
          layerDepth: cache.storage.layers.length,
          partial: read.partial,
          hasData: read.hasData,
          readIds:
            read.data?.favorites === undefined
              ? null
              : read.data.favorites.map((entry) => Number(entry.id)),
          baseSerializedIds: serializedList === undefined ? null : numericIds(serializedList.ids),
        };
      },
      check(): void {
        if (optimisticLayers.length >= 2) {
          const outer = optimisticLayers[0];
          if (outer !== undefined) {
            expect(() => cache.clearLayer(outer, { resolve: false })).toThrow(/LIFO|topmost/);
          }
        }
        const wire = cache.serialize();
        const restored = new Cache(CONFIG);
        restored.hydrate(wire);
        const wireList = wire.lists['FavoriteSpecies'];
        if (wireList !== undefined) {
          expect(restored.list('FavoriteSpecies').ids()).toEqual(wireList.ids);
        } else {
          expect(restored.lists.has('FavoriteSpecies')).toBe(false);
        }
      },
    };
  },
  projectModel: projectListLayerModel,
};

/** Keeps finite graph traversal compact by keying state on registration, layer depth, and layer emptiness. */
function serializeListLayerState(snapshot: ListLayerSnapshot): string {
  const { context } = snapshot;
  const shape = context.layers
    .map((entry) => (entry === null ? 'n' : entry.length === 0 ? 'e' : 'p'))
    .join(',');
  return `${snapshot.value}|reg=${String(context.registered)}|shape=${shape}`;
}

const CLIENT_KEYS: Readonly<Record<string, readonly string[]>> = {
  Species: ['id'],
  ToggleFavoriteOutput: ['id'],
};

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const idField = (extra: Partial<FieldSpec> = {}): FieldSpec => ({
  type: 'ID',
  modifiers: 'ID!',
  keyRaw: 'id',
  visible: true,
  ...extra,
});

const scalarField = (type: string, keyRaw: string): FieldSpec => ({
  type,
  modifiers: `${type}!`,
  keyRaw,
  visible: true,
});

const clientListsSelection: SubscriptionSelection = {
  fields: {
    favorites: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'favorites',
      visible: true,
      list: { name: 'FavoriteSpecies', connection: false, type: 'Species' },
      selection: {
        fields: {
          __typename: TYPENAME,
          id: idField(),
          name: scalarField('String', 'name'),
          favorite: scalarField('Boolean', 'favorite'),
        },
      },
    },
  },
};

function clientListsArtifact(): Artifact<'query'> {
  return {
    name: 'Lists',
    kind: 'query',
    hash: 'mbt-lists-hash',
    raw: 'query Lists { favorites { id name favorite } }',
    rootType: 'Query',
    selection: clientListsSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
  };
}

function clientCreateArtifact(): Artifact<'mutation'> {
  return {
    name: 'CreateSpecies',
    kind: 'mutation',
    hash: 'mbt-create-hash',
    raw: 'mutation CreateSpecies($name: String!) { createSpecies(name: $name) { id species { id name } } }',
    rootType: 'Mutation',
    optimisticKeys: true,
    selection: {
      fields: {
        createSpecies: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput',
          keyRaw: 'createSpecies(name: $name)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: idField(),
              species: {
                type: 'Species',
                modifiers: 'Species',
                keyRaw: 'species',
                nullable: true,
                visible: true,
                operations: [
                  { action: 'insert', list: 'FavoriteSpecies', position: 'last', target: 'single' },
                ],
                selection: {
                  fields: {
                    __typename: TYPENAME,
                    id: idField({ optimisticKey: true }),
                    name: scalarField('String', 'name'),
                  },
                },
              },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };
}

function clientToggleArtifact(): Artifact<'mutation'> {
  return {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: 'mbt-toggle-hash',
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }',
    rootType: 'Mutation',
    selection: {
      fields: {
        toggleFavorite: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput',
          keyRaw: 'toggleFavorite(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: idField(),
              species: {
                type: 'Species',
                modifiers: 'Species',
                keyRaw: 'species',
                nullable: true,
                visible: true,
                operations: [
                  { action: 'toggle', list: 'FavoriteSpecies', position: 'last', target: 'single' },
                ],
                selection: {
                  fields: {
                    __typename: TYPENAME,
                    id: idField(),
                    favorite: scalarField('Boolean', 'favorite'),
                  },
                },
              },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };
}

interface OptimisticClientContext {
  readonly confirmedIds: readonly string[];
  readonly pendingCreate: { readonly name: string; readonly serverId: number } | null;
  readonly pendingToggleId: string | null;
}

interface OptimisticClientObservation {
  readonly layerDepth: number;
  readonly liveListIds: readonly string[];
  readonly serializedListIds: readonly string[];
  readonly hasOptimisticIdInLiveList: boolean;
  readonly hasOptimisticIdInSerialized: boolean;
}

/** Toggles a record id inside an ordered list, matching `ListManager.toggle`. */
function toggleRecordId(ids: readonly string[], recordId: string): readonly string[] {
  return ids.includes(recordId) ? ids.filter((entry) => entry !== recordId) : [...ids, recordId];
}

const optimisticClientMachine = createMachine({
  id: 'optimisticClient',
  schemas: {
    context: types<OptimisticClientContext>(),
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

type OptimisticClientSnapshot = SnapshotFrom<typeof optimisticClientMachine>;
type OptimisticClientEvent = EventFromLogic<typeof optimisticClientMachine>;

/** Projects the optimistic-client model onto the observable list and layer invariants. */
function projectOptimisticClient(snapshot: OptimisticClientSnapshot): OptimisticClientObservation {
  const { context } = snapshot;
  if (snapshot.matches('createPending')) {
    return {
      layerDepth: 2,
      liveListIds: [...context.confirmedIds, 'Species:@@optimistic:*'],
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInLiveList: true,
      hasOptimisticIdInSerialized: false,
    };
  }
  if (snapshot.matches('createTempDeleted')) {
    return {
      layerDepth: 2,
      liveListIds: context.confirmedIds,
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInLiveList: false,
      hasOptimisticIdInSerialized: false,
    };
  }
  if (snapshot.matches('togglePending') && context.pendingToggleId !== null) {
    return {
      layerDepth: 2,
      liveListIds: toggleRecordId(context.confirmedIds, context.pendingToggleId),
      serializedListIds: context.confirmedIds,
      hasOptimisticIdInLiveList: false,
      hasOptimisticIdInSerialized: false,
    };
  }
  return {
    layerDepth: 1,
    liveListIds: context.confirmedIds,
    serializedListIds: context.confirmedIds,
    hasOptimisticIdInLiveList: false,
    hasOptimisticIdInSerialized: false,
  };
}

/** Normalizes any generated `Species:@@optimistic:<n>` id to `Species:@@optimistic:*` for comparison. */
function normalizeOptimisticIds(ids: readonly string[]): readonly string[] {
  return ids.map((id) => (id.startsWith('Species:@@optimistic:') ? 'Species:@@optimistic:*' : id));
}

type PendingMutation =
  | {
      readonly kind: 'create';
      readonly phase: 'active' | 'tempDeleted';
      readonly promise: Promise<unknown>;
      readonly controller: AbortController;
      readonly name: string;
      readonly serverId: number;
    }
  | {
      readonly kind: 'toggle';
      readonly promise: Promise<unknown>;
      readonly controller: AbortController;
      readonly toggleId: number;
    };

const optimisticClientSut: TestSut<OptimisticClientSnapshot, OptimisticClientEvent> = {
  async create() {
    resetOptimisticIds();
    const mock: MockTransport = createMockTransport();
    const client: Client = createClient({
      fetch: mock.fetch,
      keys: CLIENT_KEYS,
      defaultKeys: ['id'],
    });
    mock.respond('Lists', {
      data: {
        favorites: [
          { __typename: 'Species', id: 1, name: 'Bulbasaur', favorite: true },
          { __typename: 'Species', id: 2, name: 'Ivysaur', favorite: true },
        ],
      },
    });
    await client.query(clientListsArtifact(), { variables: {} });
    await flush();

    let inFlight: PendingMutation | null = null;

    return {
      async send(event: OptimisticClientEvent): Promise<void> {
        switch (event.type) {
          case 'START_CREATE': {
            if (inFlight !== null) {
              throw new Error(`START_CREATE sent while ${inFlight.kind} mutation is in flight`);
            }
            const controller = new AbortController();
            const promise = client.mutate(clientCreateArtifact(), {
              variables: { name: event.name },
              signal: controller.signal,
              optimistic: {
                createSpecies: {
                  __typename: 'ToggleFavoriteOutput',
                  id: 'p1',
                  species: { __typename: 'Species', name: event.name },
                },
              },
            });
            inFlight = {
              kind: 'create',
              phase: 'active',
              promise,
              controller,
              name: event.name,
              serverId: event.serverId,
            };
            await flush();
            return;
          }
          case 'START_TOGGLE': {
            if (inFlight !== null) {
              throw new Error(`START_TOGGLE sent while ${inFlight.kind} mutation is in flight`);
            }
            const controller = new AbortController();
            const current = client.cache.lists
              .ids('FavoriteSpecies')
              .includes(`Species:${event.id}`);
            const promise = client.mutate(clientToggleArtifact(), {
              variables: { id: event.id },
              signal: controller.signal,
              optimistic: {
                toggleFavorite: {
                  __typename: 'ToggleFavoriteOutput',
                  id: 't1',
                  species: { __typename: 'Species', id: event.id, favorite: !current },
                },
              },
            });
            inFlight = {
              kind: 'toggle',
              promise,
              controller,
              toggleId: event.id,
            };
            await flush();
            return;
          }
          case 'DELETE_TEMP': {
            if (inFlight?.kind !== 'create' || inFlight.phase !== 'active') {
              throw new Error('DELETE_TEMP sent without an active optimistic create');
            }
            const temporary = client.cache.lists
              .ids('FavoriteSpecies')
              .find((id) => id.startsWith('Species:@@optimistic:'));
            if (temporary === undefined) {
              throw new Error('expected an optimistic temporary id in FavoriteSpecies');
            }
            client.cache.delete(temporary, { layer: client.cache.storage.topLayer() });
            inFlight = { ...inFlight, phase: 'tempDeleted' };
            return;
          }
          case 'SERVER_CONFIRM': {
            if (inFlight === null) {
              throw new Error('SERVER_CONFIRM sent with no in-flight mutation');
            }
            const current = inFlight;
            inFlight = null;
            if (current.kind === 'create') {
              const originalWarn = console.warn;
              if (current.phase === 'tempDeleted') {
                console.warn = () => undefined;
              }
              try {
                mock.respond('CreateSpecies', {
                  data: {
                    createSpecies: {
                      __typename: 'ToggleFavoriteOutput',
                      id: 'p1',
                      species: {
                        __typename: 'Species',
                        id: current.serverId,
                        name: current.name,
                      },
                    },
                  },
                });
                await current.promise;
                await flush();
              } finally {
                console.warn = originalWarn;
              }
              return;
            }
            mock.respond('ToggleFavorite', {
              data: {
                toggleFavorite: {
                  __typename: 'ToggleFavoriteOutput',
                  id: 't1',
                  species: { __typename: 'Species', id: current.toggleId, favorite: true },
                },
              },
            });
            await current.promise;
            await flush();
            return;
          }
          case 'SERVER_FAIL': {
            if (inFlight === null) {
              throw new Error('SERVER_FAIL sent with no in-flight mutation');
            }
            const current = inFlight;
            inFlight = null;
            mock.respond(current.kind === 'create' ? 'CreateSpecies' : 'ToggleFavorite', {
              fail: 'network',
            });
            await expect(current.promise).rejects.toBeInstanceOf(NetworkError);
            await flush();
            return;
          }
          case 'ABORT': {
            if (inFlight === null) {
              throw new Error('ABORT sent with no in-flight mutation');
            }
            const current = inFlight;
            inFlight = null;
            current.controller.abort();
            await expect(current.promise).rejects.toMatchObject({ name: 'AbortError' });
            await flush();
            return;
          }
          case 'FLUSH_CACHE':
            client.flushNow();
            return;
        }
      },
      read(): OptimisticClientObservation {
        const liveIds = client.cache.lists.ids('FavoriteSpecies');
        const serialized = client.serialize();
        const serializedListIds = serialized.lists['FavoriteSpecies']?.ids ?? [];
        return {
          layerDepth: client.cache.storage.layers.length,
          liveListIds: normalizeOptimisticIds(liveIds),
          serializedListIds,
          hasOptimisticIdInLiveList: liveIds.some((id) => id.includes('@@optimistic:')),
          hasOptimisticIdInSerialized: JSON.stringify(serialized).includes('@@optimistic:'),
        };
      },
      dispose(): void {
        if (inFlight !== null) {
          inFlight.controller.abort();
          void inFlight.promise.catch(() => undefined);
          inFlight = null;
        }
        client.dispose();
      },
    };
  },
  projectModel: projectOptimisticClient,
};

/** Collapses confirmed record ids to state + toggle parity for compact `testPaths()` traversal. */
function serializeOptimisticClientState(snapshot: OptimisticClientSnapshot): string {
  return `${snapshot.value}|n=${snapshot.context.confirmedIds.length}`;
}

describe('runtime @list three-state and optimistic-layer model-based testing', () => {
  it('achieves 100% state and transition coverage over @list states and layer stack', async () => {
    const { coverage, results } = await testPaths(listLayerMachine, {
      pathGenerator: 'edges',
      events: {
        WRITE_POPULATED: { generate: fc.constant({ ids: [1, 2] }) },
        INSERT: { generate: fc.constant({ id: 3, position: 'last' as const }) },
        REMOVE: { generate: fc.constant({ id: 1 }) },
        TOGGLE: { generate: fc.constant({ id: 2 }) },
        UPSERT: { generate: fc.constant({ id: 3, position: 'first' as const }) },
      },
      samples: 1,
      serializeState: serializeListLayerState,
      sut: listLayerSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('covers list-state rollbacks, resolves, and registration clears', async () => {
    const { results } = await testPaths(listLayerMachine, {
      events: {
        WRITE_POPULATED: { generate: fc.constant({ ids: [1] }) },
        INSERT: { generate: fc.constant({ id: 2, position: 'last' as const }) },
        REMOVE: { generate: fc.constant({ id: 1 }) },
        TOGGLE: { generate: fc.constant({ id: 1 }) },
        UPSERT: { generate: fc.constant({ id: 2, position: 'first' as const }) },
      },
      samples: 1,
      serializeState: serializeListLayerState,
      cover: {
        requirements: {
          'populated list emptied locally stays presentEmpty': [
            ({ event }) => event.type === 'WRITE_POPULATED',
            ({ event }) => event.type === 'REMOVE',
          ],
          'optimistic insert rolls back cleanly without leaking into serialized base': [
            ({ event }) => event.type === 'WRITE_EMPTY',
            ({ event }) => event.type === 'PUSH_LAYER',
            ({ event }) => event.type === 'INSERT',
            ({ event }) => event.type === 'ROLLBACK_LAYER',
          ],
          'optimistic insert resolves into base layer': [
            ({ event }) => event.type === 'WRITE_EMPTY',
            ({ event }) => event.type === 'PUSH_LAYER',
            ({ event }) => event.type === 'INSERT',
            ({ event }) => event.type === 'RESOLVE_LAYER',
          ],
          'cleared registration keeps written membership readable': [
            ({ event }) => event.type === 'WRITE_POPULATED',
            ({ event }) => event.type === 'CLEAR_REGISTRATIONS',
          ],
        },
      },
      sut: listLayerSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('rejects unregistered list ops and repeated registration clears without mutating cache state', async () => {
    const { results } = await testPaths(listLayerMachine, {
      events: {
        WRITE_POPULATED: { generate: fc.constant({ ids: [1] }) },
        INSERT: { generate: fc.constant({ id: 2, position: 'last' as const }) },
        REMOVE: { generate: fc.constant({ id: 1 }) },
        TOGGLE: { generate: fc.constant({ id: 1 }) },
        UPSERT: { generate: fc.constant({ id: 2, position: 'first' as const }) },
      },
      samples: 1,
      serializeState: serializeListLayerState,
      checkUnhandled: {
        INSERT: true,
        REMOVE: true,
        TOGGLE: true,
        UPSERT: true,
        CLEAR_REGISTRATIONS: true,
      },
      sut: listLayerSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('preserves @list and base-only serialization invariants across random layer sequences', async () => {
    await propertyTest(listLayerMachine, {
      seed: 20261218,
      numRuns: 60,
      maxCommands: 20,
      events: {
        WRITE_EMPTY: fc.constant({}),
        WRITE_POPULATED: fc.record({
          ids: fc.constantFrom([1], [2], [1, 2], [2, 3], [1, 2, 3]),
        }),
        INSERT: fc.record({
          id: fc.constantFrom(1, 2, 3),
          position: fc.constantFrom('first' as const, 'last' as const),
        }),
        REMOVE: fc.record({ id: fc.constantFrom(1, 2, 3) }),
        TOGGLE: fc.record({ id: fc.constantFrom(1, 2, 3) }),
        UPSERT: fc.record({
          id: fc.constantFrom(1, 2, 3),
          position: fc.constantFrom('first' as const, 'last' as const),
        }),
        PUSH_LAYER: { generate: fc.constant({}), offModel: 'unsendable' },
        RESOLVE_LAYER: { generate: fc.constant({}), offModel: 'unsendable' },
        ROLLBACK_LAYER: { generate: fc.constant({}), offModel: 'unsendable' },
        CLEAR_REGISTRATIONS: fc.constant({}),
      },
      sut: listLayerSut,
      invariant: ({ snapshot }) => {
        expect(snapshot.context.layers.length).toBeGreaterThanOrEqual(1);
        expect(snapshot.context.layers.length).toBeLessThanOrEqual(MAX_LAYERS);
      },
    });
  });
});

describe('runtime optimistic mutation and @optimisticKey model-based testing', () => {
  it('achieves 100% state and transition coverage over optimistic create and toggle lifecycles', async () => {
    const { coverage, results } = await testPaths(optimisticClientMachine, {
      pathGenerator: 'edges',
      events: {
        START_CREATE: { generate: fc.constant({ name: 'Charmander', serverId: 42 }) },
        START_TOGGLE: { generate: fc.constant({ id: 1 }) },
      },
      samples: 1,
      serializeState: serializeOptimisticClientState,
      sut: optimisticClientSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('covers @optimisticKey remap, deleted-temp remap, rollback, and abort scenarios', async () => {
    const { results } = await testPaths(optimisticClientMachine, {
      events: {
        START_CREATE: { generate: fc.constant({ name: 'Charmander', serverId: 42 }) },
        START_TOGGLE: { generate: fc.constant({ id: 2 }) },
      },
      samples: 1,
      serializeState: serializeOptimisticClientState,
      cover: {
        requirements: {
          'optimistic create remaps temporary key on server confirm': [
            ({ event }) => event.type === 'START_CREATE',
            ({ event }) => event.type === 'SERVER_CONFIRM',
          ],
          'optimistic create cleans up temporary key on network failure': [
            ({ event }) => event.type === 'START_CREATE',
            ({ event }) => event.type === 'SERVER_FAIL',
          ],
          'optimistic create cleans up temporary key on abort': [
            ({ event }) => event.type === 'START_CREATE',
            ({ event }) => event.type === 'ABORT',
          ],
          'deleted temporary record remaps cleanly without dangling optimistic id': [
            ({ event }) => event.type === 'START_CREATE',
            ({ event }) => event.type === 'DELETE_TEMP',
            ({ event }) => event.type === 'SERVER_CONFIRM',
          ],
          'optimistic toggle rolls back on abort': [
            ({ event }) => event.type === 'START_TOGGLE',
            ({ event }) => event.type === 'ABORT',
          ],
        },
      },
      sut: optimisticClientSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('keeps client.flushNow() a no-op across all optimistic mutation states', async () => {
    const { results } = await testPaths(optimisticClientMachine, {
      events: {
        START_CREATE: { generate: fc.constant({ name: 'Charmander', serverId: 42 }) },
        START_TOGGLE: { generate: fc.constant({ id: 1 }) },
      },
      samples: 1,
      serializeState: serializeOptimisticClientState,
      checkUnhandled: {
        FLUSH_CACHE: true,
      },
      sut: optimisticClientSut,
    });

    expect(results.length).toBeGreaterThan(0);
    expect(results.every((entry) => entry.passed)).toBe(true);
  });

  it('never leaks @@optimistic: ids into serialized cache across random mutation sequences', async () => {
    await propertyTest(optimisticClientMachine, {
      seed: 20261219,
      numRuns: 50,
      maxCommands: 16,
      events: {
        START_CREATE: {
          generate: fc.record({
            name: fc.constantFrom('Charmander', 'Squirtle', 'Pikachu', 'Eevee'),
            serverId: fc.constantFrom(40, 41, 42, 43, 44),
          }),
          offModel: 'unsendable',
        },
        START_TOGGLE: {
          generate: fc.record({ id: fc.constantFrom(1, 2, 3) }),
          offModel: 'unsendable',
        },
        DELETE_TEMP: { generate: fc.constant({}), offModel: 'unsendable' },
        SERVER_CONFIRM: { generate: fc.constant({}), offModel: 'unsendable' },
        SERVER_FAIL: { generate: fc.constant({}), offModel: 'unsendable' },
        ABORT: { generate: fc.constant({}), offModel: 'unsendable' },
        FLUSH_CACHE: fc.constant({}),
      },
      sut: optimisticClientSut,
      invariant: ({ snapshot }) => {
        const idle = snapshot.matches('idle');
        expect(
          !idle ||
            (snapshot.context.pendingCreate === null && snapshot.context.pendingToggleId === null),
        ).toBe(true);
      },
    });
  });
});
