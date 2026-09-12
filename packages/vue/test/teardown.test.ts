/**
 * Behaviours 7 and 8: the teardown contract (§8.10, D6).
 *
 * Mounting and unmounting returns the cache's subscription count to its baseline, an in-flight
 * request is aborted with the last subscriber, two components with the same variables share one
 * store, a detached `effectScope` owns a composable's subscription, and use outside any scope is
 * retained by the client.
 */
import { mount } from '@vue/test-utils';
import { createApp, defineComponent, effectScope, h, type App } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { createHoudini, useQuery } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import {
  Info,
  infoPayload,
  registerFragments,
  speciesPayload,
  type SpeciesPreview$key,
} from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import QueryRow from './fixtures/QueryRow.vue';
import FragmentHost from './fixtures/FragmentHost.vue';
import FragmentInspector from './fixtures/FragmentInspector.vue';
import RowsHost from './fixtures/RowsHost.vue';
import SharedRows from './fixtures/SharedRows.vue';

/** A client with the fixture fragments registered plus an app that installs it. */
function harness(): { client: FakeClient; app: App; plugin: ReturnType<typeof createHoudini>['plugin'] } {
  const client = new FakeClient();
  registerFragments(client.cache);
  const houdini = createHoudini({ client: asClient(client) });
  const app = createApp(defineComponent({ render: () => h('div') }));
  app.use(houdini.plugin);
  app.mount(document.createElement('div'));
  return { client, app, plugin: houdini.plugin };
}

describe('teardown', () => {
  it('returns the subscription count to its baseline after N mounts and unmounts', async () => {
    const { client, plugin } = harness();
    const baseline = client.cache.subscriptions.size;
    expect(baseline).toBe(0);

    const wrapper = mount(RowsHost, { props: { count: 5 }, global: { plugins: [plugin] } });

    // five components, five stores, five cache subscriptions, five requests
    expect(client.cache.subscriptions.size).toBe(5);
    expect(client.observeCalls).toHaveLength(5);
    expect(client.sentRequests).toHaveLength(5);
    expect(client.pendingCount).toBe(5);

    wrapper.unmount();

    // the last subscriber of each store aborts its request and drops its cache subscription
    expect(client.cache.subscriptions.size).toBe(baseline);
    expect(client.pendingCount).toBe(0);
    expect(client.sentRequests.every((entry) => entry.signal.aborted)).toBe(true);
  });

  it('aborts an in-flight request when the component unmounts', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(QueryRow, { props: { id: 1 }, global: { plugins: [plugin] } });

    const signal = client.sentRequests[0]?.signal;
    expect(signal?.aborted).toBe(false);

    wrapper.unmount();

    expect(signal?.aborted).toBe(true);
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('shares one store between two components with the same variables', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SharedRows, { props: { showFirst: true }, global: { plugins: [plugin] } });
    let rows = wrapper.findAllComponents(QueryRow);

    expect(rows).toHaveLength(2);
    expect(client.observeCalls).toHaveLength(1);
    expect(client.sentRequests).toHaveLength(1);
    expect(client.cache.subscriptions.size).toBe(1);
    expect(rows[0]?.vm.handle.store).toBe(rows[1]?.vm.handle.store);

    client.resolveNext({ data: infoPayload() });
    await Promise.resolve();
    expect(rows[0]?.vm.handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(rows[1]?.vm.handle.data.value?.species?.name).toBe('Bulbasaur');

    // the first unmount keeps the shared store alive for the second subscriber (§8.10)
    await wrapper.setProps({ showFirst: false });
    rows = wrapper.findAllComponents(QueryRow);
    expect(rows).toHaveLength(1);
    expect(client.cache.subscriptions.size).toBe(1);
    expect(rows[0]?.vm.handle.data.value?.species?.name).toBe('Bulbasaur');

    wrapper.unmount();
    expect(client.cache.subscriptions.size).toBe(0);
  });
});

/** The masked parent object a fragment child reads its ` $fragments` entry from. */
function parentFor(client: FakeClient, id: number): SpeciesPreview$key {
  const species = client.readMasked<{ species?: SpeciesPreview$key }>(Info.selection, '_ROOT_', { id })
    ?.species;
  if (species === undefined) {
    throw new Error(`no masked species for id ${String(id)}`);
  }
  return species;
}

describe('teardown while the app stays mounted', () => {
  it('drops a fragment subscription when its subtree is removed (M9b)', async () => {
    const { client, plugin } = harness();
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });

    const wrapper = mount(FragmentHost, {
      props: { species: parentFor(client, 1) },
      global: { plugins: [plugin] },
    });
    expect(client.cache.subscriptions.size).toBe(1);
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');

    // the subtree goes away, the app stays mounted: the fragment's subscription must be dropped by
    // its own scope dispose, not by the app-level `client.dispose()` of `wrapper.unmount()`
    await wrapper.setProps({ species: null });
    expect(wrapper.findComponent(FragmentInspector).exists()).toBe(false);
    expect(client.cache.subscriptions.size).toBe(0);

    wrapper.unmount();
  });

});

describe('effectScope awareness', () => {
  it('unsubscribes when a detached scope is stopped', () => {
    const { client, app } = harness();
    const scope = effectScope(true);

    const handle = app.runWithContext(() => scope.run(() => useQuery(Info, () => ({ id: 1 }))));

    expect(handle).toBeDefined();
    expect(client.cache.subscriptions.size).toBe(1);
    expect(client.sentRequests).toHaveLength(1);

    scope.stop();

    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('retains detached use with the client and warns once', () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, app } = harness();

    // no scope at all: a plain function, a test or a route loader
    const handle = app.runWithContext(() => useQuery(Info, () => ({ id: 1 })));

    expect(handle).toBeDefined();
    expect(client.cache.subscriptions.size).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/outside a component scope/);

    client.dispose();

    expect(client.cache.subscriptions.size).toBe(0);
    warn.mockRestore();
  });
});
