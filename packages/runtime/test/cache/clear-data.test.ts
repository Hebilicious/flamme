/**
 * `Cache.clearData()`: the account switch forgets every record but keeps the listeners, and tells
 * each of them to re-read, so a mounted component neither paints the previous user's data nor goes
 * deaf.
 */
import { describe, expect, it } from 'vitest';

import { Cache, type CacheMessage, type FragmentKey } from '../../src/index.js';
import { CONFIG, infoSelection, speciesPayload, spriteInfoSelection } from './fixture.js';

const SPECIES = 'Species:1';
const KEY: FragmentKey = `${SPECIES}::sprite-hash`;

/** A cache holding one species, with a listener on its fragment. */
function subscribedCache(messages: CacheMessage[]): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({
    selection: infoSelection,
    data: { species: speciesPayload() },
    variables: { id: 1 },
  });
  cache.subscribe({
    key: KEY,
    rootType: 'Species',
    selection: spriteInfoSelection,
    parentID: SPECIES,
    variables: () => ({ id: 1 }),
    onMessage: (message) => {
      messages.push(message);
    },
  });
  return cache;
}

describe('Cache.clearData', () => {
  it('forgets every record and list, and keeps the listeners', async () => {
    const messages: CacheMessage[] = [];
    const cache = subscribedCache(messages);
    cache.lists.register('Favorites', { name: 'Favorites', type: 'Species', connection: false });
    expect(cache.storage.baseLayer().fields.size).toBeGreaterThan(0);

    cache.clearData();
    await Promise.resolve();

    expect(cache.storage.baseLayer().fields.size).toBe(0);
    expect(cache.lists.has('Favorites')).toBe(false);
    expect(cache.lists.knownIds('Favorites')).toBeNull();
    expect(cache.subscriptions.size).toBe(1);
    expect(messages.length).toBeGreaterThan(0);
  });

  it('keeps notifying the same listener after new data arrives', async () => {
    const messages: CacheMessage[] = [];
    const cache = subscribedCache(messages);
    cache.clearData();
    await Promise.resolve();
    const before = messages.length;

    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload() },
      variables: { id: 1 },
    });
    cache.flush();
    await Promise.resolve();

    expect(messages.length).toBeGreaterThan(before);
  });
});
