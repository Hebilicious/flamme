import { beforeEach, describe, expect, it } from 'vitest';

import {
  Cache,
  SnapshotVersionMismatchError,
  type SerializedCache,
  type Variables,
} from '../../src/index.js';
import { thrownBy } from './assert.js';
import {
  CONFIG,
  favoritesSelection,
  infoArtifact,
  infoPayload,
  infoSelection,
  movesField,
  movesPayload,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

/** The seeded cache on an injected clock, for the hydration-timing test. */
function seededClockCache(clock: () => number): Cache {
  const cache = new Cache(CONFIG, clock);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  return cache;
}

function seededCache(): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  cache.write({
    selection: favoritesSelection,
    data: {
      favorites: [
        { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        { __typename: 'Species', id: 2, name: 'Ivysaur' },
      ],
    },
    variables: {},
  });
  cache.write({
    selection: { fields: { moves: { ...movesField(), keyRaw: 'moves(first: 1, after: "0", last: null, before: null)' } } },
    parent: SPECIES,
    data: { moves: movesPayload('1', { hasNextPage: false, hasPreviousPage: true }) },
    variables: {},
  });
  // the client’s write path captures the page snapshot after a document write (§6.10)
  cache.capturePage(infoArtifact(), VARIABLES);
  return cache;
}

const wire = (cache: Cache): SerializedCache => cache.serialize();

describe('property 7 — serialize → hydrate round-trips to an equal cache', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  it('round-trips records, links, lists and pages in both directions', () => {
    const snapshot = wire(cache);
    const restored = new Cache(CONFIG);
    restored.hydrate(snapshot);

    // the storage tables are equal…
    expect(restored.storage.serialize()).toEqual(cache.storage.serialize());
    // …and so are the metadata tables
    expect(wire(restored)).toEqual(snapshot);

    // a masked read of the hydrated cache is equal to the original’s
    const original = cache.read<Record<string, unknown>>({
      selection: infoSelection,
      parent: '_ROOT_',
      variables: VARIABLES,
    });
    const hydrated = restored.read<Record<string, unknown>>({
      selection: infoSelection,
      parent: '_ROOT_',
      variables: VARIABLES,
    });
    expect(hydrated).toEqual(original);

    // and the second serialize is byte-identical (deterministic output)
    expect(JSON.stringify(wire(restored))).toBe(JSON.stringify(snapshot));
  });

  it('the wire form is JSON data only: re-encoding the parsed payload is byte-identical', () => {
    const encoded = JSON.stringify(wire(cache));
    expect(encoded).not.toContain('undefined');
    expect(encoded).not.toContain('=>');
    expect(encoded).not.toContain('[object');
    // if any value were a Map/Set/Date/function, JSON.parse would drop or stringify it and the
    // re-encoded bytes would differ; this is the round-trip contract of §6.10 rule 8.
    expect(JSON.stringify(JSON.parse(encoded))).toBe(encoded);
  });

  it('preserves `fetchedAt` and the page snapshot verbatim across the round trip', () => {
    const snapshot = wire(cache);
    const restored = new Cache(CONFIG);
    restored.hydrate(snapshot);
    expect(wire(restored).fetchedAt).toBe(snapshot.fetchedAt);
    const key = Object.keys(snapshot.pages)[0] ?? '';
    expect(key.startsWith('Info.species.moves|')).toBe(true);
    expect(restored.page(key)).toEqual(cache.page(key));
  });
});

describe('property 7 — hydrate rejects a malformed or foreign payload with a typed error', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  /**
   * A snapshot tampered with through JSON: the payload reaches `hydrate` as untrusted input exactly
   * as a decoded `<script type="application/json">` body would, not as a typed value.
   */
  const tampered = (changes: Record<string, unknown>): SerializedCache =>
    JSON.parse(JSON.stringify({ ...wire(cache), ...changes }));

  const expectRejected = (changes: Record<string, unknown>, expectedFound?: number): void => {
    const before = JSON.stringify(wire(cache));
    const payload = tampered(changes);
    const thrown = thrownBy(() => cache.hydrate(payload), SnapshotVersionMismatchError);
    expect(thrown.code).toBe('FLM4005');
    if (expectedFound !== undefined) {
      expect(thrown.found).toBe(expectedFound);
    }
    // the cache is untouched: no partial hydration
    expect(JSON.stringify(wire(cache))).toBe(before);
    expect(
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).data?.['name'],
    ).toBe('Bulbasaur');
  };

  it('rejects an unknown snapshot version', () => {
    expect.hasAssertions();
    expectRejected({ v: 2 }, 2);
  });

  it('rejects a compiler major change but accepts a minor one', () => {
    expect.hasAssertions();
    expectRejected({ compiler: '2.0.0' });
    const restored = new Cache(CONFIG);
    restored.hydrate({ ...wire(cache), compiler: '0.9.9' });
    expect(restored.storage.records().size).toBeGreaterThan(0);
  });

  it('rejects a payload with no version at all', () => {
    expect.hasAssertions();
    expectRejected({
      v: undefined,
      compiler: undefined,
      records: {},
      links: {},
      lists: undefined,
      pages: undefined,
      fetchedAt: undefined,
    });
  });

  it('rejects a records table that is not a map of objects', () => {
    expect.hasAssertions();
    expectRejected({ records: [] });
    expectRejected({ records: { 'Species:1': 'nope' } });
    expectRejected({ records: null });
  });

  it('rejects a links table with a non-link value', () => {
    expect.hasAssertions();
    expectRejected({ links: { 'Species:1': { moves: 42 } } });
    expectRejected({ links: { 'Species:1': { moves: [1, 2] } } });
  });

  it('rejects malformed list and page tables', () => {
    expect.hasAssertions();
    expectRejected({ lists: { Favorites: { ids: 'nope' } } });
    expectRejected({ pages: { key: { path: 'nope' } } });
    expectRejected({ pages: { key: { path: [], edges: [] } } });
  });

  it('leaves a foreign payload out of the cache entirely', () => {
    expect.hasAssertions();
    // a payload missing the required `fetchedAt` marker is not a v1 snapshot
    expectRejected({
      records: { 'Species:9': { __typename: 'Species', id: 9 } },
      links: {},
      lists: {},
      pages: {},
      fetchedAt: undefined,
    });
    expect(cache.storage.records().has('Species:9')).toBe(false);
  });
});

describe('§6.9 — hydration timestamps (rule 5)', () => {
  it('a hydrated record is fresh until staleTime elapses, with no per-field timestamps', () => {
    let now = 1_000;
    // both caches share the fake clock, so the hydrated `fetchedAt` is comparable to `now`
    const source = seededClockCache(() => now);
    const cache = new Cache({ ...CONFIG, staleTime: 500 }, () => now);
    cache.hydrate(source.serialize());
    expect(cache.getFieldTime(SPECIES, 'name')).toBe(source.serialize().fetchedAt);

    const read = (): boolean =>
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).stale;
    expect(read()).toBe(false);

    now += 501;
    expect(read()).toBe(true);
  });

  it('`staleTime: infinite` (the default) never expires by time', () => {
    let now = 0;
    const cache = new Cache(CONFIG, () => now);
    cache.hydrate(seededClockCache(() => now).serialize());
    now += 10_000_000;
    expect(
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).stale,
    ).toBe(false);
  });
});

describe('§6.1 — the storage snapshot is the wire format’s core', () => {
  it('storage.serialize()/hydrate() round-trips the two tables', () => {
    const cache = seededCache();
    const snapshot = cache.storage.serialize();
    const other = new Cache(CONFIG);
    other.storage.hydrate(snapshot);
    expect(other.storage.serialize()).toEqual(snapshot);
    expect([...other.storage.records().keys()].toSorted()).toEqual(
      [...cache.storage.records().keys()].toSorted(),
    );
  });

  it('keeps links out of the record table (§6.10)', () => {
    const snapshot = seededCache().storage.serialize();
    expect(snapshot.records[SPECIES]?.['evolution_chain']).toBeUndefined();
    expect(snapshot.links[SPECIES]?.['evolution_chain']).toEqual(['Species:1', 'Species:2']);
    // embedded objects stay inline
    expect(snapshot.records[SPECIES]?.['sprites']).toEqual({
      __typename: 'SpeciesSprites',
      front: 'front-1.png',
      back: 'back-1.png',
    });
  });
});
