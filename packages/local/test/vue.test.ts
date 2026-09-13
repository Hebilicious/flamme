/**
 * `@flamme/local/vue`: the app plugin and the reactive handle.
 *
 * The tests mount a real component, so the reactivity under test is Vue's own scheduler and the
 * handle's subscription, not a hand-rolled ref.
 */
import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';

import { DEFAULT_KEY, createLocalFirst, memoryAdapter } from '../src/index.js';
import type { LocalFirst } from '../src/index.js';
import { LOCAL_KEY, localFirstPlugin, useLocalFirst, useLocalMutation } from '../src/vue.js';
import type { LocalFirstHandle } from '../src/vue.js';
import { toggleFavoriteArtifact } from './fixture/documents.js';
import {
  createHarness,
  flushQueue,
  toggleData,
  togglePayload,
  type Harness,
} from './fixture/harness.js';
import { recordingAdapter } from './helpers.js';

/** A component that hands its handle to the test and renders the pending count. */
function probeComponent(probe: {
  handle: LocalFirstHandle | null;
}): ReturnType<typeof defineComponent> {
  return defineComponent({
    name: 'LocalProbe',
    setup() {
      const local = useLocalFirst();
      probe.handle = local;
      return () => h('span', { class: 'pending' }, String(local.pending.value));
    },
  });
}

/** Mounts the probe with the plugin installed and returns the app and the host element. */
function mountProbe(local: LocalFirst): {
  readonly app: App;
  readonly probe: { handle: LocalFirstHandle | null };
  readonly text: () => string;
} {
  const probe: { handle: LocalFirstHandle | null } = { handle: null };
  const app = createApp({ render: () => h(probeComponent(probe)) });
  app.use(localFirstPlugin(local));
  const host = globalThis.document.createElement('div');
  globalThis.document.body.append(host);
  app.mount(host);
  return {
    app,
    probe,
    text: (): string => host.querySelector('.pending')?.textContent ?? '',
  };
}

describe('the vue entry', () => {
  it('throws without the plugin', () => {
    expect(() => useLocalFirst()).toThrow(/no local-first store found/);
  });

  it('provides the store through the app plugin', async () => {
    const harness = createHarness();
    const mounted = mountProbe(harness.local);
    expect(mounted.text()).toBe('0');
    const handle = mounted.probe.handle;
    expect(handle).not.toBeNull();

    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await nextTick();
    await flushQueue();
    await nextTick();
    expect(handle?.pending.value).toBe(1);
    expect(handle?.online.value).toBe(false);
    expect(handle?.queue.value).toHaveLength(1);
    expect(mounted.text()).toBe('1');
    mounted.app.unmount();
    harness.dispose();
  });

  it('reports every status field reactively', async () => {
    const harness = createHarness();
    const mounted = mountProbe(harness.local);
    const handle = mounted.probe.handle;
    expect(handle?.status.value).toEqual(harness.local.status);
    expect(handle?.syncing.value).toBe(false);
    expect(handle?.lastSyncedAt.value).toBeNull();
    expect(handle?.error.value).toBeNull();

    harness.transport.failNextWith = 'graphql';
    const outcome = await handle?.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await nextTick();
    expect(outcome?.status).toBe('parked');
    expect(handle?.error.value?.kind).toBe('graphql');
    expect(handle?.pending.value).toBe(1);

    // the handle's actions delegate to the store
    await handle?.retry();
    await nextTick();
    expect(handle?.pending.value).toBe(0);
    expect(handle?.error.value).toBeNull();
    expect(handle?.lastSyncedAt.value).not.toBeNull();

    await handle?.discard('unknown-id');
    await handle?.flush();
    mounted.app.unmount();
    harness.dispose();
  });

  it('stops updating once the component is unmounted', async () => {
    const harness = createHarness();
    const mounted = mountProbe(harness.local);
    const handle = mounted.probe.handle;
    mounted.app.unmount();
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    // the scope disposed the subscription, so the handle kept the value it had
    expect(handle?.pending.value).toBe(0);
    harness.dispose();
  });

  it('works outside a component scope, through the app context', () => {
    const client = createHarness();
    const app = createApp({ render: () => null });
    app.use(localFirstPlugin(client.local));
    const handle = app.runWithContext(() => useLocalFirst());
    expect(handle.pending.value).toBe(0);
    // no scope was active, so there is nothing to dispose the subscription for
    expect(handle.status.value.online).toBe(true);
    client.dispose();
  });

  it('exposes the injection key the plugin provides', () => {
    const local = createLocalFirst({ adapter: memoryAdapter(), events: null });
    const app = createApp({ render: () => null });
    app.use(localFirstPlugin(local));
    expect(LOCAL_KEY).toBe(Symbol.for('flamme.local'));
    local.dispose();
  });

  it('mounts against a persisted store', async () => {
    const adapter = recordingAdapter();
    const first = createHarness({ adapter });
    first.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    first.dispose();
    expect(adapter.read(DEFAULT_KEY)).not.toBeNull();

    const second = createHarness({ adapter });
    second.transport.online = false;
    await second.local.restore();
    const mounted = mountProbe(second.local);
    expect(mounted.probe.handle?.pending.value).toBe(1);
    mounted.app.unmount();
    second.dispose();
  });
});

/**
 * Holds the next `ToggleFavorite` answer open, so a test can read the world while that delivery is
 * genuinely in flight. `release()` lets the request finish and `arrived()` reports whether the
 * server was reached at all.
 */
function holdToggles(harness: Harness): { release: () => void; arrived: () => boolean } {
  let resolve: (() => void) | null = null;
  let arrived = false;
  const held = new Promise<void>((done) => {
    resolve = done;
  });
  harness.transport.script = async (request) => {
    if (request.operationName !== 'ToggleFavorite') {
      throw new Error(`the gate only holds ToggleFavorite, not ${request.operationName}`);
    }
    arrived = true;
    await held;
    return { data: toggleData(true) };
  };
  return {
    release: () => {
      resolve?.();
    },
    arrived: () => arrived,
  };
}

describe('the local mutation handle', () => {
  it('throws without the plugin', () => {
    expect(() => useLocalMutation()).toThrow(/no local-first store found/);
  });

  it('reports pending only for the call whose own delivery is in flight', async () => {
    const harness = createHarness();
    const mounted = mountProbe(harness.local);
    const gate = holdToggles(harness);
    const first = mounted.app.runWithContext(() => useLocalMutation());
    const second = mounted.app.runWithContext(() => useLocalMutation());

    // the first call's entry is the queue head, so this call's delivery is the one on the wire
    const delivery = first.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(gate.arrived()).toBe(true);
    expect(first.pending.value).toBe(true);

    // the second call queues behind it: its own call is over while the first is still delivering
    const queued = await second.mutate(toggleFavoriteArtifact(), {
      variables: { id: 2 },
      optimistic: togglePayload(true),
    });
    expect(queued.status).toBe('queued');
    expect(second.pending.value).toBe(false);
    expect(second.result.value).toBe(queued);
    // both entries are queued and a delivery pass is running, which is the queue-wide status, not
    // this handle's pending: the second call is waiting for a later pass, not for its own delivery
    expect(harness.local.status.pending).toBe(2);
    expect(harness.local.status.syncing).toBe(true);
    expect(harness.local.queue).toHaveLength(2);

    gate.release();
    const confirmed = await delivery;
    expect(confirmed.status).toBe('confirmed');
    expect(first.pending.value).toBe(false);
    expect(first.result.value).toBe(confirmed);

    // the queue drains the second entry, and neither call reports pending for that pass
    await flushQueue();
    expect(harness.local.status.pending).toBe(0);
    expect(harness.operations()).toEqual(['ToggleFavorite', 'ToggleFavorite']);
    expect(second.pending.value).toBe(false);

    mounted.app.unmount();
    harness.dispose();
  });

  it('reports a parked call as settled, with its entry left in the queue', async () => {
    const harness = createHarness();
    const mounted = mountProbe(harness.local);
    const handle = mounted.app.runWithContext(() => useLocalMutation());
    harness.transport.failNextWith = 'graphql';

    const parked = await handle.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });

    // the call is over: what remains is a queue entry, which is where the app reads it from
    expect(parked.status).toBe('parked');
    expect(handle.pending.value).toBe(false);
    expect(handle.result.value).toBe(parked);
    expect(harness.local.status.pending).toBe(1);
    expect(harness.local.queue[0]?.artifact.name).toBe('ToggleFavorite');
    expect(harness.local.status.error?.message).toBe('the species does not exist');

    // the pass that replays it is the store's, not this call's: the handle stays settled
    await harness.local.retry();
    expect(handle.pending.value).toBe(false);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.error).toBeNull();

    mounted.app.unmount();
    harness.dispose();
  });
});
