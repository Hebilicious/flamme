/**
 * The mutation list operations of §6.7/§7.4 — the reviewer's `attacks/mutations/mutations.test.ts`
 * scenarios that touch list membership.
 *
 *   M2  an optimistic list operation is dropped when the list's own query has not resolved yet
 *   M3  with an `optimistic` payload the response's own list operations are never applied, so the
 *       confirmed membership is lost
 *   M4  a throwing rollback orphans the optimistic layer and replaces the server error
 */
import { describe, expect, it } from 'vitest';

import { createClient, NetworkError, type TransportFn, type TransportResponse } from '../../src/index.js';
import { flush } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  KEYS,
  favoritesArtifact,
  favoritesPayload,
  toggleFavoriteArtifact,
  togglePayload,
} from '../client/fixture.js';

interface Parked {
  readonly operationName: string;
  resolve(response: TransportResponse): void;
  reject(error: unknown): void;
}

/** A transport that parks every request until the test settles it, so ordering is under test control. */
function manualTransport(): { readonly fetch: TransportFn; readonly parked: Parked[] } {
  const parked: Parked[] = [];
  const fetch: TransportFn = (request, signal) =>
    new Promise<TransportResponse>((resolve, reject) => {
      const entry: Parked = {
        operationName: request.operationName,
        resolve: (response) => {
          if (!signal.aborted) {
            resolve(response);
          }
        },
        reject: (error) => {
          reject(error);
        },
      };
      if (signal.aborted) {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        return;
      }
      signal.addEventListener('abort', () => {
        const index = parked.indexOf(entry);
        if (index >= 0) {
          parked.splice(index, 1);
        }
      });
      parked.push(entry);
    });
  return { fetch, parked };
}

const settle = async (count = 4): Promise<void> => {
  await Promise.all(Array.from({ length: count }, () => flush()));
};

function runtime(): { client: ReturnType<typeof createClient>; parked: Parked[] } {
  const transport = manualTransport();
  const client = createClient({ fetch: transport.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  return { client, parked: transport.parked };
}

function listIds(client: ReturnType<typeof createClient>): readonly string[] {
  return client.cache.lists.ids('FavoriteSpecies');
}

/** The `favorite` field of a record, regardless of whether the list still contains it. */
function favoriteOf(client: ReturnType<typeof createClient>, id: number): unknown {
  const resolved = client.cache.storage.resolve(`Species:${id}`, 'favorite');
  return resolved.found ? resolved.value : undefined;
}

function optimistic(id: number, favorite: boolean): Record<string, unknown> {
  return {
    toggleFavorite: {
      __typename: 'ToggleFavoritePayload',
      species: { __typename: 'Species', id, name: `Species ${id}`, favorite },
    },
  };
}

/** Loads the favourites list so `FavoriteSpecies` is registered and populated. */
async function loadFavorites(
  client: ReturnType<typeof createClient>,
  parked: Parked[],
  ids: readonly number[] = [1, 2],
): Promise<void> {
  const store = client.observe({ artifact: favoritesArtifact(), variables: {} });
  store.subscribe(() => undefined);
  void store.send({ variables: {} });
  await settle();
  parked.find((entry) => entry.operationName === 'Favorites')?.resolve({ data: favoritesPayload(ids) });
  await settle();
  store.cleanup();
}

describe('mutation list operations', () => {
  it('keeps the confirmed membership when an optimistic payload supplied the operations (M3)', async () => {
    const { client, parked } = runtime();
    await loadFavorites(client, parked);
    expect(listIds(client)).toEqual(['Species:1', 'Species:2']);

    const promise = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: optimistic(1, false),
    });
    await settle();
    // the optimistic operation removed id 1 from the visible list
    expect(listIds(client)).toEqual(['Species:2']);

    parked.find((entry) => entry.operationName === 'ToggleFavorite')?.resolve({
      data: togglePayload(1, false),
    });
    await promise;
    await settle();

    // the server's own answer is authoritative and survives the layer merge
    expect(listIds(client)).toEqual(['Species:2']);
    expect(favoriteOf(client, 1)).toBe(false);
  });

  it('writes the confirmed membership to the base layer so a rollback cannot erase it (M3)', async () => {
    const { client, parked } = runtime();
    await loadFavorites(client, parked);

    const promise = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: optimistic(1, true),
    });
    await settle();

    parked.find((entry) => entry.operationName === 'ToggleFavorite')?.resolve({
      data: togglePayload(1, true),
    });
    await promise;
    await settle();

    // the confirmed value is on the wire, not only in a layer
    const serialized = client.serialize();
    expect(serialized.records['Species:1']?.['favorite']).toBe(true);
    expect(client.cache.lists.ids('FavoriteSpecies', client.cache.storage.baseLayer())).toEqual([
      'Species:2',
    ]);
  });

  it('applies an optimistic operation for a list whose query has not resolved yet (M2)', async () => {
    const { client, parked } = runtime();
    const store = client.observe({ artifact: favoritesArtifact(), variables: {} });
    store.subscribe(() => undefined);
    const query = store.send({ variables: {} });
    await settle();

    // the user clicks before the favourites query resolves: the list is not registered yet
    const promise = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: optimistic(1, true),
    });
    await settle();

    parked.find((entry) => entry.operationName === 'Favorites')?.resolve({
      data: favoritesPayload([2]),
    });
    await query;
    await settle();
    parked.find((entry) => entry.operationName === 'ToggleFavorite')?.resolve({
      data: togglePayload(1, true),
    });
    await promise;
    await settle();

    // the user's own favourite is in the list (the payload's ids first, the confirmed insert
    // after), and the confirmed value is readable
    expect([...listIds(client)].toSorted()).toEqual(['Species:1', 'Species:2']);
    expect(favoriteOf(client, 1)).toBe(true);
    store.cleanup();
  });

  it('does not mask the server error with a throwing rollback (M4)', async () => {
    const { client, parked } = runtime();
    await loadFavorites(client, parked);

    const cache = client.cache;
    const original = cache.clearLayer.bind(cache);
    let thrown = 0;
    cache.clearLayer = (layer, options) => {
      if (options?.resolve !== true) {
        thrown += 1;
        throw new Error('rollback failure');
      }
      original(layer, options);
    };

    const promise = client.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: optimistic(1, false),
    });
    await settle();
    parked.find((entry) => entry.operationName === 'ToggleFavorite')?.reject(new Error('the server said no'));
    // the fallback drop reports FLM4007 through the DEV warning sink; this test asserts the outcome
    const warn = console.warn;
    console.warn = () => undefined;
    const outcome = await promise.then(
      () => null,
      (error: unknown) => error,
    );
    await settle();
    console.warn = warn;
    cache.clearLayer = original;

    expect(thrown).toBe(1);
    // the caller sees the transport's failure (the pipeline's `NetworkError`, FLM3001) with the
    // original rejection as its cause, never the rollback's own error
    expect(outcome).toBeInstanceOf(NetworkError);
    const cause: unknown = outcome instanceof Error ? outcome.cause : null;
    expect(cause instanceof Error ? cause.message : null).toBe('the server said no');
    expect(listIds(client)).toEqual(['Species:1', 'Species:2']);
    expect(favoriteOf(client, 1)).toBe(true);
  });
});
