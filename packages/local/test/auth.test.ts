/**
 * A 401 or 403 is a session problem, not a bad mutation: the entry stays pending and the queue waits
 * for credentials instead of parking or backing off, and `resume()` delivers it.
 */
import { describe, expect, it } from 'vitest';

import { HttpError } from '@flamme-graphql/runtime';
import type { TransportResponse } from '@flamme-graphql/runtime';

import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  toggleData,
  togglePayload,
} from './fixture/harness.js';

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
    harness.transport.failNextWith = 'http401';
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await harness.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: 'Ivysaur' },
      optimistic: namePayload('Ivysaur'),
    });

    expect(harness.operations()).toEqual(['ToggleFavorite']);
    expect(harness.local.status.error?.status).toBe(401);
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

  it('holds the queue for an UNAUTHENTICATED error answered with 200, and resume() delivers', async () => {
    const harness = createHarness();
    let refused = true;
    harness.transport.script = (): TransportResponse => {
      if (refused) {
        refused = false;
        return {
          data: null,
          errors: [{ message: 'sign in', extensions: { code: 'UNAUTHENTICATED' } }],
        };
      }
      return { data: toggleData(true) };
    };
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('queued');
    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    expect(harness.local.status.error?.kind).toBe('auth');

    await harness.local.resume();
    await flushQueue();
    expect(harness.local.status).toMatchObject({
      awaitingCredentials: false,
      pending: 0,
      error: null,
    });
    harness.dispose();
  });

  it('holds the queue for an UNAUTHENTICATED error whatever the status', async () => {
    const harness = createHarness();
    harness.transport.script = (): TransportResponse => {
      throw new HttpError(
        'bad request',
        400,
        JSON.stringify({
          errors: [{ message: 'sign in', extensions: { code: 'UNAUTHENTICATED' } }],
        }),
      );
    };
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    harness.dispose();
  });

  it('parks a 403 as a rejection the app shows, without holding the queue', async () => {
    const harness = createHarness();
    harness.transport.failNextWith = 'http403';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.awaitingCredentials).toBe(false);
    expect(harness.local.status.error).toMatchObject({ kind: 'forbidden', status: 403 });
    harness.dispose();
  });

  it('parks a FORBIDDEN error the same way', async () => {
    const harness = createHarness();
    harness.transport.script = (): TransportResponse => ({
      data: null,
      errors: [{ message: 'not yours', extensions: { code: 'FORBIDDEN' } }],
    });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.awaitingCredentials).toBe(false);
    expect(harness.local.status.error?.kind).toBe('forbidden');
    harness.dispose();
  });

  it('holds the queue for an UNAUTHENTICATED error that came with data, instead of confirming it', async () => {
    const harness = createHarness();
    harness.transport.script = (): TransportResponse => ({
      data: { toggleFavorite: null },
      errors: [
        {
          message: 'not signed in',
          path: ['toggleFavorite'],
          extensions: { code: 'UNAUTHENTICATED' },
        },
      ],
    });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();

    expect(outcome.status).toBe('queued');
    expect(harness.local.status).toMatchObject({ pending: 1, awaitingCredentials: true });
    harness.dispose();
  });

  it('parks a FORBIDDEN error that came with data, instead of confirming it', async () => {
    const harness = createHarness();
    harness.transport.script = (): TransportResponse => ({
      data: { toggleFavorite: null },
      errors: [
        { message: 'not yours', path: ['toggleFavorite'], extensions: { code: 'FORBIDDEN' } },
      ],
    });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error?.kind).toBe('forbidden');
    harness.dispose();
  });
});
