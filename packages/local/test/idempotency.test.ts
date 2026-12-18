/**
 * A queued mutation runs once on a server that keeps receipts, however its delivery fails.
 *
 * The demo transport keeps receipts the way `offline.md` asks a server to: a committed result is
 * stored under its idempotency key, a repeated key answers it without running again, and a
 * `replayOnly` request with no receipt answers 404 without running. `executions` counts the times a
 * resolver actually ran, which is the number every test pins to one.
 */
import { describe, expect, it } from 'vitest';

import { HttpError } from '@flamme-graphql/runtime';
import type { TransportResponse } from '@flamme-graphql/runtime';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, toggleData, togglePayload } from './fixture/harness.js';
import { createDemoTransport } from './fixture/transport.js';
import { decodedSnapshot, recordingAdapter } from './helpers.js';

/** Runs a query so the base layer holds the species record. */
async function seed(harness: ReturnType<typeof createHarness>): Promise<void> {
  await harness.client.query(infoArtifact(), { variables: { id: 1 } });
}

/** The extensions of every `ToggleFavorite` request, in order. */
function toggleExtensions(
  harness: ReturnType<typeof createHarness>,
): readonly Readonly<Record<string, unknown>>[] {
  return harness.transport.calls
    .filter((call) => call.operationName === 'ToggleFavorite')
    .map((call) => call.extensions);
}

describe('the idempotency key', () => {
  it('is the entry id, and every attempt of the entry sends the same one', async () => {
    const harness = createHarness({ retry: { initialDelayMs: 10 } });
    await seed(harness);
    harness.transport.failNextWith = 'transport';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await harness.fireRetry();

    expect(toggleExtensions(harness)).toEqual([
      { idempotencyKey: outcome.id },
      { idempotencyKey: outcome.id },
    ]);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('travels in extensions with persisted queries, on the id-only body', async () => {
    const harness = createHarness({ client: { persistedQueries: true } });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    const call = harness.transport.calls.find((entry) => entry.operationName === 'ToggleFavorite');
    expect(call?.sentDocument).toBe(false);
    expect(call?.extensions).toEqual({ idempotencyKey: outcome.id });
    harness.dispose();
  });

  it('is unique across two stores that enqueue at the same clock reading', async () => {
    const first = createHarness({ now: () => 1 });
    const second = createHarness({ now: () => 1 });
    first.transport.online = false;
    second.transport.online = false;
    const one = await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    const two = await second.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(one.id).not.toBe(two.id);
    first.dispose();
    second.dispose();
  });
});

describe('a lost response', () => {
  it('returns the stored result on the retry, and the server runs the mutation once', async () => {
    const harness = createHarness({ retry: { initialDelayMs: 10 } });
    await seed(harness);
    harness.transport.dropNextResponse = true;
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('queued');
    expect(harness.transport.executions).toBe(1);
    expect(harness.transport.server.favorite).toBe(true);

    await harness.fireRetry();

    expect(harness.transport.executions).toBe(1);
    expect(harness.transport.server.favorite).toBe(true);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.readSpecies()?.favorite).toBe(true);
    harness.dispose();
  });

  it('marks the entry sent durably before the request leaves', async () => {
    const harness = createHarness();
    const seen: (boolean | undefined)[] = [];
    harness.transport.script = (request): TransportResponse => {
      const raw = harness.adapter.read(DEFAULT_KEY);
      const stored = raw === null ? [] : decodedSnapshot(raw).queue;
      seen.push(stored.find((entry) => entry.id === request.extensions?.['idempotencyKey'])?.sent);
      return { data: toggleData(true) };
    };
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(seen).toEqual([true]);
    harness.dispose();
  });
});

describe('recovery after a crash in the middle of a delivery', () => {
  it('asks for the receipt with replayOnly, and confirms it without running the mutation again', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const crashed = createHarness({ adapter, transport });
    await seed(crashed);
    transport.dropNextResponse = true;
    const outcome = await crashed.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    crashed.dispose();

    const reloaded = createHarness({ adapter, transport });
    await reloaded.local.restore();
    await flushQueue();

    expect(toggleExtensions(reloaded)).toEqual([
      { idempotencyKey: outcome.id },
      { idempotencyKey: outcome.id, replayOnly: true },
    ]);
    expect(transport.executions).toBe(1);
    expect(reloaded.local.status.pending).toBe(0);
    expect(reloaded.readSpecies()?.favorite).toBe(true);
    reloaded.dispose();
  });

  it('sends the entry for real when the server holds no receipt', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const crashed = createHarness({ adapter, transport });
    transport.failNextWith = 'transport';
    const outcome = await crashed.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    crashed.dispose();
    expect(transport.executions).toBe(0);

    const reloaded = createHarness({ adapter, transport });
    await reloaded.local.restore();
    await flushQueue();

    expect(toggleExtensions(reloaded)).toEqual([
      { idempotencyKey: outcome.id },
      { idempotencyKey: outcome.id, replayOnly: true },
      { idempotencyKey: outcome.id },
    ]);
    expect(transport.executions).toBe(1);
    expect(reloaded.local.status.pending).toBe(0);
    expect(reloaded.local.status.error).toBeNull();
    reloaded.dispose();
  });

  it('parks a 404 that answers an ordinary send, which is not a replay', async () => {
    const harness = createHarness();
    harness.transport.script = (): TransportResponse => {
      throw new HttpError('no such endpoint', 404, '');
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error?.status).toBe(404);
    harness.dispose();
  });
});
