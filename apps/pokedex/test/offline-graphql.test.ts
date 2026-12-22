/**
 * Tests for the lazy in-browser offline GraphQL engine, offline transport fallback, and Multi-Team
 * Battle Box store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransportRequest } from '@flamme-graphql/runtime';

import { createTransport, warmOfflineEngine } from '../src/client.js';
import { executeOfflineGraphQL, initOfflineEngine } from '../src/offline-graphql.js';
import {
  MAX_TEAMS,
  createBattleTeam,
  deleteBattleTeam,
  duplicateBattleTeam,
  renameBattleTeam,
  resetPartyStore,
  selectBattleTeam,
  setMemberAbility,
  setMemberMoves,
  setMemberAlignment,
  setMemberItem,
  setMemberPoints,
  toggleMemberMove,
  usePartyStore,
} from '../src/party-store.js';

function makeQueryRequest(
  operationName: string,
  query: string,
  variables: Record<string, unknown> = {},
): TransportRequest {
  return {
    operationName,
    hash: 'offline-test',
    query,
    variables,
    artifact: {
      name: operationName,
      kind: 'query',
      rootType: 'Query',
      hash: 'offline-test',
      raw: query,
      selection: { fields: {} },
      stripVariables: [],
      pluginData: {},
    },
  };
}

describe('offline GraphQL engine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves any unvisited species, moves, abilities, and type chart locally', async () => {
    initOfflineEngine();
    await warmOfflineEngine();
    const res = await executeOfflineGraphQL(
      makeQueryRequest(
        'OfflineLucario',
        `query OfflineLucario($id: Int!) {
          species(id: $id) {
            id
            name
            sprites { frontShiny backShiny }
            moves(generation: 9, first: 3) {
              edges {
                node {
                  games
                  gameCodes
                  move { slug name }
                }
              }
            }
          }
          move(slug: "aura-sphere") { slug name power }
          ability(slug: "steadfast") { slug name }
        }`,
        { id: 448 },
      ),
    );
    expect(res.errors).toBeUndefined();
    expect(res.data).toMatchObject({
      species: {
        id: 448,
        name: 'Lucario',
        sprites: {
          frontShiny: expect.stringContaining('/shiny/448.png'),
          backShiny: expect.stringContaining('/back/shiny/448.png'),
        },
      },
      move: { slug: 'aura-sphere', name: 'Aura Sphere', power: 80 },
      ability: { slug: 'steadfast', name: 'Steadfast' },
    });
  });

  it('surfaces GraphQL errors for invalid species IDs offline', async () => {
    const res = await executeOfflineGraphQL(
      makeQueryRequest('MissingSpecies', 'query MissingSpecies { species(id: 99999) { id } }'),
    );
    expect(res.errors?.[0]?.message).toContain('99999');
  });

  it('falls back to the offline engine when offline or when fetch fails with a network error', async () => {
    const offlineTransport = createTransport('/graphql', { offlineFallback: true });
    const req = makeQueryRequest(
      'OfflinePikachu',
      'query OfflinePikachu { species(id: 25) { id name } }',
    );

    const signal = new AbortController().signal;
    const onlineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const offlineRes = await offlineTransport(req, signal);
    expect(offlineRes).toMatchObject({ data: { species: { id: 25, name: 'Pikachu' } } });
    onlineSpy.mockRestore();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));
    const fallbackRes = await offlineTransport(req, signal);
    expect(fallbackRes).toMatchObject({ data: { species: { id: 25, name: 'Pikachu' } } });
    fetchSpy.mockRestore();
  });
});

describe('multi-team battle box store', () => {
  beforeEach(() => {
    localStorage.clear();
    resetPartyStore();
  });

  it('supports multiple named teams and per-member Champions loadouts', () => {
    const store = usePartyStore();
    expect(store.teams.value).toHaveLength(1);
    store.setParty([6, 25]);
    expect(store.partyIds.value).toEqual([6, 25]);

    expect(toggleMemberMove(999, 'tackle')).toBe(false);
    expect(toggleMemberMove(6, 'flamethrower')).toBe(true);
    expect(toggleMemberMove(6, 'air-slash')).toBe(true);
    expect(toggleMemberMove(6, 'solar-beam')).toBe(true);
    expect(toggleMemberMove(6, 'roost')).toBe(true);
    expect(toggleMemberMove(6, 'dragon-pulse')).toBe(false);
    expect(store.memberOf(6)?.moves).toEqual(['flamethrower', 'air-slash', 'solar-beam', 'roost']);

    expect(toggleMemberMove(6, 'roost')).toBe(false);
    setMemberMoves(6, ['heat-wave', 'air-slash', 'heat-wave', 'roost', 'protect', 'solar-beam']);
    setMemberAbility(6, 'solar-power');
    setMemberItem(6, 'charizardite-y');
    setMemberAlignment(6, 'Modest');
    setMemberPoints(6, 'special-attack', 40);
    setMemberPoints(6, 'speed', 32);
    setMemberPoints(6, 'hp', 9);
    expect(store.memberOf(6)).toEqual({
      id: 6,
      moves: ['heat-wave', 'air-slash', 'roost', 'protect'],
      ability: 'solar-power',
      item: 'charizardite-y',
      alignment: 'Modest',
      points: [2, 0, 0, 32, 0, 32],
    });
    setMemberAlignment(6, 'Made up');
    expect(store.memberOf(6)?.alignment).toBeNull();

    const team2 = createBattleTeam('Rain Core');
    expect(team2?.name).toBe('Rain Core');
    expect(store.partyIds.value).toEqual([]);
    store.setParty([9, 130]);

    const copy = duplicateBattleTeam(team2!.id);
    expect(copy?.members.map((m) => m.id)).toEqual([9, 130]);
    expect(duplicateBattleTeam('missing-team')).toBeNull();
    renameBattleTeam(copy!.id, '   ');
    expect(store.activeTeam.value.name).toBe('Rain Core Copy');
    renameBattleTeam(copy!.id, 'VGC Rain');
    expect(store.activeTeam.value.name).toBe('VGC Rain');

    selectBattleTeam('missing-team');
    expect(store.activeTeam.value.name).toBe('VGC Rain');
    selectBattleTeam('team-1');
    expect(store.partyIds.value).toEqual([6, 25]);
    expect(store.memberOf(6)?.ability).toBe('solar-power');

    expect(deleteBattleTeam('missing-team')).toBe(false);
    expect(deleteBattleTeam(copy!.id)).toBe(true);
    expect(deleteBattleTeam(team2!.id)).toBe(true);
    expect(deleteBattleTeam('team-1')).toBe(false);

    while (store.teams.value.length < MAX_TEAMS) {
      expect(createBattleTeam()).not.toBeNull();
    }
    expect(createBattleTeam('Overflow')).toBeNull();
    expect(duplicateBattleTeam('team-1')).toBeNull();
  });

  it('restores saved v2 teams while sanitizing corrupt entries on fresh boot', async () => {
    localStorage.setItem(
      'flamme.pokedex.teams.v2',
      JSON.stringify({
        activeTeamId: 'custom-2',
        teams: [
          null,
          {
            id: '',
            name: '',
            members: [
              0,
              'bad',
              6,
              6,
              {
                id: 25,
                moves: [
                  'thunderbolt',
                  'thunderbolt',
                  'volt-switch',
                  'grass-knot',
                  'protect',
                  'fake-out',
                ],
                ability: ' static ',
                teraType: ' Electric ',
                item: 'light-ball',
                alignment: 'Timid',
                points: [99, -4, 'x', 32, 20, 32],
              },
              { id: 99999, moves: [] },
            ],
          },
          { id: 'custom-2', name: 'Trick Room', members: [{ id: 143, moves: ['body-slam'] }] },
        ],
      }),
    );
    vi.resetModules();
    const { usePartyStore: loadStore } = await import('../src/party-store.js');
    const loaded = loadStore();
    expect(loaded.teams.value).toHaveLength(2);
    expect(loaded.activeTeam.value.name).toBe('Trick Room');
    expect(loaded.teams.value[0]?.members).toEqual([
      { id: 6, moves: [], ability: null, item: null, alignment: null, points: [0, 0, 0, 0, 0, 0] },
      {
        id: 25,
        moves: ['thunderbolt', 'volt-switch', 'grass-knot', 'protect'],
        ability: 'static',
        item: 'light-ball',
        alignment: 'Timid',
        points: [32, 0, 0, 32, 2, 0],
      },
    ]);
  });
});
