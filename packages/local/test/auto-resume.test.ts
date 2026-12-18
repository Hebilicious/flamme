/**
 * A queue held for credentials resumes by itself once the credentials work again: another request
 * through the client succeeds, or the tab comes back (focus, a visible tab, the network) and the
 * held entry itself is tried once. Nothing is invented: the only probe is the queue's own entry.
 */
import { describe, expect, it } from 'vitest';

import { HttpError } from '@flamme-graphql/runtime';
import type { TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, speciesData, type Harness } from './fixture/harness.js';
import { createDemoTransport } from './fixture/transport.js';
import { channelHub, fakeEventTarget, fakeLocks, recordingAdapter, waitFor } from './helpers.js';

/** How many `ToggleFavorite` requests reached the transport. */
function toggles(harness: Harness): number {
  return harness.operations().filter((name) => name === 'ToggleFavorite').length;
}

/** Queues a toggle that the server refuses with a 401, so the queue is held. */
async function heldToggle(harness: Harness): Promise<void> {
  harness.transport.failNextWith = 'http401';
  await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
  expect(harness.local.status.awaitingCredentials).toBe(true);
}

/** A script that answers `Info` with `refusal` and everything else as the demo server does. */
function refuseInfo(
  harness: Harness,
  refusal: () => TransportResponse,
): (request: TransportRequest) => Promise<TransportResponse> {
  const answer = harness.transport.fetch;
  return async (request) => {
    if (request.operationName === 'Info') {
      return refusal();
    }
    harness.transport.script = null;
    const response = await answer(request, new AbortController().signal);
    harness.transport.script = refuseInfo(harness, refusal);
    return response;
  };
}

describe('resuming after the credentials work again', () => {
  it('delivers the held entry once after an unrelated query succeeds', async () => {
    const harness = createHarness({ withPlugin: true });
    await heldToggle(harness);

    await harness.client.query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' });
    await flushQueue();

    expect(harness.local.status).toMatchObject({
      awaitingCredentials: false,
      pending: 0,
      error: null,
    });
    expect(toggles(harness)).toBe(2);
    expect(harness.transport.executions).toBe(1);
    harness.dispose();
  });

  it('stays held when the unrelated query is refused too, with a 401 or an UNAUTHENTICATED error', async () => {
    const harness = createHarness({ withPlugin: true });
    await heldToggle(harness);

    harness.transport.script = refuseInfo(harness, () => {
      throw new HttpError('sign in', 401, '{}');
    });
    await harness.client
      .query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' })
      .catch(() => undefined);
    harness.transport.script = refuseInfo(harness, () => ({
      data: null,
      errors: [{ message: 'sign in', extensions: { code: 'UNAUTHENTICATED' } }],
    }));
    await harness.client
      .query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' })
      .catch(() => undefined);
    await flushQueue();

    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    expect(toggles(harness)).toBe(1);
    harness.dispose();
  });

  it('does not count the queue’s own refused attempt as another request', async () => {
    const harness = createHarness({ withPlugin: true });
    await heldToggle(harness);
    await flushQueue();

    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    expect(toggles(harness)).toBe(1);
    harness.dispose();
  });

  it('tries the held entry once on focus, on a visible tab and on online, and stays held without looping', async () => {
    const events = fakeEventTarget();
    const harness = createHarness({ events });
    await heldToggle(harness);

    for (const event of ['focus', 'visibilitychange', 'online']) {
      harness.transport.failNextWith = 'http401';
      events.dispatch(event);
      // eslint-disable-next-line no-await-in-loop -- one event, then its one retry
      await flushQueue();
    }

    expect(toggles(harness)).toBe(4);
    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    expect(harness.scheduled.filter((entry) => !entry.cancelled)).toEqual([]);

    events.dispatch('focus');
    await flushQueue();
    expect(toggles(harness)).toBe(5);
    expect(harness.local.status).toMatchObject({ awaitingCredentials: false, pending: 0 });
    harness.dispose();
  });

  it('starts no second try while one is in flight', async () => {
    const events = fakeEventTarget();
    const harness = createHarness({ events });
    await heldToggle(harness);
    const gate: { release?: () => void } = {};
    harness.transport.script = async (): Promise<TransportResponse> => {
      await new Promise<void>((resolve) => {
        gate.release = resolve;
      });
      throw new HttpError('sign in', 401, '{}');
    };

    events.dispatch('focus');
    events.dispatch('focus');
    events.dispatch('online');
    await waitFor(() => toggles(harness) === 2);
    gate.release?.();
    await flushQueue();

    expect(toggles(harness)).toBe(2);
    expect(harness.local.status.awaitingCredentials).toBe(true);
    harness.dispose();
  });

  it('resumes the second tab through the broadcast, and the queue is delivered once', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const channel = channelHub();
    const first = createHarness({ adapter, transport, locks, channel, withPlugin: true });
    const second = createHarness({ adapter, transport, locks, channel, withPlugin: true });
    await heldToggle(first);
    await waitFor(() => second.local.status.awaitingCredentials);

    await first.client.query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' });
    await waitFor(() => !second.local.status.awaitingCredentials);
    await flushQueue();
    await second.local.flush();
    await flushQueue();

    expect(transport.executions).toBe(1);
    expect(first.local.status.pending).toBe(0);
    expect(second.local.status.pending).toBe(0);
    first.dispose();
    second.dispose();
  });

  it('does not lift a hold with a request the previous user made', async () => {
    const harness = createHarness({ withPlugin: true, user: 'ash' });
    const held: { release?: () => void } = {};
    harness.transport.script = async (request): Promise<TransportResponse> => {
      if (request.operationName === 'Info') {
        await new Promise<void>((resolve) => {
          held.release = resolve;
        });
        return { data: speciesData() };
      }
      throw new HttpError('sign in', 401, '{}');
    };
    const late = harness.client.query(infoArtifact(), {
      variables: { id: 1 },
      policy: 'NetworkOnly',
    });
    await waitFor(() => held.release !== undefined);
    await harness.local.setUser('misty');
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(harness.local.status.awaitingCredentials).toBe(true);

    held.release?.();
    await late;
    await flushQueue();

    expect(harness.local.status).toMatchObject({ awaitingCredentials: true, pending: 1 });
    harness.dispose();
  });
});
