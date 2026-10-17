/**
 * A 401 or 403 is a session problem, not a bad mutation: the entry stays pending and the queue waits
 * for credentials instead of parking or backing off, and `resume()` delivers it.
 */
import { describe, expect, it } from 'vitest';

import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, namePayload, togglePayload } from './fixture/harness.js';

describe('a refused credential', () => {
  it('leaves the entry pending, and a later resume() delivers it', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.failNextWith = 'http401';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('queued');
    expect(harness.local.status.pending).toBe(1);
    expect(harness.local.status.awaitingCredentials).toBe(true);
    expect(harness.local.status.error).toMatchObject({ kind: 'auth', status: 401 });
    expect(harness.scheduled).toEqual([]);
    expect(harness.readSpecies()?.favorite).toBe(true);

    const sent = harness.transport.calls.length;
    await harness.local.flush();
    expect(harness.transport.calls).toHaveLength(sent);

    await harness.local.resume();
    await flushQueue();

    expect(harness.transport.calls).toHaveLength(sent + 1);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.awaitingCredentials).toBe(false);
    expect(harness.local.status.error).toBeNull();
    expect(harness.readSpecies()?.favorite).toBe(true);
    harness.dispose();
  });

  it('holds the entries queued behind it too, and keeps them in order', async () => {
    const harness = createHarness();
    harness.transport.failNextWith = 'http403';
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });

    expect(harness.operations()).toEqual(['ToggleFavorite']);
    expect(harness.local.status.error?.status).toBe(403);
    expect(harness.local.status.pending).toBe(2);

    await harness.local.retry();
    await flushQueue();

    expect(harness.operations()).toEqual(['ToggleFavorite', 'ToggleFavorite', 'SetName']);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.awaitingCredentials).toBe(false);
    harness.dispose();
  });

  it('leaves a parked entry parked when the queue resumes', async () => {
    const harness = createHarness();
    harness.transport.failNextWith = 'graphql';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(outcome.status).toBe('parked');

    await harness.local.resume();

    expect(harness.operations()).toEqual(['ToggleFavorite']);
    expect(harness.local.status.error?.kind).toBe('graphql');
    harness.dispose();
  });
});
