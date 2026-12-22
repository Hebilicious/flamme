/**
 * The three states a `@list` field's membership can be in (§6.7), and the read each must produce.
 *
 * `ListManager.ids()` answers `[]` for a list it has never heard of, and the reader used to hand
 * that `[]` back as a *present* value: `hasData: true`, `partial: false`, and therefore a cache hit
 * under `CacheOrNetwork`. A list the cache has no registration and no membership array for is
 * **missing**, exactly like a record that was never written; only the two states the cache knows
 * about may read as an empty list, or a cold `@list` document renders empty forever and never
 * fetches.
 */
import { describe, expect, it } from 'vitest';

import { Cache } from '../../src/index.js';
import {
  CONFIG,
  ROOT,
  favoritesSelection,
  infoPayload,
  infoSelection,
  speciesPayload,
} from './fixture.js';

const ROOT_VARIABLES = { id: 1 };

/** A cache with `_ROOT_` already present: the app shell resolved some other document first. */
function rooted(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: infoSelection,
    parent: ROOT,
    data: infoPayload(),
    variables: ROOT_VARIABLES,
  });
  return cache;
}

describe('the three states of a @list membership (§6.7)', () => {
  it('never registered and never written reads as missing, not as an empty list', () => {
    const cache = rooted();
    expect(cache.storage.hasRecord(ROOT)).toBe(true);
    expect(cache.lists.has('FavoriteSpecies')).toBe(false);

    const read = cache.read({
      selection: favoritesSelection,
      parent: ROOT,
      variables: {},
    });

    expect(read.partial).toBe(true);
    expect(read.hasData).toBe(false);
    expect(read.data).toBeNull();
    expect(read.readFields).toContain('ids');
  });

  it('registered by an empty payload reads as present and empty', () => {
    const cache = rooted();
    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [] },
      variables: {},
    });
    expect(cache.lists.has('FavoriteSpecies')).toBe(true);

    const read = cache.read({
      selection: favoritesSelection,
      parent: ROOT,
      variables: {},
    });

    expect(read.partial).toBe(false);
    expect(read.hasData).toBe(true);
    expect(read.data).toEqual({ favorites: [] });
  });

  it('registered and then emptied locally reads as present and empty', () => {
    const cache = rooted();
    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [speciesPayload({ id: 1 }), speciesPayload({ id: 2 })] },
      variables: {},
    });
    expect(cache.lists.ids('FavoriteSpecies')).toEqual(['Species:1', 'Species:2']);

    cache.list('FavoriteSpecies').remove('Species:1');
    cache.list('FavoriteSpecies').remove('Species:2');
    expect(cache.lists.ids('FavoriteSpecies')).toEqual([]);

    const read = cache.read({
      selection: favoritesSelection,
      parent: ROOT,
      variables: {},
    });

    expect(read.partial).toBe(false);
    expect(read.hasData).toBe(true);
    expect(read.data).toEqual({ favorites: [] });
  });

  it('reads a membership array whose registration was dropped as present', () => {
    const cache = rooted();
    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [speciesPayload({ id: 1 })] },
      variables: {},
    });
    cache.lists.clear();
    expect(cache.lists.has('FavoriteSpecies')).toBe(false);

    const read = cache.read({
      selection: favoritesSelection,
      parent: ROOT,
      variables: {},
    });

    expect(read.partial).toBe(false);
    expect(read.hasData).toBe(true);
    expect(read.data).toEqual({ favorites: [{ id: 1, name: 'Bulbasaur' }] });
  });

  it('drops members the server no longer lists on a subsequent payload write', () => {
    const cache = rooted();
    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [speciesPayload({ id: 1 }), speciesPayload({ id: 2, name: 'Ivysaur' })] },
      variables: {},
    });
    expect(cache.lists.ids('FavoriteSpecies')).toEqual(['Species:1', 'Species:2']);

    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [speciesPayload({ id: 1 })] },
      variables: {},
    });
    expect(cache.lists.ids('FavoriteSpecies')).toEqual(['Species:1']);

    const read = cache.read<{ readonly favorites: readonly { readonly id: number }[] }>({
      selection: favoritesSelection,
      parent: ROOT,
      variables: {},
    });
    expect(read.data?.favorites.map(({ id }) => id)).toEqual([1]);

    cache.write({
      selection: favoritesSelection,
      parent: ROOT,
      data: { favorites: [] },
      variables: {},
    });
    expect(cache.lists.ids('FavoriteSpecies')).toEqual([]);
    expect(
      cache.read({
        selection: favoritesSelection,
        parent: ROOT,
        variables: {},
      }).data,
    ).toEqual({ favorites: [] });
  });
});
