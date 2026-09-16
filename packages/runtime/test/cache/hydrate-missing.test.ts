/**
 * `hydrateMissing` — the fill, not the replace (§6.10 rule 4).
 *
 * A durable local snapshot is restored into a cache that may already hold this page load's fresh
 * SSR payload. Replacing it would let a device's older copy outrank the server, which is how a
 * deploy's new values were rendered as the previous build's (`apps/docs` reports it in
 * `update:check`). The property this suite pins is the mirror image: what the cache already holds
 * wins, the snapshot supplies what it does not, and a foreign payload is still refused whole.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  SnapshotVersionMismatchError,
  type SerializedCache,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { thrownBy } from './assert.js';
import {
  CONFIG,
  connectionSnapshot,
  infoPayload,
  infoSelection,
  speciesPayload,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

/** A three-field selection of one species record, for the reader assertion. */
const NAMED: SubscriptionSelection = {
  fields: {
    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
    id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
  },
};
/** A frozen clock, so `fetchedAt` and the snapshot comparison are deterministic. */
const clock = (): number => 1_000_000;

/** A payload with one species record, one page and one list. */
function payload(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: { 'Species:1': { __typename: 'Species', id: 1, name: 'PAYLOAD' } },
    links: {
      'Species:1': { evolution_chain: 'Species:1' },
      'List:FavoriteSpecies': { ids: ['Species:1'] },
    },
    lists: { FavoriteSpecies: { type: 'Species', connection: false, ids: ['Species:1'] } },
    pages: {
      'Info.species|{"id":1}': {
        path: ['species'],
        ids: ['Species:1'],
        edges: [{ cursor: null, id: 'Species:1' }],
        pageInfo: {
          startCursor: null,
          endCursor: null,
          hasNextPage: false,
          hasPreviousPage: false,
        },
        complete: true,
        mode: 'SinglePage',
      },
    },
    fetchedAt: 5_000,
  };
}

/** A snapshot of the device: the same record with older values, plus one the payload never had. */
function snapshot(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: {
      'Species:1': {
        __typename: 'Species',
        id: 1,
        name: 'SNAPSHOT',
        flavor_text: 'old',
        snapshot_only: 'old',
      },
      'Species:99': { __typename: 'Species', id: 99, name: 'ONLY-IN-SNAPSHOT' },
    },
    links: {
      'Species:99': { evolution_chain: 'Species:1' },
      'List:FavoriteSpecies': { ids: ['Species:99'] },
    },
    lists: { FavoriteSpecies: { type: 'Species', connection: false, ids: ['Species:99'] } },
    pages: {
      'Info.species|{"id":99}': {
        path: ['species'],
        ids: ['Species:99'],
        edges: [{ cursor: null, id: 'Species:99' }],
        pageInfo: {
          startCursor: null,
          endCursor: null,
          hasNextPage: false,
          hasPreviousPage: false,
        },
        complete: true,
        mode: 'SinglePage',
      },
    },
    fetchedAt: 1_000,
  };
}

describe('hydrateMissing — the fresh payload wins, the snapshot fills the gaps', () => {
  it('keeps the payload values and adds what only the snapshot has', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrate(payload());
    cache.hydrateMissing(snapshot());

    const serialized = cache.serialize();
    // record-level precedence: the payload's record is untouched, and a field the payload never
    // selected does not come back from the older copy
    expect(serialized.records[SPECIES]).toEqual({ __typename: 'Species', id: 1, name: 'PAYLOAD' });
    expect(serialized.records['Species:99']).toEqual({
      __typename: 'Species',
      id: 99,
      name: 'ONLY-IN-SNAPSHOT',
    });
    expect(serialized.links[SPECIES]).toEqual({ evolution_chain: 'Species:1' });
    expect(serialized.links['Species:99']).toEqual({ evolution_chain: 'Species:1' });
    // the payload's list membership is the answer for that list; the snapshot had a different one
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1']);
    // the payload's page is not replaced, and the snapshot's page is knowledge the payload lacked
    expect(Object.keys(serialized.pages).toSorted()).toEqual([
      'Info.species|{"id":1}',
      'Info.species|{"id":99}',
    ]);
    // the payload's write time survives: a restore must not make fresh data look old
    expect(serialized.fetchedAt).toBe(5_000);
  });

  it('is a plain restore when the cache is empty', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrateMissing(snapshot());
    expect(cache.serialize()).toEqual({ ...snapshot(), v: 1 });
  });

  it('keeps the payload membership and seeds a list the payload never registered', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrate(payload());
    const withLater = snapshot();
    cache.hydrateMissing({
      ...withLater,
      lists: {
        ...withLater.lists,
        Later: { type: 'Species', connection: false, ids: ['Species:99'] },
      },
    });
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1']);
    expect(cache.list('Later').ids()).toEqual(['Species:99']);
  });

  it('refuses a foreign snapshot whole, leaving the payload in place', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrate(payload());
    const foreign: SerializedCache = { ...snapshot(), compiler: '9.0.0' };
    const refused = thrownBy(() => cache.hydrateMissing(foreign), SnapshotVersionMismatchError);
    expect(refused.code).toBe('FLM4005');
    expect(Object.keys(cache.serialize().records)).toEqual([SPECIES]);
    expect(cache.serialize().records[SPECIES]?.['name']).toBe('PAYLOAD');
  });

  it('reads the payload values back through the reader', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrate(payload());
    cache.hydrateMissing(snapshot());
    const read = cache.read<Record<string, unknown>>({
      selection: NAMED,
      parent: SPECIES,
      variables: {},
      mask: false,
    });
    expect(read.data?.['name']).toBe('PAYLOAD');
    expect(read.data?.['snapshot_only']).toBeUndefined();
  });

  it('reports the fill as a full serialized change', () => {
    const cache = new Cache(CONFIG, clock);
    cache.hydrate(payload());
    cache.serializeChanges();
    cache.hydrateMissing(snapshot());
    expect(cache.hasSerializedChanges()).toBe(true);
    const changes = cache.serializeChanges();
    expect(changes.full).toBe(true);
  });

  it('does not clear a page the payload captured', () => {
    const cache = new Cache(CONFIG, clock);
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    cache.setPage('kept', connectionSnapshot([SPECIES], '0'), 'SinglePage');
    cache.hydrateMissing(snapshot());
    expect(cache.serialize().pages['kept']).toBeDefined();
    // and the snapshot's own page came along
    expect(cache.serialize().pages['Info.species|{"id":99}']).toBeDefined();
  });

  it('seeds a list the cache registered without a membership array', () => {
    const cache = new Cache(CONFIG, clock);
    // registration alone is not an answer about membership: only the membership array is
    cache.lists.register('FavoriteSpecies', {
      name: 'FavoriteSpecies',
      type: 'Species',
      connection: false,
    });
    cache.hydrateMissing(snapshot());
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:99']);
  });

  it('keeps a record the payload wrote through the ordinary write path', () => {
    const cache = new Cache(CONFIG, clock);
    // `flavor_text` is selected by the root species record only: the fixture's `evolution_chain`
    // entries carry the same `Species:1` key with a different name, so a name assertion would be
    // about the nested preview record rather than about this write
    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload({ flavor_text: 'WRITTEN' }) },
      variables: VARIABLES,
    });
    cache.hydrateMissing(snapshot());
    expect(cache.serialize().records[SPECIES]?.['flavor_text']).toBe('WRITTEN');
  });
});
