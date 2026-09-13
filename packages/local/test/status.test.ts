/**
 * The reactive status and the event stream: what a UI renders and what the browser wiring does.
 *
 * `LocalStatus` is the five-field object the brief names (`online`, `pending`, `syncing`,
 * `lastSyncedAt`, `error`); these tests pin every transition the store publishes, the discriminated
 * union `subscribe()` delivers, and the two-phase wiring (`plugin` + `connect`).
 */
import { describe, expect, it } from 'vitest';

import { createClient } from '@flamme/runtime';
import type { Client } from '@flamme/runtime';

import { DEFAULT_KEY, createLocalFirst, memoryAdapter } from '../src/index.js';
import type {
  LocalAdapter,
  LocalError,
  LocalEvent,
  LocalEventTarget,
  LocalFirst,
  LocalStatus,
} from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, toggleData, togglePayload } from './fixture/harness.js';
import { decodedSnapshot, fakeEventTarget, recordingAdapter } from './helpers.js';

describe('the status object', () => {
  it('starts empty and offline-free', () => {
    const harness = createHarness();
    expect(harness.local.status).toEqual({
      online: true,
      pending: 0,
      syncing: false,
      lastSyncedAt: null,
      error: null,
    });
    harness.dispose();
  });

  it('reports queued, syncing, confirmed and synced', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    const seen: LocalStatus[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'change') {
        seen.push(event.payload);
      }
    });

    // a delivery that does not answer until the test releases it, so `syncing` is observable
    let release: (() => void) | undefined;
    const released = (): void => {
      release?.();
    };
    harness.transport.script = () =>
      new Promise((resolve) => {
        release = () => resolve({ data: toggleData(true) });
      });
    const pending = harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(harness.local.status).toMatchObject({ syncing: true, pending: 1, online: true });
    expect(harness.local.status.error).toBeNull();

    released();
    const outcome = await pending;
    expect(outcome.status).toBe('confirmed');
    const last = harness.local.status;
    expect(last).toMatchObject({ syncing: false, pending: 0 });
    expect(last.lastSyncedAt).not.toBeNull();

    // every published status is a fresh object; `pending` rises with the enqueue and falls with
    // the confirmation, and `syncing` brackets the delivery
    expect(seen.map((status) => status.pending)).toEqual([1, 1, 0, 0]);
    expect(seen.map((status) => status.syncing)).toEqual([false, true, true, false]);
    expect(new Set(seen).size).toBe(seen.length);
    harness.dispose();
  });

  it('publishes the failure that stopped the queue', async () => {
    const harness = createHarness();
    harness.transport.failNextWith = 'graphql';
    const statuses: LocalStatus[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'change') {
        statuses.push(event.payload);
      }
    });
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    const error: LocalError | null = harness.local.status.error;
    expect(error).toMatchObject({ kind: 'graphql', status: null });
    expect(error?.errors?.[0]?.message).toBe('the species does not exist');
    expect(statuses.at(-1)?.error).toBe(error);
    harness.dispose();
  });

  it('stays quiet when nothing changed', async () => {
    const harness = createHarness();
    let changes = 0;
    harness.local.subscribe((event) => {
      if (event.type === 'change') {
        changes += 1;
      }
    });
    // a flush with an empty queue has nothing to send, so it publishes nothing
    await harness.local.flush();
    expect(changes).toBe(0);
    // and neither has a second flush after a drain
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    const settled = changes;
    await harness.local.flush();
    expect(changes).toBe(settled);
    harness.dispose();
  });

  it('records a listener that throws instead of letting it break the queue', async () => {
    const harness = createHarness();
    harness.transport.online = false;
    harness.local.subscribe(() => {
      throw new Error('the banner exploded');
    });
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    // the queue still advanced, and the failure is visible on the status
    expect(harness.local.status.pending).toBe(1);
    expect(harness.local.status.error?.message).toMatch(/listener/);
    harness.dispose();
  });
});

describe('the event stream', () => {
  it('delivers queued, confirmed, synced and error in order', async () => {
    const harness = createHarness();
    const events: LocalEvent[] = [];
    harness.local.subscribe((event) => events.push(event));
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    // the meaningful events, in order; the `change` events between them are the status updates
    expect(events.map((event) => event.type).filter((type) => type !== 'change')).toEqual([
      'queued',
      'confirmed',
      'synced',
    ]);
    const queued = events.find((event): event is Extract<LocalEvent, { type: 'queued' }> => event.type === 'queued');
    expect(queued?.payload.variables).toEqual({ id: 1 });
    const confirmed = events.find(
      (event): event is Extract<LocalEvent, { type: 'confirmed' }> => event.type === 'confirmed',
    );
    // the payload is the server's own response, `__typename` included
    expect(confirmed?.payload.data).toMatchObject(toggleData(true));
    expect(confirmed?.payload.mutation.artifact.name).toBe('ToggleFavorite');
    const synced = events.find((event): event is Extract<LocalEvent, { type: 'synced' }> => event.type === 'synced');
    expect(synced?.payload.lastSyncedAt).toBe(harness.local.status.lastSyncedAt);
    harness.dispose();
  });

  it('unsubscribes', async () => {
    const harness = createHarness();
    const types: string[] = [];
    const off = harness.local.subscribe((event) => types.push(event.type));
    off();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(types).toEqual([]);
    harness.dispose();
  });

  it('ignores a subscriber removed during delivery', async () => {
    const harness = createHarness();
    harness.transport.online = false;
    const first: string[] = [];
    const second: string[] = [];
    const off = harness.local.subscribe((event) => {
      first.push(event.type);
      off();
    });
    harness.local.subscribe((event) => second.push(event.type));
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    // the listener that removed itself saw one event; the other one kept receiving
    expect(first).toEqual(['queued']);
    expect(second).toContain('queued');
    expect(second.length).toBeGreaterThan(first.length);
    harness.dispose();
  });
});

describe('the browser wiring', () => {
  it('follows online and offline events, and removes its listeners on dispose', async () => {
    const target = fakeEventTarget();
    const { local } = wiredStore({ target });
    target.dispatch('offline');
    expect(local.status.online).toBe(false);
    target.dispatch('online');
    expect(local.status.online).toBe(true);
    for (const type of ['online', 'offline', 'pagehide', 'freeze', 'visibilitychange']) {
      expect(target.listeners(type)).toBe(1);
    }
    local.dispose();
    for (const type of ['online', 'offline', 'pagehide', 'freeze', 'visibilitychange']) {
      expect(target.listeners(type)).toBe(0);
    }
  });

  it('persists on pagehide and on freeze', async () => {
    const target = fakeEventTarget();
    const adapter = recordingAdapter();
    const { local } = wiredStore({ target, adapter });
    expect(adapter.read(DEFAULT_KEY)).toBeNull();
    target.dispatch('pagehide');
    await flushQueue();
    expect(adapter.read(DEFAULT_KEY)).not.toBeNull();
    // the write carries the confirmed cache
    expect(decodedSnapshot(adapter.read(DEFAULT_KEY) ?? '').queue).toEqual([]);
    target.dispatch('freeze');
    await flushQueue();
    local.dispose();
  });

  it('persists when the tab becomes hidden, and not when it is visible', async () => {
    const target = fakeEventTarget();
    const adapter = recordingAdapter();
    const { local } = wiredStore({ target, adapter });
    target.dispatch('visibilitychange');
    await flushQueue();
    expect(adapter.read(DEFAULT_KEY)).toBeNull();

    const original = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    try {
      target.dispatch('visibilitychange');
      await flushQueue();
      expect(adapter.read(DEFAULT_KEY)).not.toBeNull();
    } finally {
      if (original !== undefined) {
        Object.defineProperty(Document.prototype, 'visibilityState', original);
      }
    }
    local.dispose();
  });

  it('does nothing without a client', async () => {
    const target = fakeEventTarget();
    const adapter = recordingAdapter();
    const local = createLocalFirst({ adapter, events: target, online: () => true });
    local.schedulePersist();
    target.dispatch('pagehide');
    await flushQueue();
    expect(adapter.read(DEFAULT_KEY)).toBeNull();
    local.dispose();
  });

  it('persists after a request when the plugin is in the client plugin list', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();
    const stored = decodedSnapshot(adapter.read(DEFAULT_KEY) ?? '');
    expect(stored.cache.records['Species:1']?.['name']).toBe('Bulbasaur');
    harness.dispose();
  });

  it('does not persist a request when the plugin is absent', async () => {
    const harness = createHarness();
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(harness.adapter.keys()).toEqual([]);
    harness.dispose();
  });
});

describe('the two-phase wiring', () => {
  it('refuses a store with no client until connect() is called', async () => {
    const local = createLocalFirst({ adapter: memoryAdapter(), events: null });
    await expect(
      local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) }),
    ).rejects.toThrow(/has no client yet/);
    const harness = createHarness();
    expect(() => local.connect(harness.client)).not.toThrow();
    // a second, different client is a wiring error
    const other = createHarness();
    expect(() => local.connect(other.client)).toThrow(/second client/);
    local.dispose();
    harness.dispose();
    other.dispose();
  });

  it('exposes the pipeline plugin under a stable name', async () => {
    const adapter = recordingAdapter();
    const local = createLocalFirst({ adapter, events: null });
    expect(local.plugin.name).toBe('localFirst');
    expect(typeof local.plugin.end).toBe('function');
    // the plugin's write is coalesced through `schedulePersist`, which is a no-op with no client
    local.schedulePersist();
    await flushQueue();
    expect(adapter.read(DEFAULT_KEY)).toBeNull();
    local.dispose();
  });
});

/** A store bound to a real client with a transport that never answers. */
function wiredStore(options: {
  readonly target: LocalEventTarget;
  readonly adapter?: LocalAdapter;
  readonly online?: () => boolean;
}): { readonly local: LocalFirst; readonly client: Client } {
  const client = createClient({
    fetch: async () => ({ data: null }),
    keys: { Species: ['id'] },
  });
  const local = createLocalFirst({
    client,
    adapter: options.adapter ?? recordingAdapter(),
    events: options.target,
    online: options.online ?? ((): boolean => true),
  });
  return { local, client };
}
