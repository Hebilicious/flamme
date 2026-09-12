/**
 * Behaviour 1 and the app plugin (§8.1, §8.8): `createHoudini`/`HoudiniVue` provide the client, the
 * detached scope owns the client's effects, disposal is idempotent and `useHoudini()` is loud.
 */
import { mount } from '@vue/test-utils';
import { createApp, defineComponent, h, type App } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HOUDINI_KEY, HoudiniVue, createHoudini, useHoudini } from '../src/index.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import ClientProbe from './fixtures/ClientProbe.vue';
import MissingProvider from './fixtures/MissingProvider.vue';

/** A minimal app that renders one element, for the paths that do not need a component. */
function createAppStub(): App {
  return createApp(defineComponent({ render: () => h('div') }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useHoudini', () => {
  it('throws outside an app instead of returning undefined', () => {
    expect(() => useHoudini()).toThrow(/must be called inside setup\(\) or a plugin install/);
  });

  it('throws with the install hint when the app has no client', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => mount(MissingProvider)).toThrow(
      /no houdini-vue client found; call app\.use\(createHoudini\(\{ … \}\)\.plugin\)/,
    );
    errors.mockRestore();
  });
});

describe('createHoudini', () => {
  it('provides an existing client and exposes it as $houdiniVue', () => {
    const client = new FakeClient();
    const houdini = createHoudini({ client: asClient(client) });

    const wrapper = mount(ClientProbe, { global: { plugins: [houdini.plugin] } });

    expect(wrapper.get('[data-testid="probe"]').text()).toBe('CacheOrNetwork');
    expect(wrapper.vm.client).toBe(client);
    expect(wrapper.vm.$houdiniVue).toBe(client);
    wrapper.unmount();
  });

  it('builds the client inside the detached scope and hydrates before mount', () => {
    const source = new FakeClient();
    const payload = source.serialize();
    const built: FakeClient[] = [];
    const houdini = createHoudini({
      fetch: source.config.fetch,
      hydrate: payload,
      createClient: (config) => {
        const client = new FakeClient({ fetch: config.fetch });
        built.push(client);
        return asClient(client);
      },
    });

    expect(built).toHaveLength(1);
    expect(houdini.scope.active).toBe(true);
    expect(houdini.client).toBe(built[0]);
    // hydration happened before any component could mount
    expect(houdini.client.serialize()).toEqual(payload);
  });

  it('disposes the client and stops the scope on app unmount, idempotently', () => {
    const client = new FakeClient();
    const dispose = vi.spyOn(client, 'dispose');
    const houdini = createHoudini({ client: asClient(client) });
    const app = createAppStub();
    app.use(houdini.plugin);
    app.mount(document.createElement('div'));

    app.unmount();

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(houdini.scope.active).toBe(false);
    houdini.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('builds the client from { fetch } alone (§8.1, review B3)', () => {
    // the entry point every app uses: no explicit factory, the runtime's `createClient` is used
    const app = createHoudini({ fetch: new FakeClient().config.fetch });
    expect(typeof app.client.readQuery).toBe('function');
    app.dispose();
  });
});

describe('HoudiniVue', () => {
  it('installs an existing client into any app', () => {
    const client = new FakeClient();
    const app = createAppStub();
    app.use(HoudiniVue, { client: asClient(client) });

    const wrapper = mount(ClientProbe, {
      global: { plugins: [[HoudiniVue, { client: asClient(client) }]] },
    });

    expect(wrapper.vm.client).toBe(client);
    expect(app.config.globalProperties.$houdiniVue).toBe(client);
    wrapper.unmount();
  });

  it('provides under the documented symbol key', () => {
    const client = new FakeClient();
    const app = createAppStub();
    app.use(HoudiniVue, { client: asClient(client) });

    expect(Symbol.keyFor(HOUDINI_KEY)).toBe('houdini-vue');
  });
});
