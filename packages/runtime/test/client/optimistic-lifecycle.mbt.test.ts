/**
 * Model-based tests for client optimistic mutations and `@optimisticKey` remapping, rollback, and
 * abort lifecycles (§7.14) against the real `createClient` and `createMockTransport`.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertTestCoverage, propertyTest, testPaths, type TestSut } from '@xstate/test';

import {
  NetworkError,
  createClient,
  type Artifact,
  type Client,
  type FieldSpec,
} from '../../src/index.js';
import { resetOptimisticIds } from '../../src/optimistic.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  KEYS,
  favoritesArtifact,
  favoritesPayload,
  toggleFavoriteArtifact,
  togglePayload,
} from './fixture.js';
import {
  optimisticLifecycleModel,
  projectOptimisticLifecycle,
  serializeOptimisticLifecycleState,
  type OptimisticLifecycleEvent,
  type OptimisticLifecycleObservation,
  type OptimisticLifecycleSnapshot,
} from './optimistic-lifecycle.model.js';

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

function createSpeciesArtifact(): Artifact<'mutation'> {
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
          type: 'CreateSpeciesPayload',
          modifiers: 'CreateSpeciesPayload',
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

const optimisticLifecycleSut: TestSut<OptimisticLifecycleSnapshot, OptimisticLifecycleEvent> = {
  async create() {
    resetOptimisticIds();
    const mock: MockTransport = createMockTransport();
    const client: Client = createClient({
      fetch: mock.fetch,
      keys: KEYS,
      defaultKeys: DEFAULT_KEYS,
    });
    mock.respond('Favorites', { data: favoritesPayload([1, 2]) });
    await client.query(favoritesArtifact(), { variables: {} });
    await flush();

    let inFlight: PendingMutation | null = null;

    return {
      async send(event: OptimisticLifecycleEvent): Promise<void> {
        switch (event.type) {
          case 'START_CREATE': {
            if (inFlight !== null) {
              throw new Error(`START_CREATE sent while ${inFlight.kind} mutation is in flight`);
            }
            const controller = new AbortController();
            const promise = client.mutate(createSpeciesArtifact(), {
              variables: { name: event.name },
              signal: controller.signal,
              optimistic: {
                createSpecies: {
                  __typename: 'CreateSpeciesPayload',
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
            const promise = client.mutate(toggleFavoriteArtifact(), {
              variables: { id: event.id },
              signal: controller.signal,
              optimistic: togglePayload(event.id, !current),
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
                      __typename: 'CreateSpeciesPayload',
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
            mock.respond('ToggleFavorite', { data: togglePayload(current.toggleId, true) });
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
      read(): OptimisticLifecycleObservation {
        const liveIds = client.cache.lists.ids('FavoriteSpecies');
        const serialized = client.serialize();
        const serializedListIds = serialized.lists['FavoriteSpecies']?.ids ?? [];
        return {
          layerDepth: client.cache.storage.layers.length,
          liveListIds: normalizeOptimisticIds(liveIds),
          serializedListIds,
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
  projectModel: projectOptimisticLifecycle,
};

describe('runtime optimistic mutation and @optimisticKey lifecycle model', () => {
  it('achieves 100% state and transition coverage and keeps flushNow() a no-op', async () => {
    const { coverage, results } = await testPaths(optimisticLifecycleModel, {
      events: {
        START_CREATE: { generate: fc.constant({ name: 'Charmander', serverId: 42 }) },
        START_TOGGLE: { generate: fc.constant({ id: 1 }) },
      },
      samples: 1,
      serializeState: serializeOptimisticLifecycleState,
      checkUnhandled: {
        FLUSH_CACHE: true,
      },
      sut: optimisticLifecycleSut,
    });

    assertTestCoverage(coverage, { stateNodes: 1, transitions: 1 });
    expect(results.length).toBeGreaterThan(0);
  });

  it('never leaks @@optimistic: ids into serialized cache across random mutation sequences', async () => {
    const { coverage } = await propertyTest(optimisticLifecycleModel, {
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
      sut: optimisticLifecycleSut,
    });

    expect(coverage.states.covered.length).toBeGreaterThan(0);
  });
});
