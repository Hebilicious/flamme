/**
 * Local-first snapshot compatibility (FLM-13): incompatible cache scope discards the cache half
 * and parks queued mutations for inspection instead of dropping the user's work.
 */
import { describe, expect, it } from 'vitest';

import { createClient, DEFAULT_SNAPSHOT_LIMITS } from '@flamme/runtime';
import {
  DEFAULT_KEY,
  createLocalFirst,
  decodeSnapshot,
  encodeSnapshot,
  memoryAdapter,
  type LocalEvent,
} from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { togglePayload } from './fixture/harness.js';

describe('local-first restore on incompatible snapshot scope (FLM-13)', () => {
  it('discards the old cache half, durably parks queued mutations across reload, and clears only on retry or discard', async () => {
    const adapter = memoryAdapter();
    let sent = 0;

    const oldClient = createClient({
      fetch: async () => ({
        data: {
          species: { __typename: 'Species', id: 1, name: 'OldBuildBulbasaur', favorite: false },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v1',
    });
    const oldLocal = createLocalFirst({
      client: oldClient,
      adapter,
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await oldClient.query(infoArtifact(), { variables: { id: 1 } });
    await oldLocal.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await oldLocal.persist();
    expect(oldLocal.queue).toHaveLength(1);
    oldLocal.dispose();

    const newClient = createClient({
      fetch: async () => {
        sent += 1;
        return { data: togglePayload(true) };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v2',
    });
    const newLocal = createLocalFirst({
      client: newClient,
      adapter,
      online: () => true,
      events: null,
      locks: null,
      channel: null,
    });
    const events: LocalEvent[] = [];
    newLocal.subscribe((event) => events.push(event));

    await newLocal.restore();

    expect(newClient.cache.storage.hasRecord('Species:1')).toBe(false);
    expect(newLocal.queue).toHaveLength(1);
    expect(newLocal.queue[0]?.parked?.kind).toBe('storage');
    expect(newLocal.status.pending).toBe(1);
    expect(newLocal.status.error?.kind).toBe('storage');
    expect(events.some((event) => event.type === 'parked')).toBe(true);
    expect(sent).toBe(0);

    await newLocal.persist();
    newLocal.dispose();

    const reloadedClient = createClient({
      fetch: async () => {
        sent += 1;
        return { data: togglePayload(true) };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v2',
    });
    const reloadedLocal = createLocalFirst({
      client: reloadedClient,
      adapter,
      online: () => true,
      events: null,
      locks: null,
      channel: null,
    });

    await reloadedLocal.restore();
    await reloadedLocal.flush();

    expect(sent).toBe(0);
    expect(reloadedLocal.queue).toHaveLength(1);
    expect(reloadedLocal.queue[0]?.parked?.kind).toBe('storage');
    expect(reloadedLocal.status.error?.kind).toBe('storage');
    expect(reloadedClient.cache.storage.hasRecord('Species:1')).toBe(false);

    await reloadedLocal.retry();
    expect(sent).toBe(1);
    expect(reloadedLocal.queue).toHaveLength(0);
    expect(reloadedLocal.status.pending).toBe(0);

    reloadedLocal.dispose();
  });

  it('recovers validated queue entries when cache hydration fails FLM4023 size limits without locks', async () => {
    const adapter = memoryAdapter();
    const client = createClient({
      fetch: async () => ({ data: togglePayload(true) }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const oversizedSnapshot = encodeSnapshot({
      v: 2,
      cache: {
        v: 2,
        compiler: '0.0.0',
        scope: client.cache.scope,
        records: {
          'Species:1': {
            __typename: 'Species',
            id: 1,
            bio: 'x'.repeat(DEFAULT_SNAPSHOT_LIMITS.maxStringLength + 1),
          },
        },
        links: {},
        lists: {},
        pages: {},
        fetchedAt: 1,
      },
      queue: [
        {
          id: '1-0-ToggleFavorite-offline',
          artifact: toggleFavoriteArtifact(),
          variables: { id: 1 },
          optimistic: togglePayload(true),
          createdAt: 1,
          attempts: 0,
        },
      ],
      lastSyncedAt: null,
    });
    await adapter.set(DEFAULT_KEY, oversizedSnapshot);

    const local = createLocalFirst({
      client,
      adapter,
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    const errors: string[] = [];
    local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });

    await local.restore();
    expect(errors.some((message) => /the stored cache was refused/.test(message))).toBe(true);
    expect(local.queue.map((entry) => entry.id)).toEqual(['1-0-ToggleFavorite-offline']);

    await local.persist();
    const persisted = decodeSnapshot((await adapter.get(DEFAULT_KEY)) ?? '');
    expect(persisted.ok).toBe(true);
    expect(persisted.ok ? persisted.snapshot.queue.map((entry) => entry.id) : []).toEqual([
      '1-0-ToggleFavorite-offline',
    ]);

    local.dispose();
  });
});
