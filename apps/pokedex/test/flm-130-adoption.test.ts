/**
 * Pokédex adoption of FLM-130:
 * - `MemberMovesStation` owns `MemberChampionsLearnset` with `@defer(label: "champions")` and
 *   streams the Champions learnset independently of the initial `MemberLoadout` payload.
 * - `PartyBoard` (`@partial`) paints device-stored teams immediately while `!isComplete(data)`
 *   drives `TeamRecords` hydration.
 */
import type { IncrementalPatch, TransportFn } from '@flamme-graphql/runtime';
import { graphql } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSchema } from '../server/schema.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { storeParty } from './helpers/teams.js';

const schema = createSchema();
const apps: MountedApp[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function createPatchQueue(): {
  readonly patches: AsyncIterable<IncrementalPatch>;
  push(patch: IncrementalPatch): void;
  close(): void;
} {
  const buffered: IncrementalPatch[] = [];
  let waiting: ((result: IteratorResult<IncrementalPatch>) => void) | null = null;
  let closed = false;
  return {
    patches: {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const head = buffered.shift();
            if (head !== undefined) return Promise.resolve({ value: head, done: false });
            if (closed) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve) => {
              waiting = resolve;
            });
          },
        };
      },
    },
    push(patch) {
      if (waiting !== null) {
        const resolve = waiting;
        waiting = null;
        resolve({ value: patch, done: false });
      } else {
        buffered.push(patch);
      }
    },
    close() {
      closed = true;
      if (waiting !== null) {
        const resolve = waiting;
        waiting = null;
        resolve({ value: undefined, done: true });
      }
    },
  };
}

function stubObserver(): void {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
}

describe('Pokédex FLM-130 adoption', () => {
  it('streams MemberChampionsLearnset via fragment @defer while rendering Training immediately', async () => {
    stubObserver();
    storeParty(1);
    let loadoutQueue: ReturnType<typeof createPatchQueue> | null = null;
    let loadoutAttempt = 0;

    const transport: TransportFn = async (request) => {
      if (request.operationName === 'MemberLoadout') {
        loadoutAttempt += 1;
        loadoutQueue = createPatchQueue();
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              name: 'Bulbasaur',
              types: ['Grass', 'Poison'],
              base_stats: {
                hp: 45,
                attack: 49,
                defense: 49,
                special_attack: 65,
                special_defense: 65,
                speed: 45,
              },
              abilities: [
                {
                  isHidden: false,
                  slot: 1,
                  ability: {
                    __typename: 'Ability',
                    slug: 'overgrow',
                    name: 'Overgrow',
                    shortEffect: 'Powers up Grass-type moves.',
                  },
                },
              ],
            },
          },
          hasNext: true,
          patches: loadoutQueue.patches,
        };
      }
      const { data, errors } = await graphql({
        schema,
        source: request.query,
        variableValues: request.variables,
      });
      if (errors?.[0]) throw errors[0];
      return { data: data ?? null };
    };

    const app = await mountApp({ path: '/party?sheet=loadout-1', restore: true, transport });
    apps.push(app);

    await waitFor(
      () => app.wrapper.find('.abilities button').exists(),
      app.client,
      'Training abilities rendered before deferred learnset arrives',
    );
    expect(app.wrapper.find('.abilities').text()).toContain('Overgrow');
    expect(app.wrapper.find('.learnset-window').attributes('aria-busy')).toBe('true');
    expect(app.wrapper.find('.learnset-window').text()).toContain('Loading learnset…');
    expect(app.wrapper.find('.sheet-actions').text()).not.toContain('0 found');

    loadoutQueue!.push({
      path: ['species'],
      label: 'champions',
      failed: true,
      errors: [{ message: 'Champions service offline', path: ['species', 'champions'] }],
      hasNext: false,
    });
    loadoutQueue!.close();

    await waitFor(
      () => app.wrapper.find('.learnset-window [role="alert"]').exists(),
      app.client,
      'deferred failure fallback',
    );
    expect(app.wrapper.find('.learnset-window').text()).toContain('Learnset unavailable.');

    await app.wrapper.find('.learnset-window [role="alert"] button').trigger('click');
    await waitFor(() => loadoutAttempt === 2, app.client, 'retry request');

    loadoutQueue!.push({
      path: ['species'],
      label: 'champions',
      data: {
        champions: {
          status: 'Ready',
          moves: [
            {
              __typename: 'Move',
              slug: 'vine-whip',
              name: 'Vine Whip',
              type: 'Grass',
              damageClass: 'Physical',
              power: 45,
              accuracy: 100,
              pp: 25,
            },
          ],
          megaStones: [],
        },
      },
      hasNext: false,
    });
    loadoutQueue!.close();

    await waitFor(
      () => app.wrapper.find('.move-choice').exists(),
      app.client,
      'deferred Champions moves rendered',
    );
    expect(app.wrapper.find('.learnset-window').attributes('aria-busy')).toBe('false');
    expect(app.wrapper.find('.move-choice').text()).toContain('Vine Whip');
    expect(app.wrapper.find('.sheet-actions').text()).toContain('1 found');
  });

  it('paints @partial PartyBoard immediately from device storage while TeamRecords hydrates', async () => {
    stubObserver();
    storeParty(1);
    let releaseTeamRecords!: () => void;
    const teamRecordsGate = new Promise<void>((resolve) => {
      releaseTeamRecords = resolve;
    });
    let teamRecordsCalls = 0;

    const transport: TransportFn = async (request) => {
      if (request.operationName === 'MemberLoadout') await teamRecordsGate;
      if (request.operationName === 'TeamRecords') {
        teamRecordsCalls += 1;
        await teamRecordsGate;
      }
      const { data, errors } = await graphql({
        schema,
        source: request.query,
        variableValues: request.variables,
      });
      if (errors?.[0]) throw errors[0];
      return { data: data ?? null };
    };

    const app = await mountApp({ path: '/party', restore: true, transport });
    apps.push(app);

    await waitFor(
      () => app.wrapper.find('[aria-label="Replace #0001"]').exists(),
      app.client,
      'partial PartyBoard renders device-stored slot before TeamRecords resolves',
    );
    expect(teamRecordsCalls).toBe(1);
    expect(app.wrapper.find('.roster .choose').attributes('aria-label')).toBe('Replace #0001');
    expect(app.wrapper.find('.roster').attributes('aria-busy')).toBe('true');
    expect(app.wrapper.find('.sync').text()).toContain('Loading team details');

    releaseTeamRecords();
    await waitFor(
      () => app.wrapper.find('[aria-label="Replace Bulbasaur"]').exists(),
      app.client,
      'PartyBoard completes with species name once TeamRecords resolves',
    );
    expect(app.wrapper.find('.roster').attributes('aria-busy')).toBe('false');
    expect(app.wrapper.find('.sync').text()).not.toContain('Loading team details');
  });
});
