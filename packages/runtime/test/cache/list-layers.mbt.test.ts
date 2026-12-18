/**
 * Model-based tests for `@list` three-state membership (§6.7), LIFO optimistic cache layers
 * (§6.2), and base-only serialization/hydration (§6.10 rule 6) against the real `Cache`.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertTestCoverage, propertyTest, testPaths, type TestSut } from '@xstate/test';

import { Cache, UnknownListError, type CacheLayer, type ListHandle } from '../../src/index.js';
import {
  CONFIG,
  ROOT,
  favoritesSelection,
  infoPayload,
  infoSelection,
  speciesPayload,
} from './fixture.js';
import {
  listLayersModel,
  projectListLayers,
  serializeListLayersState,
  type ListLayersEvent,
  type ListLayersObservation,
  type ListLayersSnapshot,
} from './list-layers.model.js';

const SPECIES_IDS = [1, 2, 3] as const;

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

const listLayersSut: TestSut<ListLayersSnapshot, ListLayersEvent> = {
  create() {
    const cache = createSeededListCache();
    const optimisticLayers: CacheLayer[] = [];

    const withRegisteredList = (apply: (list: ListHandle) => void): void => {
      if (!cache.lists.has('FavoriteSpecies')) {
        expect(() => cache.list('FavoriteSpecies')).toThrow(UnknownListError);
        return;
      }
      apply(cache.list('FavoriteSpecies'));
    };

    return {
      send(event: ListLayersEvent): void {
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
            withRegisteredList((list) =>
              list.insert(`Species:${event.id}`, event.position, { layer: topLayer }),
            );
            return;
          case 'REMOVE':
            withRegisteredList((list) => list.remove(`Species:${event.id}`, { layer: topLayer }));
            return;
          case 'TOGGLE':
            withRegisteredList((list) => list.toggle(`Species:${event.id}`, { layer: topLayer }));
            return;
          case 'UPSERT':
            withRegisteredList((list) =>
              list.upsert(`Species:${event.id}`, event.position, { layer: topLayer }),
            );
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
      read(): ListLayersObservation {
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
  projectModel: projectListLayers,
};

describe('runtime @list three-state and optimistic-layer model', () => {
  it('achieves 100% state and transition coverage and rejects unregistered list ops', async () => {
    const { coverage, results } = await testPaths(listLayersModel, {
      events: {
        WRITE_POPULATED: { generate: fc.constant({ ids: [1] }) },
        INSERT: { generate: fc.constant({ id: 2, position: 'last' as const }) },
        REMOVE: { generate: fc.constant({ id: 1 }) },
        TOGGLE: { generate: fc.constant({ id: 1 }) },
        UPSERT: { generate: fc.constant({ id: 2, position: 'first' as const }) },
      },
      samples: 1,
      serializeState: serializeListLayersState,
      checkUnhandled: {
        INSERT: true,
        REMOVE: true,
        TOGGLE: true,
        UPSERT: true,
        CLEAR_REGISTRATIONS: true,
      },
      sut: listLayersSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
  });

  it('preserves @list and base-only serialization invariants across random layer sequences', async () => {
    const { coverage } = await propertyTest(listLayersModel, {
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
      sut: listLayersSut,
    });

    expect(coverage.states.covered.length).toBeGreaterThan(0);
  });
});
