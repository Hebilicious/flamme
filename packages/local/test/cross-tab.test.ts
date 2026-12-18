/**
 * Two tabs on one adapter key: one delivers at a time, neither sends an entry the other confirmed,
 * and each tab's status and optimistic layers follow the other's queue changes.
 *
 * A "tab" is a harness: its own client and cache, its own store. The two share the adapter, the
 * transport (the server) and, when coordinated, one fake Web Locks manager and one fake
 * BroadcastChannel hub, which is what two tabs of one browser profile share.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_KEY, createLocalFirst, memoryAdapter } from '../src/index.js';
import type { TransportResponse } from '@flamme-graphql/runtime';
import type { LocalChannel, LocalChannelFactory } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  setNameData,
  toggleData,
  togglePayload,
  type Harness,
} from './fixture/harness.js';
import { createDemoTransport, type DemoTransport } from './fixture/transport.js';
import {
  channelHub,
  decodedSnapshot,
  fakeLocks,
  gate,
  recordingAdapter,
  refusingAdapter,
  waitFor,
  type FakeLocks,
  type RecordingAdapter,
} from './helpers.js';

/** One browser profile: the shared adapter, server, locks and channel. */
interface Profile {
  readonly adapter: RecordingAdapter;
  readonly transport: DemoTransport;
  readonly locks: FakeLocks | null;
  readonly channel: LocalChannelFactory | null;
  tab(): Harness;
}

/** Builds a profile; `coordinated: false` is a host without Web Locks. */
function profile(coordinated = true): Profile {
  const adapter = recordingAdapter();
  const transport = createDemoTransport();
  const locks = coordinated ? fakeLocks() : null;
  const channel = coordinated ? channelHub() : null;
  return {
    adapter,
    transport,
    locks,
    channel,
    tab: () => createHarness({ adapter, transport, locks, channel }),
  };
}

/** The operations the server ran a mutation for, one per request that reached it. */
function mutationCalls(transport: DemoTransport): string[] {
  return transport.calls
    .map((call) => call.operationName)
    .filter((name) => name === 'ToggleFavorite' || name === 'SetName');
}

/** The queue the adapter holds. */
function storedQueue(adapter: RecordingAdapter): readonly string[] {
  const raw = adapter.read(DEFAULT_KEY);
  return raw === null ? [] : decodedSnapshot(raw).queue.map((entry) => entry.id);
}

/** Queues the two demo writes in `tab` while the network is off. */
async function queueOffline(tab: Harness): Promise<void> {
  tab.transport.online = false;
  await tab.local.mutate(setNameArtifact(), {
    variables: { id: 1, name: 'Ivysaur' },
    optimistic: namePayload('Ivysaur'),
  });
  await tab.local.mutate(toggleFavoriteArtifact(), {
    variables: { id: 1 },
    optimistic: togglePayload(true),
  });
  await flushQueue();
}

describe('two tabs, one queue', () => {
  it('delivers each entry to the server exactly once', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    await queueOffline(first);
    await second.local.restore();
    expect(second.local.status.pending).toBe(2);
    expect(second.local.status.coordinated).toBe(true);

    shared.transport.online = true;
    await Promise.all([first.local.flush(), second.local.flush()]);
    await flushQueue();

    expect(mutationCalls(shared.transport)).toEqual(['SetName', 'ToggleFavorite']);
    expect(shared.transport.executions).toBe(2);
    expect(first.local.status.pending).toBe(0);
    expect(second.local.status.pending).toBe(0);
    expect(storedQueue(shared.adapter)).toEqual([]);
    expect(shared.locks?.granted(`${DEFAULT_KEY}:delivery`)).toBe(2);
    first.dispose();
    second.dispose();
  });

  it('delivers the entries both tabs queued, each once, in one shared order', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    shared.transport.online = false;
    await first.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Ivysaur' } });
    await second.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(storedQueue(shared.adapter)).toHaveLength(2);

    shared.transport.online = true;
    await Promise.all([second.local.flush(), first.local.flush()]);
    await flushQueue();

    expect(mutationCalls(shared.transport)).toEqual(['SetName', 'ToggleFavorite']);
    expect(first.local.status.pending).toBe(0);
    expect(second.local.status.pending).toBe(0);
    expect(storedQueue(shared.adapter)).toEqual([]);
    first.dispose();
    second.dispose();
  });

  it('keeps the other tab in step: a queued write shows there, and its confirmation lands there', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    shared.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await waitFor(() => second.local.status.pending === 1);
    expect(second.readSpecies()?.favorite).toBe(true);

    shared.transport.online = true;
    await first.local.flush();
    await waitFor(() => second.local.status.pending === 0);

    expect(mutationCalls(shared.transport)).toEqual(['ToggleFavorite']);
    expect(second.readSpecies()?.favorite).toBe(true);
    expect(second.local.status.lastSyncedAt).not.toBeNull();
    first.dispose();
    second.dispose();
  });

  it('parks and discards in both tabs', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    shared.transport.failNextWith = 'graphql';
    const outcome = await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    expect(outcome.status).toBe('parked');
    await waitFor(() => second.local.status.error?.kind === 'graphql');
    expect(second.local.status.pending).toBe(1);

    await second.local.flush();
    expect(mutationCalls(shared.transport)).toEqual(['ToggleFavorite']);

    await second.local.discard(outcome.id);
    await waitFor(() => first.local.status.pending === 0);
    expect(first.local.status.error).toBeNull();
    expect(storedQueue(shared.adapter)).toEqual([]);
    first.dispose();
    second.dispose();
  });

  it('never drops another tab’s entry when it writes its own snapshot', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const first = createHarness({ adapter, transport, locks });
    const second = createHarness({ adapter, transport, locks });
    transport.online = false;
    const outcome = await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await second.client.query(infoArtifact(), { variables: { id: 1 } }).catch(() => undefined);
    await second.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Ivysaur' } });
    await flushQueue();

    expect(storedQueue(adapter)).toHaveLength(2);
    expect(storedQueue(adapter)[0]).toBe(outcome.id);
    expect(second.local.queue.map((entry) => entry.id)[0]).toBe(outcome.id);
    first.dispose();
    second.dispose();
  });
});

describe('a write is encoded under the storage lock', () => {
  it('keeps the entry another tab queued when two writes of one tab run back to back', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    shared.transport.online = false;
    const queued = await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(storedQueue(shared.adapter)).toEqual([queued.id]);

    await second.client.query(infoArtifact(), { variables: { id: 1 } }).catch(() => undefined);
    await Promise.all([second.local.persist(), second.local.persist()]);

    expect(storedQueue(shared.adapter)).toEqual([queued.id]);
    first.dispose();
    second.dispose();
  });

  it('keeps it across a reload when a retry writes twice in the other tab', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    let queuedId: string | null = null;
    shared.transport.script = async (request): Promise<TransportResponse> => {
      if (request.operationName === 'SetName' && queuedId === null) {
        shared.transport.online = false;
        const outcome = await first.local.mutate(toggleFavoriteArtifact(), {
          variables: { id: 1 },
        });
        queuedId = outcome.id;
        throw new Error('the connection was reset');
      }
      throw new Error('the network is unreachable');
    };
    await second.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Ivysaur' } });
    await flushQueue();
    first.dispose();
    second.dispose();

    const reloaded = profile();
    reloaded.transport.online = false;
    const reopened = createHarness({
      adapter: shared.adapter,
      transport: reloaded.transport,
      locks: reloaded.locks,
      channel: reloaded.channel,
    });
    await reopened.local.restore();
    expect(queuedId).not.toBeNull();
    expect(reopened.local.queue.map((entry) => entry.id)).toContain(queuedId);
    reopened.dispose();
  });

  it('never brings back an entry another tab confirmed', async () => {
    const shared = profile();
    const first = shared.tab();
    shared.transport.online = false;
    const queued = await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    const second = createHarness({
      adapter: shared.adapter,
      transport: shared.transport,
      locks: shared.locks,
    });
    await second.local.restore();
    expect(second.local.queue.map((entry) => entry.id)).toEqual([queued.id]);

    shared.transport.online = true;
    await first.local.flush();
    expect(storedQueue(shared.adapter)).toEqual([]);

    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    await Promise.all([second.local.persist(), second.local.persist()]);

    expect(storedQueue(shared.adapter)).toEqual([]);
    expect(second.local.status.pending).toBe(0);
    first.dispose();
    second.dispose();
  });
});

describe('a confirmation learned from the stored queue', () => {
  it('shows the server’s value in the tab that waited for the lock', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    shared.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(second.readSpecies()?.favorite).toBe(true);

    shared.transport.online = true;
    await Promise.all([first.local.flush(), second.local.flush()]);
    await flushQueue();

    expect(second.local.status.pending).toBe(0);
    expect(second.readSpecies()?.favorite).toBe(shared.transport.server.favorite);
    first.dispose();
    second.dispose();
  });

  it('applies the payload and answers the waiting call without any broadcast', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const first = createHarness({ adapter, transport, locks });
    const second = createHarness({ adapter, transport, locks });
    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    transport.online = false;
    await first.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Ivysaur' } });
    await first.local.mutate(setNameArtifact(), { variables: { id: 1, name: 'Venusaur' } });
    transport.online = true;

    const held = gate();
    let holding = true;
    transport.script = async (request): Promise<TransportResponse> => {
      if (request.operationName === 'SetName') {
        if (holding) {
          holding = false;
          await held.opened;
        }
        return { data: setNameData(String(request.variables['name'])) };
      }
      transport.server.favorite = true;
      return { data: toggleData(true) };
    };
    const delivering = first.local.flush();
    await waitFor(() => transport.calls.length > 1);
    const waiting = second.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await waitFor(() => storedQueue(adapter).length === 3);
    held.open();
    await delivering;
    const outcome = await waiting;

    expect(mutationCalls(transport)).toEqual(['SetName', 'SetName', 'ToggleFavorite']);
    expect(outcome).toEqual({ status: 'confirmed', id: outcome.id, data: toggleData(true) });
    expect(second.readSpecies()?.favorite).toBe(true);
    expect(second.local.status.pending).toBe(0);
    first.dispose();
    second.dispose();
  });
});

/** A clock both tabs read, one tick per reading, so confirmation times are ordered. */
function sharedClock(): () => number {
  let now = 0;
  return () => {
    now += 1;
    return now;
  };
}

/** Queues `count` renames in `tab` while the network is off. */
async function queueRenames(tab: Harness, count: number): Promise<void> {
  tab.transport.online = false;
  for (let index = 0; index < count; index += 1) {
    // eslint-disable-next-line no-await-in-loop -- the queue order is the test's subject
    await tab.local.mutate(setNameArtifact(), {
      variables: { id: 1, name: `n${index}` },
      optimistic: namePayload(`n${index}`),
    });
  }
}

describe('the stored confirmation log', () => {
  it('marks the records stale when more confirmations land than it keeps', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const now = sharedClock();
    const first = createHarness({ adapter, transport, locks, now });
    const second = createHarness({ adapter, transport, locks, now });
    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    await queueRenames(first, 33);
    await second.local.restore();
    expect(second.local.status.pending).toBe(33);
    const confirmed: unknown[] = [];
    second.local.subscribe((event) => {
      if (event.type === 'confirmed') {
        confirmed.push(event.payload.data);
      }
    });

    transport.online = true;
    await first.local.flush();
    await second.local.flush();
    await flushQueue();

    expect(second.local.status.pending).toBe(0);
    expect(confirmed).toHaveLength(32);
    expect(confirmed.every((data) => data !== null)).toBe(true);
    expect(second.client.cache.stale.isStale('Species:1', 'name', 'infinite')).toBe(true);
    first.dispose();
    second.dispose();
  });

  it('keeps the newest confirmations when a tab with an older log writes', async () => {
    const adapter = recordingAdapter();
    const transport = createDemoTransport();
    const locks = fakeLocks();
    const now = sharedClock();
    const first = createHarness({ adapter, transport, locks, now });
    const second = createHarness({ adapter, transport, locks, now });
    await queueRenames(first, 32);
    transport.online = true;
    await first.local.flush();
    await second.local.restore();

    await queueRenames(first, 1);
    transport.online = true;
    await first.local.flush();
    const newest = decodedSnapshot(adapter.read(DEFAULT_KEY) ?? '').confirmed ?? [];
    expect(newest).toHaveLength(32);

    await second.client.query(infoArtifact(), { variables: { id: 1 } });
    await second.local.persist();

    const merged = decodedSnapshot(adapter.read(DEFAULT_KEY) ?? '').confirmed ?? [];
    expect(merged.map((entry) => entry.id)).toEqual(newest.map((entry) => entry.id));
    first.dispose();
    second.dispose();
  });
});

describe('a credentials hold', () => {
  it('reaches the other tab, which sends nothing until the hold is lifted', async () => {
    const shared = profile();
    const first = shared.tab();
    const second = shared.tab();
    shared.transport.failNextWith = 'http401';
    await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await waitFor(() => second.local.status.awaitingCredentials);
    expect(second.local.status.error?.kind).toBe('auth');

    await second.local.flush();
    expect(mutationCalls(shared.transport)).toEqual(['ToggleFavorite']);

    await first.local.resume();
    await waitFor(() => !second.local.status.awaitingCredentials);
    expect(second.local.status.error).toBeNull();
    expect(mutationCalls(shared.transport)).toEqual(['ToggleFavorite', 'ToggleFavorite']);
    first.dispose();
    second.dispose();
  });
});

describe('an entry the adapter refused', () => {
  it('is not announced to the other tab until a write holds it', async () => {
    const disk = refusingAdapter();
    const locks = fakeLocks();
    const channel = channelHub();
    const transport = createDemoTransport();
    const tab = (): Harness => createHarness({ adapter: disk.adapter, transport, locks, channel });
    const first = tab();
    const second = tab();
    transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(second.local.status.pending).toBe(0);

    disk.heal();
    await first.local.persist();
    await waitFor(() => second.local.status.pending === 1);
    first.dispose();
    second.dispose();
  });
});

describe('an entry with no durable record', () => {
  it('is delivered once, by the tab that holds it, while the other tab never learns of it', async () => {
    const disk = refusingAdapter();
    const locks = fakeLocks();
    const channel = channelHub();
    const transport = createDemoTransport();
    const first = createHarness({ adapter: disk.adapter, transport, locks, channel });
    const second = createHarness({ adapter: disk.adapter, transport, locks, channel });
    transport.online = false;
    const outcome = await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(first.local.status).toMatchObject({ pending: 1, durable: false });
    expect(second.local.status.pending).toBe(0);

    transport.online = true;
    await Promise.all([first.local.flush(), second.local.flush()]);
    await flushQueue();

    expect(outcome.status).toBe('queued');
    expect(mutationCalls(transport)).toEqual(['ToggleFavorite']);
    expect(transport.executions).toBe(1);
    expect(first.local.status.pending).toBe(0);
    first.dispose();
    second.dispose();
  });
});

describe('without Web Locks', () => {
  it('reports the fallback, and the idempotency key still keeps the server at one run', async () => {
    const shared = profile(false);
    const first = shared.tab();
    const second = shared.tab();
    await queueOffline(first);
    await second.local.restore();
    expect(second.local.status.coordinated).toBe(false);

    shared.transport.online = true;
    await Promise.all([first.local.flush(), second.local.flush()]);
    await flushQueue();

    expect(mutationCalls(shared.transport).length).toBeGreaterThan(2);
    expect(shared.transport.executions).toBe(2);
    first.dispose();
    second.dispose();
  });
});

/** The hub the stubbed global `BroadcastChannel` opens its channels on. */
const platformHub = channelHub();

/** A `BroadcastChannel` stand-in over {@link platformHub}, for the platform-default test. */
class HubBroadcastChannel implements LocalChannel {
  readonly #channel: LocalChannel;

  constructor(name: string) {
    this.#channel = platformHub(name);
  }

  postMessage(message: unknown): void {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
    this.#channel.postMessage(message);
  }

  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void {
    this.#channel.addEventListener(type, listener);
  }

  close(): void {
    this.#channel.close();
  }
}

describe('the platform defaults', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('take navigator.locks and BroadcastChannel when the host has them', async () => {
    vi.stubGlobal('navigator', { onLine: true, locks: fakeLocks() });
    vi.stubGlobal('BroadcastChannel', HubBroadcastChannel);
    const adapter = memoryAdapter();
    const first = createLocalFirst({ adapter, events: null });
    const second = createLocalFirst({ adapter, events: null });
    expect(first.status.coordinated).toBe(true);
    second.dispose();
    first.dispose();
  });

  it('fall back to one tab without navigator.locks', () => {
    vi.stubGlobal('navigator', { onLine: true });
    const store = createLocalFirst({ adapter: memoryAdapter(), events: null });
    expect(store.status.coordinated).toBe(false);
    store.dispose();
  });

  it('ignore a message they cannot read', async () => {
    const shared = profile();
    const tab = shared.tab();
    const stranger = shared.channel?.(DEFAULT_KEY);
    for (const junk of [
      null,
      'queued',
      { type: 'queued', entry: { id: 1 } },
      { type: 'confirmed' },
      { type: 'parked', id: 'x', error: null },
      { type: 'unknown', id: 'x' },
      { type: 'discarded', id: 'never-queued' },
    ]) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
      stranger?.postMessage(junk);
    }
    await flushQueue();

    expect(tab.local.status.pending).toBe(0);
    expect(tab.local.status.error).toBeNull();
    stranger?.close();
    tab.dispose();
  });
});
