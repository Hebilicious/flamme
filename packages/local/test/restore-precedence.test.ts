/**
 * Restore precedence: a fresh payload outranks the device's snapshot.
 *
 * `createFlamme({ hydrate })` hydrates the SSR payload, then `ready` awaits `local.restore()`. The
 * snapshot in the adapter can be a build behind the payload, so a restore that replaced the cache
 * would render the previous build's values from new markup (the docs app reports exactly that in
 * `update:check`). `restore()` therefore **fills**: the payload's records, links, lists and pages
 * win, the snapshot supplies the ones the payload never carried, and the queue is re-derived as
 * before.
 */
import { describe, expect, it } from 'vitest';

import type { SerializedCache, SubscriptionSelection } from '@flamme/runtime';
import { DEFAULT_KEY, encodeSnapshot } from '@flamme/local';

import { recordingAdapter } from './helpers.js';
import { createHarness, flushQueue, type Harness } from './fixture/harness.js';
import { setNameArtifact } from './fixture/documents.js';
import type { StoredMutation } from '../src/types.js';

/** The fresh payload of this build: one species, one page, one favourites list. */
function payload(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: {
      'Species:1': { __typename: 'Species', id: 1, name: 'PAYLOAD', favorite: false },
    },
    links: {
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

/** The device's snapshot: the same record with the previous build's values, plus one of its own. */
function snapshot(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: {
      'Species:1': { __typename: 'Species', id: 1, name: 'SNAPSHOT', favorite: true },
      'Species:99': { __typename: 'Species', id: 99, name: 'ONLY-IN-SNAPSHOT' },
    },
    links: {
      'List:FavoriteSpecies': { ids: ['Species:99'] },
    },
    lists: { FavoriteSpecies: { type: 'Species', connection: false, ids: ['Species:99'] } },
    pages: {},
    fetchedAt: 1_000,
  };
}

/**
 * One queued mutation, as a device would have persisted it.
 *
 * A `SetName` on the snapshot-only record: a `ToggleFavorite` on `Species:1` would move the very
 * values these assertions are about (its optimistic layer writes `favorite`, and its list operation
 * moves the favourites membership), which is the store's replay behaviour, not restore precedence.
 */
function queued(): StoredMutation {
  return {
    id: '1-0-SetName',
    artifact: setNameArtifact(),
    variables: { id: 99, name: 'Renamed' },
    optimistic: { setName: { species: { id: 99, name: 'Renamed' } } },
    createdAt: 1,
    attempts: 0,
  };
}

/** A three-field selection of one species record: what the payload and the snapshot both carry. */
const NAMED: SubscriptionSelection = {
  fields: {
    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
    id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
  },
};

/** One record's `name`, read through the cache's own reader rather than off the table. */
function readName(harness: Harness, recordId: string): string | undefined {
  return harness.client.cache.read<{ name: string }>({
    selection: NAMED,
    parent: recordId,
    variables: {},
    mask: false,
  }).data?.name;
}

/** An adapter seeded with a snapshot, and a store over it whose client already holds the payload. */
function restored(queue: readonly StoredMutation[] = [queued()]): {
  readonly adapter: ReturnType<typeof recordingAdapter>;
  readonly harness: ReturnType<typeof createHarness>;
} {
  const adapter = recordingAdapter({
    [DEFAULT_KEY]: encodeSnapshot({
      v: 1,
      cache: snapshot(),
      queue,
      lastSyncedAt: 42,
    }),
  });
  return { adapter, harness: createHarness({ adapter }) };
}

describe('a restored snapshot fills the payload, it does not replace it', () => {
  it('keeps the payload values and adds what only the snapshot has', async () => {
    // no queue: this case is about the merge, and a replayed write would move the very records it
    // asserts on (its optimistic layer writes one of them, and its confirmation writes the other
    // half of the answer into the base layer)
    const { harness } = restored([]);
    harness.client.hydrate(payload());
    await harness.local.restore();

    const records = harness.client.serialize().records;
    // the payload's record is what a read returns, not the device's older copy
    expect(records['Species:1']).toEqual({
      __typename: 'Species',
      id: 1,
      name: 'PAYLOAD',
      favorite: false,
    });
    expect(readName(harness, 'Species:1')).toBe('PAYLOAD');
    // ...and a record the payload never carried still comes from the device
    expect(records['Species:99']).toEqual({
      __typename: 'Species',
      id: 99,
      name: 'ONLY-IN-SNAPSHOT',
    });
    harness.dispose();
  });

  it('keeps the payload list membership and the payload page', async () => {
    const { harness } = restored();
    harness.client.hydrate(payload());
    await harness.local.restore();

    expect(harness.readFavorites().map((entry) => entry.id)).toEqual([1]);
    expect(Object.keys(harness.client.serialize().pages)).toEqual(['Info.species|{"id":1}']);
    harness.dispose();
  });

  it('still adopts the queue and replays it exactly once', async () => {
    const { adapter, harness } = restored();
    harness.client.hydrate(payload());
    harness.transport.online = false;
    await harness.local.restore();

    expect(harness.local.queue).toHaveLength(1);
    // the queued write's optimistic layer is derived from the queue, as before the change; the
    // layer is above the base, so the read sees it while the payload's own record is untouched
    expect(harness.client.cache.storage.get('Species:99', 'name')).toBe('Renamed');
    expect(harness.local.status.pending).toBe(1);
    harness.dispose();

    // the reload with a network: the queued write goes out once and the queue drains
    const transport = harness.transport;
    transport.online = true;
    const second = createHarness({ adapter, transport, withPlugin: true });
    await second.local.restore();
    await second.local.retry();
    await flushQueue();
    expect(second.operations().filter((name) => name === 'SetName')).toHaveLength(1);
    expect(second.local.queue).toHaveLength(0);
    second.dispose();
  });

  it('restores everything from the snapshot when there is no payload', async () => {
    const { harness } = restored();
    harness.transport.online = false;
    await harness.local.restore();

    const records = harness.client.serialize().records;
    expect(records['Species:1']?.['name']).toBe('SNAPSHOT');
    expect(records['Species:99']?.['name']).toBe('ONLY-IN-SNAPSHOT');
    expect(harness.readFavorites().map((entry) => entry.id)).toEqual([99]);
    expect(harness.local.queue).toHaveLength(1);
    harness.dispose();
  });

  it('refuses a snapshot built by another compiler and keeps the payload', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: encodeSnapshot({
        v: 1,
        cache: { ...snapshot(), compiler: '9.0.0' },
        queue: [],
        lastSyncedAt: null,
      }),
    });
    const harness = createHarness({ adapter });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    harness.client.hydrate(payload());
    await harness.local.restore();

    // the payload is untouched, nothing from the older build's snapshot came in, and the refusal
    // is reported rather than swallowed
    expect(harness.client.serialize().records['Species:1']?.['name']).toBe('PAYLOAD');
    expect(harness.client.serialize().records['Species:99']).toBeUndefined();
    expect(errors[0]).toMatch(/the stored cache was refused/);
    harness.dispose();
  });
});
