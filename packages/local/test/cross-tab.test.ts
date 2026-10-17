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
import type { LocalChannel, LocalChannelFactory } from '../src/index.js';
import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  namePayload,
  togglePayload,
  type Harness,
} from './fixture/harness.js';
import { createDemoTransport, type DemoTransport } from './fixture/transport.js';
import {
  channelHub,
  decodedSnapshot,
  fakeLocks,
  recordingAdapter,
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
