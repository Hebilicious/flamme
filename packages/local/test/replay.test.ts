/**
 * The queue's replay rules: strict order, a retryable transport failure with backoff, and a GraphQL
 * error that parks the head entry instead of looping.
 */
import { describe, expect, it } from 'vitest';

import { GraphQLHttpError } from '@flamme/runtime';
import type { TransportResponse } from '@flamme/runtime';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  setNameData,
  speciesData,
  toggleData,
  togglePayload,
} from './fixture/harness.js';
import { decodedSnapshot } from './helpers.js';

/** Runs a query so the base layer holds the species record before a test goes offline. */
async function seed(
  harness: ReturnType<typeof createHarness>,
): Promise<void> {
  await harness.client.query(infoArtifact(), { variables: { id: 1 } });
}

describe('replay', () => {
  it('drains in order when connectivity returns', async () => {
    const harness = createHarness();
    await seed(harness);
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(harness.local.status.pending).toBe(2);

    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.operations()).toEqual(['Info', 'SetName', 'ToggleFavorite']);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.queue).toEqual([]);
    expect(harness.local.status.lastSyncedAt).not.toBeNull();
    // the server's names won: both payloads were written into the base layer in order
    expect(harness.readSpecies()?.name).toBe('Ivysaur');
    expect(harness.readSpecies()?.favorite).toBe(true);
    harness.dispose();
  });

  it('retries a transport failure with exponential backoff and succeeds on the retry', async () => {
    const harness = createHarness({ retry: { initialDelayMs: 100, maxDelayMs: 1000, factor: 2 } });
    await seed(harness);
    harness.transport.online = true;
    harness.transport.failNextWith = 'transport';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('queued');
    expect(harness.local.status.pending).toBe(1);
    expect(harness.local.status.error?.kind).toBe('transport');
    expect(harness.scheduled).toHaveLength(1);
    expect(harness.scheduled[0]?.delayMs).toBe(100);
    // the local write is still visible while the retry waits
    expect(harness.readSpecies()?.favorite).toBe(true);

    await harness.fireRetry();
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.error).toBeNull();
    expect(harness.operations()).toEqual(['Info', 'ToggleFavorite', 'ToggleFavorite']);
    harness.dispose();
  });

  it('doubles the delay on each attempt', async () => {
    const harness = createHarness({ retry: { initialDelayMs: 50, maxDelayMs: 1000, factor: 2 } });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    expect(harness.scheduled).toEqual([]);

    // every attempt fails, so the delays double until the ceiling
    harness.transport.online = true;
    harness.transport.script = () => {
      throw new Error('still down');
    };
    await harness.local.flush();
    expect(harness.scheduled[0]?.delayMs).toBe(50);
    await harness.fireRetry();
    expect(harness.scheduled[1]?.delayMs).toBe(100);
    await harness.fireRetry();
    expect(harness.scheduled[2]?.delayMs).toBe(200);
    harness.dispose();
  });

  it('parks the entry once maxAttempts is spent', async () => {
    const harness = createHarness({ maxAttempts: 2, retry: { initialDelayMs: 10 } });
    harness.transport.online = true;
    harness.transport.script = () => {
      throw new Error('down');
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('queued');
    await harness.fireRetry();
    expect(harness.local.status.error?.kind).toBe('transport');
    expect(harness.local.status.error?.message).toMatch(/gave up after 2 attempts/);
    // parked: no timer is left running and no further attempt happens on a new flush
    expect(harness.scheduled.filter((entry) => !entry.cancelled)).toHaveLength(0);
    const calls = harness.transport.calls.length;
    await harness.local.flush();
    expect(harness.transport.calls).toHaveLength(calls);
    harness.dispose();
  });

  it('parks a GraphQL error, reports it, and never loops', async () => {
    const harness = createHarness();
    await seed(harness);
    harness.transport.failNextWith = 'graphql';
    const events: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'parked') {
        events.push(event.payload.error.message);
      }
    });

    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('parked');
    expect(events).toEqual(['the species does not exist']);
    expect(harness.local.status.error).toMatchObject({ kind: 'graphql', mutationId: outcome.id });
    expect(harness.local.status.pending).toBe(1);
    expect(harness.scheduled).toEqual([]);

    // a second flush and a later mutation both leave the parked entry alone: strict FIFO, no retry
    const calls = harness.operations().length;
    await harness.local.flush();
    const later = await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    expect(harness.operations()).toHaveLength(calls);
    expect(later.status).toBe('queued');
    expect(harness.local.status.pending).toBe(2);
    harness.dispose();
  });

  it('re-sends a parked entry only when retry() is called', async () => {
    const harness = createHarness();
    await seed(harness);
    harness.transport.failNextWith = 'graphql';
    const parked = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(parked.status).toBe('parked');
    expect(harness.operations()).toEqual(['Info', 'ToggleFavorite']);

    await harness.local.retry();
    await flushQueue();
    expect(harness.operations()).toEqual(['Info', 'ToggleFavorite', 'ToggleFavorite']);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.error).toBeNull();
    harness.dispose();
  });

  it('lets later entries drain after a discard', async () => {
    const harness = createHarness();
    await seed(harness);
    harness.transport.failNextWith = 'graphql';
    const parked = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    const later = await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    expect(later.status).toBe('queued');

    await harness.local.discard(parked.id);
    await flushQueue();
    expect(harness.local.status.pending).toBe(0);
    expect(harness.operations()).toEqual(['Info', 'ToggleFavorite', 'SetName']);
    // the discarded toggle's local write is gone, the delivered rename is confirmed
    expect(harness.readSpecies()?.favorite).toBe(false);
    expect(harness.readSpecies()?.name).toBe('Ivysaur');
    harness.dispose();
  });

  it('describes a transport that rejects with a non-Error', async () => {
    const harness = createHarness();
    harness.transport.script = () => {
      // a transport may reject with anything at all, not only an Error
      throw 'the network is gone';
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('queued');
    expect(harness.local.status.error?.message).toBe('the network is gone');

    harness.transport.script = () => {
      throw { code: 'ECONNRESET' };
    };
    await harness.fireRetry();
    expect(harness.local.status.error?.message).toBe('[object Object]');
    harness.dispose();
  });

  it('parks a 4xx without a retry timer', async () => {
    const harness = createHarness();
    harness.transport.failNextWith = 'http400';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error).toMatchObject({ kind: 'transport', status: 400 });
    expect(harness.scheduled).toEqual([]);
    harness.dispose();
  });

  it('parks a GraphQL HTTP error without a retry timer', async () => {
    const harness = createHarness();
    harness.transport.script = () => {
      throw new GraphQLHttpError('a graphql body the transport refused', 200, '');
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('parked');
    harness.dispose();
  });

  it('applies a partial success and still surfaces its errors', async () => {
    const harness = createHarness();
    await seed(harness);
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    harness.transport.partialNext = true;
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('confirmed');
    expect(harness.local.status.pending).toBe(0);
    expect(errors).toEqual(['the favourite list is stale']);
    // a partial success does not park the queue: the error is informational
    expect(harness.local.status.error).toBeNull();
    harness.dispose();
  });

  it('treats a response with neither data nor errors as unconfirmable and parks it', async () => {
    const harness = createHarness();
    harness.transport.script = () => ({});
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error?.message).toMatch(/neither data nor errors/);
    harness.dispose();
  });

  it('retries an APQ miss once with the document', async () => {
    const harness = createHarness({ client: { persistedQueries: true } });
    let calls = 0;
    harness.transport.script = (): TransportResponse => {
      calls += 1;
      if (calls === 1) {
        return { errors: [{ message: 'PersistedQueryNotFound' }] };
      }
      return { data: toggleData(true) };
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('confirmed');
    expect(harness.transport.calls.map((call) => call.sentDocument)).toEqual([false, true]);
    harness.dispose();
  });

  it('persists the attempt count so a reload keeps backing off', async () => {
    const harness = createHarness({ retry: { initialDelayMs: 10 } });
    harness.transport.online = true;
    harness.transport.script = () => {
      throw new Error('down');
    };
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    expect(decodedSnapshot(harness.adapter.read(DEFAULT_KEY) ?? '').queue[0]?.attempts).toBe(1);
    harness.dispose();
  });

  it('serialises the payload a replay sends', async () => {
    const harness = createHarness();
    await seed(harness);
    harness.transport.online = false;
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });
    harness.transport.online = true;
    harness.transport.script = (request) => ({ data: setNameData(String(request.variables['name'])) });
    await harness.local.flush();
    expect(harness.transport.calls.at(-1)).toMatchObject({
      operationName: 'SetName',
      variables: { id: 1, name: 'Ivysaur' },
      sentDocument: true,
    });
    expect(harness.readSpecies()?.name).toBe('Ivysaur');
    harness.dispose();
  });

  it('answers a query while a replay is blocked, from the queue', async () => {
    const harness = createHarness();
    harness.transport.script = (request) =>
      request.operationName === 'Info' ? { data: speciesData({ favorite: false }) } : { data: toggleData(true) };
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    // the local read is the queued intent, whatever the server last said
    expect(harness.readSpecies()?.favorite).toBe(true);
    harness.dispose();
  });
});
