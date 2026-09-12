/**
 * The option and edge paths of the composables: `enabled` pausing, a variables getter that resolves to
 * `null`, `createHoudini`'s guards on the builder path, the dev-only gating of the warnings, the
 * fragment diagnostics for each shape of parent, detached fragment use, and the mutation and
 * subscription error carriers.
 */
import { mount } from '@vue/test-utils';
import { createApp, defineComponent, effectScope, h, type PropType } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createHoudini, isPending, useFragment, useMutation, useSubscription } from '../src/index.js';
import type { Client, ClientConfig, GraphQLResponseError, SubscribeFn } from '@houdini-vue/runtime';
import { resetWarnings, warnOnce } from '../src/dev.js';
import {
  Info,
  SpeciesFavoriteToggled,
  SpriteInfo,
  ToggleFavorite,
  registerFragments,
  speciesPayload,
} from './fakes/artifacts.js';
import type { SpriteInfo$key } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import NoVariablesPanel from './fixtures/NoVariablesPanel.vue';
import OptionPanel from './fixtures/OptionPanel.vue';

/** A subscription transport that never emits; hoisted because it captures nothing. */
const noopSubscribe: SubscribeFn = () => () => undefined;

/** Builds a double from the config `createHoudini` was given; hoisted because it captures nothing. */
function buildClient(config: ClientConfig): Client {
  return asClient(new FakeClient({ fetch: config.fetch }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A client, its plugin and an app that installs it, for the paths that need no component. */
function harness(options: { subscribe?: SubscribeFn } = {}): {
  client: FakeClient;
  app: ReturnType<typeof createApp>;
  scope: ReturnType<typeof effectScope>;
} {
  const client = new FakeClient(options.subscribe === undefined ? {} : { subscribe: options.subscribe });
  registerFragments(client.cache);
  const app = createApp(defineComponent({ render: () => h('div') }));
  app.use(createHoudini({ client: asClient(client) }).plugin);
  return { client, app, scope: effectScope(true) };
}

describe('useQuery options', () => {
  it('pauses without unsubscribing while `enabled` is false, then fetches once it flips', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    const wrapper = mount(OptionPanel, {
      props: { variables: { id: 1 }, enabled: false },
      global: { plugins: [plugin] },
    });

    expect(client.sentRequests).toHaveLength(0);
    // paused, not unsubscribed: the component still holds the store's subscription (the cache
    // subscription itself is installed by the first send, §5.3)
    expect(wrapper.vm.handle.store.subscriberCount).toBe(1);
    expect(wrapper.vm.handle.variables.value).toEqual({ id: 1 });

    await wrapper.setProps({ enabled: true });
    expect(client.sentRequests).toHaveLength(1);
    expect(client.sentRequests[0]?.request.variables).toEqual({ id: 1 });
    wrapper.unmount();
  });

  it('treats a variables getter that resolves to null as no variables yet', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    const wrapper = mount(OptionPanel, {
      props: { variables: null, enabled: true },
      global: { plugins: [plugin] },
    });

    expect(client.sentRequests).toHaveLength(1);
    expect(client.sentRequests[0]?.request.variables).toEqual({});
    expect(wrapper.vm.handle.variables.value).toBeNull();

    await wrapper.setProps({ variables: { id: 2 } });
    expect(client.sentRequests).toHaveLength(2);
    expect(client.sentRequests[1]?.request.variables).toEqual({ id: 2 });
    expect(wrapper.vm.handle.variables.value).toEqual({ id: 2 });
    wrapper.unmount();
  });

  it('reports `variables: null` when the artifact is called without variables', () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    const wrapper = mount(NoVariablesPanel, { global: { plugins: [plugin] } });

    expect(wrapper.vm.handle.variables.value).toBeNull();
    expect(client.sentRequests[0]?.request.variables).toEqual({});
    wrapper.unmount();
  });

  it('does not refetch when the variables getter returns an equal object', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;
    const wrapper = mount(OptionPanel, {
      props: { variables: { id: 1 }, enabled: true },
      global: { plugins: [plugin] },
    });
    expect(client.sentRequests).toHaveLength(1);

    // a new object with the same contents is the same request, not a second one
    await wrapper.setProps({ variables: { id: 1 } });

    expect(client.sentRequests).toHaveLength(1);
    expect(client.observeCalls).toHaveLength(1);
    wrapper.unmount();
  });

  it('creates a fresh store after a remount', () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createHoudini({ client: asClient(client) }).plugin;

    const first = mount(NoVariablesPanel, { global: { plugins: [plugin] } });
    first.unmount();
    const second = mount(NoVariablesPanel, { global: { plugins: [plugin] } });

    expect(client.observeCalls).toHaveLength(2);
    expect(client.cache.subscriptions.size).toBe(1);
    second.unmount();
    expect(client.cache.subscriptions.size).toBe(0);
  });
});

describe('createHoudini guards', () => {
  it('forwards every configured field to the client factory', () => {
    const seen: ClientConfig[] = [];
    const cache = new FakeClient().cache;
    const subscribe = noopSubscribe;
    const houdini = createHoudini({
      createClient: (config) => {
        seen.push(config);
        return asClient(new FakeClient({ fetch: config.fetch }));
      },
      fetch: new FakeClient().config.fetch,
      subscribe,
      cache,
      plugins: [],
      cachePolicy: 'CacheOnly',
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      scalars: { DateTime: { unmarshal: (value) => value } },
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      subscribe,
      cache,
      plugins: [],
      cachePolicy: 'CacheOnly',
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    expect(seen[0]?.scalars?.['DateTime']).toBeDefined();
    expect(houdini.client).toBeDefined();
    houdini.dispose();
  });

  it('needs a transport to build a client through a factory', () => {
    expect(() => createHoudini({ createClient: buildClient })).toThrow(/needs \{ fetch \}/);
  });

  it('rejects a factory that produces nothing', () => {
    const client = new FakeClient();
    expect(() =>
      createHoudini({
        fetch: client.config.fetch,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate: the guard under test is what a factory returning nothing hits
      createClient: () => undefined as unknown as Client,
      }),
    ).toThrow(/could not create a client/);
  });
});

describe('dev-only warnings', () => {
  it('are silent in a production build', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    resetWarnings();
    vi.stubEnv('DEV', false);

    warnOnce('coverage:production', 'this must not be printed');

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('useFragment diagnostics', () => {
  it('returns null for every shape of parent without the spread', () => {
    resetWarnings();
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, app } = harness();

    // a parent with a string id, one with no id, and one that is not an object at all
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberate: each entry is a shape a JavaScript caller can pass
    const parents = [{ id: 'species-1' }, { name: 'Bulbasaur' }, 42] as unknown as SpriteInfo$key[];
    for (const parent of parents) {
      const handle = app.runWithContext(() =>
        effectScope(true).run(() => useFragment(() => parent, SpriteInfo)),
      );
      expect(handle?.data.value).toBeNull();
      expect(handle?.pending.value).toBe(false);
    }

    // one warning per fragment, not per call (warnOnce), and no subscription was left behind
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(String(warnings.mock.calls[0]?.[0])).toMatch(/HV4002/);
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('keeps the fragment read when a parent object carries the same reference', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createHoudini({ client: asClient(client) }).plugin;

    const parent = client.readMasked<{ species?: SpriteInfo$key }>(Info.selection, '_ROOT_', { id: 1 })
      ?.species;
    if (parent === undefined) {
      throw new Error('the seeded read produced no masked species');
    }

    const FragmentHost = defineComponent({
      props: { parent: { type: Object as PropType<SpriteInfo$key>, required: true } },
      setup(props) {
        const handle = useFragment(() => props.parent, SpriteInfo);
        return () =>
          h('span', [typeof handle.data.value?.name === 'string' ? handle.data.value.name : 'pending']);
      },
    });

    const wrapper = mount(FragmentHost, { props: { parent }, global: { plugins: [plugin] } });
    expect(wrapper.text()).toBe('Bulbasaur');
    const subscriptionCount = client.cache.subscriptions.size;

    // a new parent object with the *same* ` $fragments` reference re-reads nothing and re-registers
    // nothing: the marker comparison is by value (§8.4)
    await wrapper.setProps({ parent: { ...parent } });

    expect(wrapper.text()).toBe('Bulbasaur');
    expect(client.cache.subscriptions.size).toBe(subscriptionCount);
    wrapper.unmount();
    expect(client.cache.subscriptions.size).toBe(0);
  });

  it('retains detached use with the client', () => {
    resetWarnings();
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, app } = harness();
    const parent: SpriteInfo$key = {
      ' $fragments': { SpriteInfo: { parent: 'Species:1', variables: {} } },
    };

    const species = app.runWithContext(() => useFragment(() => parent, SpriteInfo));

    // the record is absent, so the read is the fragment's loading frame, not `null`
    expect(isPending(species.data.value)).toBe(true);
    expect(client.cache.subscriptions.size).toBe(1);
    expect(
      warnings.mock.calls.some((call) => String(call[0]).includes('outside a component scope')),
    ).toBe(true);

    client.dispose();
    expect(client.cache.subscriptions.size).toBe(0);
  });
});

describe('mutation and subscription error carriers', () => {
  it('reads the errors a rejection carries, and leaves `errors` alone otherwise', async () => {
    const { client, app, scope } = harness();
    const mutation = app.runWithContext(() => scope.run(() => useMutation(ToggleFavorite)));

    const carried = mutation?.mutate({ variables: { id: 1 }, throwOnError: false });
    client.rejectNext(Object.assign(new Error('carrier'), { errors: [{ message: 'inner' }] }));
    await carried;
    expect(mutation?.errors.value?.[0]?.message).toBe('inner');

    const plain = mutation?.mutate({ variables: { id: 1 }, throwOnError: false });
    client.rejectNext(new Error('plain'));
    await plain;
    // the previous list is not overwritten by a rejection that carries none
    expect(mutation?.errors.value).toEqual([{ message: 'inner' } as GraphQLResponseError]);

    const notAnObject = mutation?.mutate({ variables: { id: 1 }, throwOnError: false });
    client.rejectNext('a string failure');
    await notAnObject;
    expect(mutation?.errors.value).toEqual([{ message: 'inner' } as GraphQLResponseError]);
  });

  it('marks a subscription disconnected when the transport completes', () => {
    const completions: (() => void)[] = [];
    const { app, scope } = harness({
      subscribe: (_request, handlers) => {
        completions.push(() => {
          handlers.complete();
        });
        return () => undefined;
      },
    });

    const handle = app.runWithContext(() =>
      scope.run(() => useSubscription(SpeciesFavoriteToggled, () => ({ id: 1 }))),
    );
    expect(handle?.connected.value).toBe(true);

    completions[0]?.();
    expect(handle?.connected.value).toBe(false);

    // `close()` is idempotent
    handle?.close();
    handle?.close();
    expect(handle?.connected.value).toBe(false);
  });
});

describe('detached useSubscription', () => {
  it('retains its transport with the client and closes it on dispose', () => {
    resetWarnings();
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let closes = 0;
    const { client, app } = harness({
      subscribe: () => () => {
        closes += 1;
      },
    });

    const handle = app.runWithContext(() => useSubscription(SpeciesFavoriteToggled, () => ({ id: 1 })));

    expect(handle?.connected.value).toBe(true);
    expect(
      warnings.mock.calls.some((call) => String(call[0]).includes('outside a component scope')),
    ).toBe(true);

    client.dispose();

    expect(closes).toBe(1);
    expect(handle?.connected.value).toBe(false);
  });
});

describe('the fixtures', () => {
  it('expose the artifact kinds the composables dispatch on', () => {
    expect(Info.kind).toBe('query');
    expect(ToggleFavorite.kind).toBe('mutation');
    expect(SpeciesFavoriteToggled.kind).toBe('subscription');
    expect(SpriteInfo.kind).toBe('fragment');
  });
});
