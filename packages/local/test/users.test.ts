/**
 * One queue per user: a user's snapshot and pending writes are never loaded, shown or delivered in
 * another user's session, a switch needs no reload, and the server refuses an entry queued for
 * another user even when the app forgot to switch.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEY } from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, speciesData, togglePayload } from './fixture/harness.js';
import { createDemoTransport, type DemoTransport } from './fixture/transport.js';
import {
  channelHub,
  decodedSnapshot,
  fakeLocks,
  gate,
  recordingAdapter,
  waitFor,
} from './helpers.js';

/** The mutations the server was asked to run. */
function mutations(transport: DemoTransport): string[] {
  return transport.calls
    .filter((call) => call.operationName === 'ToggleFavorite')
    .map((call) => String(call.extensions['queuedFor']));
}

describe('a store with a user', () => {
  it('keeps the user’s snapshot under its own key and stamps every entry', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();

    expect(harness.adapter.keys()).toEqual([`${DEFAULT_KEY}:user:ash`]);
    const stored = decodedSnapshot(harness.adapter.read(`${DEFAULT_KEY}:user:ash`) ?? '');
    expect(stored.queue.map((entry) => entry.user)).toEqual(['ash']);
    expect(harness.local.status.user).toBe('ash');

    harness.transport.authenticatedAs = 'ash';
    harness.transport.online = true;
    await harness.local.flush();
    expect(mutations(harness.transport)).toEqual(['ash']);
    harness.dispose();
  });

  it('refuses to queue a write while nobody is signed in', async () => {
    const harness = createHarness({ user: null });
    await expect(
      harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } }),
    ).rejects.toThrow(/no user is signed in/);
    expect(harness.local.status.user).toBeNull();
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('parks an entry the server refuses for another user, and sends nothing after it', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'misty';
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    expect(outcome.status).toBe('parked');
    expect(harness.local.status.error).toMatchObject({ kind: 'user', status: 409 });
    expect(harness.transport.executions).toBe(0);
    expect(harness.scheduled).toEqual([]);
    harness.dispose();
  });
});

describe('switching users without a reload', () => {
  it('shows the next user none of the previous user’s records or writes, and sends none of them', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'ash';
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(harness.readSpecies()?.favorite).toBe(true);

    await harness.local.setUser('misty');
    harness.transport.authenticatedAs = 'misty';
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.local.status).toMatchObject({ user: 'misty', pending: 0, error: null });
    expect(harness.local.queue).toEqual([]);
    expect(harness.readSpecies()).toBeNull();
    expect(mutations(harness.transport)).toEqual([]);
    const ashes = decodedSnapshot(harness.adapter.read(`${DEFAULT_KEY}:user:ash`) ?? '');
    expect(ashes.queue).toHaveLength(1);
    harness.dispose();
  });

  it('delivers the first user’s writes once when they sign back in', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    await harness.local.setUser(null);
    expect(harness.local.status.pending).toBe(0);
    await harness.local.setUser('misty');
    expect(harness.local.status.pending).toBe(0);

    harness.transport.online = true;
    harness.transport.authenticatedAs = 'ash';
    await harness.local.setUser('ash');
    await flushQueue();

    expect(mutations(harness.transport)).toEqual(['ash']);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('stops a delivery in flight, and recovers it with replayOnly when the user is back', async () => {
    const harness = createHarness({ user: 'ash' });
    harness.transport.authenticatedAs = 'ash';
    const held = gate();
    let holding = false;
    const original = harness.transport.script;
    harness.transport.script = async (request) => {
      harness.transport.script = original;
      holding = true;
      await held.opened;
      return harness.transport.fetch(request, new AbortController().signal);
    };
    const pending = harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await waitFor(() => holding);
    await harness.local.setUser('misty');
    held.open();
    const outcome = await pending;
    expect(outcome.status).toBe('queued');

    harness.transport.authenticatedAs = 'ash';
    await harness.local.setUser('ash');
    await flushQueue();

    const extensions = harness.transport.calls.map(
      (call) => call.extensions['replayOnly'] ?? false,
    );
    expect(extensions).toEqual([false, false, true]);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });
});

describe('a query in flight across a user switch', () => {
  it('writes nothing for the next user when it answers after the switch', async () => {
    const harness = createHarness({ user: 'ash' });
    const held = gate();
    harness.transport.script = async () => {
      await held.opened;
      return { data: speciesData({ name: 'Ash’s Bulbasaur', favorite: true }) };
    };
    const query = harness.client.query(infoArtifact(), {
      variables: { id: 1 },
      policy: 'NetworkOnly',
    });
    await waitFor(() => harness.transport.calls.length === 1);

    await harness.local.setUser('misty');
    held.open();
    const result = await query;

    expect(result.errors).toBeNull();
    expect(harness.readSpecies()).toBeNull();

    harness.transport.script = null;
    harness.transport.server.name = 'Misty’s Bulbasaur';
    await harness.client.query(infoArtifact(), { variables: { id: 1 }, policy: 'NetworkOnly' });
    expect(harness.readSpecies()?.name).toBe('Misty’s Bulbasaur');
    harness.dispose();
  });
});

describe('two tabs on two users', () => {
  it('never share a queue, a lock or a message', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const channel = channelHub();
    const first = createHarness({ adapter, transport, locks, channel, user: 'ash' });
    const second = createHarness({ adapter, transport, locks, channel, user: 'misty' });
    transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();

    expect(second.local.status.pending).toBe(0);
    expect(second.readSpecies()).toBeNull();

    transport.online = true;
    transport.authenticatedAs = 'misty';
    await second.local.flush();
    expect(mutations(transport)).toEqual([]);
    expect(locks.granted(`${DEFAULT_KEY}:user:ash:delivery`)).toBe(0);
    expect(adapter.keys().toSorted()).toEqual([`${DEFAULT_KEY}:user:ash`]);
    first.dispose();
    second.dispose();
  });
});
