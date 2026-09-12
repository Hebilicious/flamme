/**
 * Behaviour 1 and the app plugin (§8.1, §8.8): `createFlamme`/`FlammePlugin` provide the client, the
 * detached scope owns the client's effects, disposal is idempotent and `useFlamme()` is loud.
 */
import { mount } from '@vue/test-utils';
import { createApp, defineComponent, h, type App } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FLAMME_KEY, FlammePlugin, createFlamme, useFlamme } from '../src/index.js';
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

describe('useFlamme', () => {
  it('throws outside an app instead of returning undefined', () => {
    expect(() => useFlamme()).toThrow(/must be called inside setup\(\) or a plugin install/);
  });

  it('throws with the install hint when the app has no client', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => mount(MissingProvider)).toThrow(
      /no flamme client found; call app\.use\(createFlamme\(\{ … \}\)\.plugin\)/,
    );
    errors.mockRestore();
  });
});

describe('createFlamme', () => {
  it('provides an existing client and exposes it as $flamme', () => {
    const client = new FakeClient();
    const flamme = createFlamme({ client: asClient(client) });

    const wrapper = mount(ClientProbe, { global: { plugins: [flamme.plugin] } });

    expect(wrapper.get('[data-testid="probe"]').text()).toBe('CacheOrNetwork');
    expect(wrapper.vm.client).toBe(client);
    expect(wrapper.vm.$flamme).toBe(client);
    wrapper.unmount();
  });

  it('builds the client inside the detached scope and hydrates before mount', () => {
    const source = new FakeClient();
    const payload = source.serialize();
    const built: FakeClient[] = [];
    const flamme = createFlamme({
      fetch: source.config.fetch,
      hydrate: payload,
      createClient: (config) => {
        const client = new FakeClient({ fetch: config.fetch });
        built.push(client);
        return asClient(client);
      },
    });

    expect(built).toHaveLength(1);
    expect(flamme.scope.active).toBe(true);
    expect(flamme.client).toBe(built[0]);
    // hydration happened before any component could mount
    expect(flamme.client.serialize()).toEqual(payload);
  });

  it('disposes the client and stops the scope on app unmount, idempotently', () => {
    const client = new FakeClient();
    const dispose = vi.spyOn(client, 'dispose');
    const flamme = createFlamme({ client: asClient(client) });
    const app = createAppStub();
    app.use(flamme.plugin);
    app.mount(document.createElement('div'));

    app.unmount();

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(flamme.scope.active).toBe(false);
    flamme.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('builds the client from { fetch } alone (§8.1, review B3)', () => {
    // the entry point every app uses: no explicit factory, the runtime's `createClient` is used
    const app = createFlamme({ fetch: new FakeClient().config.fetch });
    expect(typeof app.client.readQuery).toBe('function');
    app.dispose();
  });
});

describe('FlammePlugin', () => {
  it('installs an existing client into any app', () => {
    const client = new FakeClient();
    const app = createAppStub();
    app.use(FlammePlugin, { client: asClient(client) });

    const wrapper = mount(ClientProbe, {
      global: { plugins: [[FlammePlugin, { client: asClient(client) }]] },
    });

    expect(wrapper.vm.client).toBe(client);
    expect(app.config.globalProperties.$flamme).toBe(client);
    wrapper.unmount();
  });

  it('provides under the documented symbol key', () => {
    const client = new FakeClient();
    const app = createAppStub();
    app.use(FlammePlugin, { client: asClient(client) });

    expect(Symbol.keyFor(FLAMME_KEY)).toBe('flamme');
  });
});
