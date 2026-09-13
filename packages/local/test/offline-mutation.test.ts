/**
 * Offline mutations: the local write is visible immediately, it is queued durably, and the queue's
 * membership is the single source of truth for what the app has not confirmed yet.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, namePayload, togglePayload } from './fixture/harness.js';
import { decodedSnapshot } from './helpers.js';

describe('a mutation while offline', () => {
  it('is visible immediately, queued, and durable', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(harness.readSpecies()?.favorite).toBe(false);
    harness.transport.online = false;

    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('queued');
    // visible immediately: the read resolves through the optimistic layer
    expect(harness.readSpecies()?.favorite).toBe(true);
    expect(harness.local.status.pending).toBe(1);
    expect(harness.local.queue[0]?.id).toBe(outcome.status === 'queued' ? outcome.id : '');
    expect(harness.operations()).toEqual(['Info']);
    // durable: the snapshot holds the confirmed cache plus the queued intent
    const stored = decodedSnapshot(harness.adapter.read(DEFAULT_KEY) ?? '');
    expect(stored.queue).toHaveLength(1);
    expect(stored.cache.records['Species:1']?.['favorite']).toBe(false);
    harness.dispose();
  });

  it('applies the list membership the mutation carries', async () => {
    const harness = createHarness();
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    expect(harness.readFavorites().map((species) => species.id)).toEqual([1]);
    harness.dispose();
  });

  it('queues a mutation with no optimistic payload without changing the local read', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    const outcome = await harness.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Ivysaur' } });
    expect(outcome.status).toBe('queued');
    expect(harness.readSpecies()?.name).toBe('Bulbasaur');
    expect(harness.local.status.pending).toBe(1);
    harness.dispose();
  });

  it('queues in call order and keeps the newest optimistic value', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    const first = await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    const second = await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Venusaur' },
      optimistic: namePayload('Venusaur'),
    });
    expect(first.status).toBe('queued');
    expect(second.status).toBe('queued');
    expect(harness.local.queue.map((entry) => entry.variables['name'])).toEqual(['Ivysaur', 'Venusaur']);
    // the later layer sits above the earlier one, so the newest intent wins locally
    expect(harness.readSpecies()?.name).toBe('Venusaur');
    harness.dispose();
  });

  it('does not mark the local write stale, so a CacheOrNetwork read stays a hit', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();

    const read = harness.client.readQuery(infoArtifact(), { id: 1 });
    expect(read.stale).toBe(false);
    expect(read.partial).toBe(false);
    expect(read.source).toBe('cache');
    // a queued local write is not an invalidation, so no read refetches because of it
    expect(harness.operations()).toEqual(['Info']);
    harness.dispose();
  });

  it('reverts the local write when the entry is discarded', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(harness.readSpecies()?.favorite).toBe(true);
    await harness.local.discard(outcome.id);
    expect(harness.readSpecies()?.favorite).toBe(false);
    expect(harness.local.status.pending).toBe(0);
    // the discard is persisted, so a reload does not resurrect it
    expect(decodedSnapshot(harness.adapter.read(DEFAULT_KEY) ?? '').queue).toEqual([]);
    harness.dispose();
  });

  it('refuses to queue after dispose', async () => {
    const harness = createHarness();
    harness.local.dispose();
    await expect(
      harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) }),
    ).rejects.toThrow(/disposed/);
    harness.client.dispose();
  });

  it('delivers immediately when the host is online, and reports the confirmation', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome).toMatchObject({ status: 'confirmed' });
    expect(harness.operations()).toEqual(['Info', 'ToggleFavorite']);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.lastSyncedAt).not.toBeNull();
    // the server's payload landed in the base layer
    expect(harness.client.serialize().records['Species:1']?.['favorite']).toBe(true);
    harness.dispose();
  });
});

describe('the layer stack', () => {
  it('reports a rebuild blocked by another optimistic layer instead of corrupting the stack', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });

    // a plain `client.mutate`-style layer opened above the store's: the storage resolves layers in
    // LIFO order, so the local layer can no longer be replaced
    harness.client.cache.createLayer(true);
    await harness.local.discard(outcome.id);

    expect(errors[0]).toMatch(/another optimistic layer is open/);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });
});
