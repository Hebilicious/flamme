/**
 * The incremental encoder's contract.
 *
 * The reference is `encodeSnapshot`: one `JSON.stringify` of the whole envelope. The encoder exists
 * because that reference walks the whole cache on every write, so the test that matters is that the
 * fragments assemble into **the same bytes** for a full encode, and into a payload that decodes to
 * the same snapshot for a delta.
 */
import { describe, expect, it } from 'vitest';

import type { SerializedCache, SerializedChanges } from '@flamme/runtime';
import { SnapshotEncoder } from '../src/encode.js';
import { isRecord } from '../src/internal.js';
import { encodeSnapshot } from '../src/snapshot.js';
import { toggleFavoriteArtifact } from './fixture/documents.js';
import type { StoredMutation } from '../src/types.js';

/** A cache payload in the shape and key order `Client.serialize()` writes. */
function cache(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: {
      'Species:1': { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      'Species:2': { __typename: 'Species', id: 2, name: 'Ivysaur' },
    },
    links: { 'Species:1': { evolution_chain: ['Species:1', 'Species:2'] } },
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
    fetchedAt: 7,
  };
}

/** One queued mutation, in the shape the store persists. */
function queued(): StoredMutation {
  return {
    id: '1-0-ToggleFavorite',
    artifact: toggleFavoriteArtifact(),
    variables: { id: 1 },
    createdAt: 1,
    attempts: 0,
  };
}

/** A delta with one of everything, plus a removal of each kind. */
function delta(): Extract<SerializedChanges, { readonly full: false }> {
  return {
    full: false,
    v: 1,
    compiler: '0.0.0',
    fetchedAt: 9,
    records: new Map([
      ['Species:2', { __typename: 'Species', id: 2, name: 'Ivysaur!' }],
      ['Species:3', { __typename: 'Species', id: 3, name: 'Venusaur' }],
    ]),
    links: new Map([
      ['Species:2', { evolution_chain: null }],
      ['Species:1', null],
    ]),
    lists: new Map([
      ['FavoriteSpecies', { type: 'Species', connection: false, ids: ['Species:1', 'Species:3'] }],
      ['Gone', null],
    ]),
    pages: new Map([
      [
        'Info.species|{"id":2}',
        {
          path: ['species'],
          ids: ['Species:2'],
          edges: [{ cursor: null, id: 'Species:2' }],
          pageInfo: {
            startCursor: null,
            endCursor: null,
            hasNextPage: false,
            hasPreviousPage: false,
          },
          complete: true,
          mode: 'SinglePage',
        },
      ],
      ['Info.species|{"id":1}', null],
    ]),
  };
}

/** The snapshot a delta produces when it is applied to {@link cache}, by hand. */
function expected(): SerializedCache {
  const base = cache();
  const records = {
    ...base.records,
    'Species:2': { __typename: 'Species', id: 2, name: 'Ivysaur!' },
    'Species:3': { __typename: 'Species', id: 3, name: 'Venusaur' },
  };
  const links = { 'Species:2': { evolution_chain: null } };
  const lists = {
    FavoriteSpecies: { type: 'Species', connection: false, ids: ['Species:1', 'Species:3'] },
  };
  const pages = {
    'Info.species|{"id":2}': {
      path: ['species'],
      ids: ['Species:2'],
      edges: [{ cursor: null, id: 'Species:2' }],
      pageInfo: { startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false },
      complete: true,
      mode: 'SinglePage' as const,
    },
  };
  return { v: 1, compiler: '0.0.0', records, links, lists, pages, fetchedAt: 9 };
}

/** A parsed JSON value as a record, failing the test rather than the assertion when it is not one. */
function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, got ${typeof value}`);
  }
  return value;
}

describe('SnapshotEncoder', () => {
  it('assembles exactly the bytes encodeSnapshot writes', () => {
    const encoder = new SnapshotEncoder();
    encoder.reset(cache(), [], null);
    expect(encoder.encode()).toBe(
      encodeSnapshot({ v: 1, cache: cache(), queue: [], lastSyncedAt: null }),
    );

    encoder.reset(cache(), [queued()], 12);
    expect(encoder.encode()).toBe(
      encodeSnapshot({ v: 1, cache: cache(), queue: [queued()], lastSyncedAt: 12 }),
    );
  });

  it('applies a delta so the payload decodes to the changed snapshot', () => {
    const encoder = new SnapshotEncoder();
    encoder.reset(cache(), [], null);
    encoder.apply(delta(), [queued()], 9);
    const decoded: unknown = JSON.parse(encoder.encode());
    expect(decoded).toEqual({ v: 1, cache: expected(), queue: [queued()], lastSyncedAt: 9 });
  });

  it('keeps an entry the delta did not name', () => {
    const encoder = new SnapshotEncoder();
    encoder.reset(cache(), [], null);
    encoder.apply(
      {
        full: false,
        v: 1,
        compiler: '0.0.0',
        fetchedAt: 7,
        records: new Map([['Species:3', { __typename: 'Species', id: 3 }]]),
        links: new Map(),
        lists: new Map(),
        pages: new Map(),
      },
      [],
      null,
    );
    const decoded: unknown = JSON.parse(encoder.encode());
    const payload = asRecord(asRecord(decoded)['cache']);
    // the record the delta named was added, and everything it did not name is untouched
    expect(asRecord(payload['records'])['Species:3']).toEqual({ __typename: 'Species', id: 3 });
    expect(Object.keys(asRecord(payload['records']))).toEqual([
      'Species:1',
      'Species:2',
      'Species:3',
    ]);
    expect(Object.keys(asRecord(payload['pages']))).toEqual(['Info.species|{"id":1}']);
  });

  it('reports whether the queue and the drain time still match', () => {
    const encoder = new SnapshotEncoder();
    encoder.reset(cache(), [], null);
    expect(encoder.queueDiffers([], null)).toBe(false);
    expect(encoder.queueDiffers([queued()], null)).toBe(true);
    expect(encoder.queueDiffers([], 9)).toBe(true);
  });

  it('re-assembles after a removal and caches the assembled string in between', () => {
    const encoder = new SnapshotEncoder();
    encoder.reset(cache(), [], null);
    const first = encoder.encode();
    // the same call twice is the same string, and a delta that changes nothing assembles nothing
    expect(encoder.encode()).toBe(first);
    encoder.apply(
      {
        full: false,
        v: 1,
        compiler: '0.0.0',
        fetchedAt: 7,
        records: new Map([['Species:1', { __typename: 'Species', id: 1, name: 'Bulbasaur' }]]),
        links: new Map(),
        lists: new Map(),
        pages: new Map(),
      },
      [],
      null,
    );
    expect(encoder.encode()).toBe(first);
  });
});
