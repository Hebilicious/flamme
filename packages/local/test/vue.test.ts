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
import { LOCAL_KEY, localFirstPlugin, useLocalFirst } from '../src/vue.js';
import type { LocalFirstHandle } from '../src/vue.js';
import { toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, togglePayload } from './fixture/harness.js';
import { recordingAdapter } from './helpers.js';

/** A component that hands its handle to the test and renders the pending count. */
function probeComponent(probe: { handle: LocalFirstHandle | null }): ReturnType<typeof defineComponent> {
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
    await second.local.hydrate();
    const mounted = mountProbe(second.local);
    expect(mounted.probe.handle?.pending.value).toBe(1);
    mounted.app.unmount();
    second.dispose();
  });
});
