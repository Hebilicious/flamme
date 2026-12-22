/**
 * Tests for the lazy in-browser offline GraphQL engine and the offline transport fallback.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransportRequest } from '@flamme-graphql/runtime';

import { createTransport, warmOfflineEngine } from '../src/client.js';
import { executeOfflineGraphQL, initOfflineEngine } from '../src/offline-graphql.js';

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
