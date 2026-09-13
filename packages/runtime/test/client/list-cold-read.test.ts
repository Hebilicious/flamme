/**
 * A cold `@list` document against a cache whose `_ROOT_` already exists: the reported defect.
 *
 * `ListManager.ids()` answers `[]` for a list it has never heard of, so `readSelection` reported the
 * field as a complete empty list and `CacheOrNetwork` saw a cache *hit*. The document rendered
 * `[]` and never fetched. The two states the cache does know about (a list the server confirmed as
 * empty, and a list emptied locally) must stay hits, so the fix cannot simply refetch every empty
 * list.
 */
import { describe, expect, it } from 'vitest';

import { createClient, type Client } from '../../src/index.js';
import { createMockTransport, requestsFor, type MockTransport } from '../helpers/mockTransport.js';
import {
  DEFAULT_KEYS,
  INFO_VARIABLES,
  KEYS,
  ROOT,
  favoritesArtifact,
  favoritesPayload,
  infoPayload,
  infoSelection,
  type FavoritesData,
} from './fixture.js';

interface Runtime {
  readonly client: Client;
  readonly mock: MockTransport;
}

function subject(): Runtime {
  const mock = createMockTransport();
  const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
  return { client, mock };
}

/** Something else writes `_ROOT_` first, which is all the defect needed to appear. */
function writeRoot(client: Client): void {
  client.cache.write({
    selection: infoSelection,
    parent: ROOT,
    data: infoPayload(),
    variables: INFO_VARIABLES,
  });
}

describe('a cold @list document (§6.7)', () => {
  it('fetches under CacheOrNetwork after another document wrote _ROOT_', async () => {
    const { client, mock } = subject();
    mock.respond('Favorites', () => ({ data: favoritesPayload([1, 2]) }));
    writeRoot(client);

    const store = client.observe<FavoritesData>({ artifact: favoritesArtifact(), variables: {} });
    const result = await store.send({ variables: {} });

    expect(requestsFor(mock, 'Favorites')).toHaveLength(1);
    expect(result.source).toBe('network');
    expect(result.partial).toBe(false);
    expect(result.data?.favorites?.map((entry) => entry.id)).toEqual([1, 2]);
  });

  it('reports a cold read as partial with no data instead of a false empty list', () => {
    const { client } = subject();
    writeRoot(client);

    const cold = client.readQuery<FavoritesData>(favoritesArtifact(), {});

    expect(cold.data).toBeNull();
    expect(cold.partial).toBe(true);
  });

  it('treats an empty list the server confirmed as a hit and does not refetch it', async () => {
    const { client, mock } = subject();
    mock.respond('Favorites', () => ({ data: { favorites: [] } }));
    writeRoot(client);

    const store = client.observe<FavoritesData>({ artifact: favoritesArtifact(), variables: {} });
    const first = await store.send({ variables: {} });

    expect(requestsFor(mock, 'Favorites')).toHaveLength(1);
    expect(first.data?.favorites).toEqual([]);
    expect(first.partial).toBe(false);

    const second = await store.send({ variables: {} });

    expect(requestsFor(mock, 'Favorites')).toHaveLength(1);
    expect(second.source).toBe('cache');
    expect(second.data?.favorites).toEqual([]);
    expect(second.partial).toBe(false);
  });

  it('keeps a list present and empty once every member was removed locally', async () => {
    const { client, mock } = subject();
    mock.respond('Favorites', () => ({ data: favoritesPayload([1, 2]) }));
    writeRoot(client);

    const store = client.observe<FavoritesData>({ artifact: favoritesArtifact(), variables: {} });
    store.subscribe(() => {});
    await store.send({ variables: {} });
    expect(requestsFor(mock, 'Favorites')).toHaveLength(1);

    client.cache.list('FavoriteSpecies').remove('Species:1');
    client.cache.list('FavoriteSpecies').remove('Species:2');
    client.flushNow();

    const after = await store.send({ variables: {} });

    expect(requestsFor(mock, 'Favorites')).toHaveLength(1);
    expect(after.source).toBe('cache');
    expect(after.data?.favorites).toEqual([]);
    expect(after.partial).toBe(false);
  });
});
