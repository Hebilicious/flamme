/**
 * `useSubscription` (§8.6).
 *
 * The handle tracks the transport's connection, streams each payload into the cache through the
 * subscription's own selection (so any mounted query or fragment that reads the same record updates),
 * surfaces the payload's errors, reconnects when the variables change, and closes on teardown. A
 * client without a subscription transport gets `connected: false` and one dev warning (FLM3004).
 */
import { createSSRApp, defineComponent, effectScope, h, nextTick, ref, watch } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import {
  createClient,
  type Artifact,
  type ClientPlugin,
  type SubscribeFn,
  type TransportResponse,
} from '@flamme-graphql/runtime';

import { createFlamme, useSubscription } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import {
  Info,
  SpeciesFavoriteToggled,
  registerFragments,
  speciesPayload,
} from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import LiveFavorite from './fixtures/LiveFavorite.vue';

/** A controllable subscription transport: handlers the test pushes payloads into, and close counts. */
function fakeSubscribe(): {
  subscribe: SubscribeFn;
  handlers: {
    next(value: TransportResponse): void;
    error(error: unknown): void;
    complete(): void;
  }[];
  closes: number;
  requests: string[];
} {
  const handlers: {
    next(value: TransportResponse): void;
    error(error: unknown): void;
    complete(): void;
  }[] = [];
  const requests: string[] = [];
  const state = { closes: 0 };
  const subscribe: SubscribeFn = (request, subscriber) => {
    requests.push(`${request.operationName}:${JSON.stringify(request.variables)}`);
    handlers.push({
      next: (value) => {
        subscriber.next(value);
      },
      error: (error) => {
        subscriber.error(error);
      },
      complete: () => {
        subscriber.complete();
      },
    });
    return () => {
      state.closes += 1;
    };
  };
  return {
    subscribe,
    handlers,
    requests,
    get closes() {
      return state.closes;
    },
  };
}

describe('useSubscription', () => {
  it('connects, streams a payload into the cache and mirrors it on the handle', async () => {
    const transport = fakeSubscribe();
    const client = new FakeClient({ subscribe: transport.subscribe });
    registerFragments(client.cache);
    client.writeArtifact(Info, { species: speciesPayload() }, { id: 1 });
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    expect(transport.requests).toEqual(['SpeciesFavoriteToggled:{"id":1}']);
    expect(handle.connected.value).toBe(true);
    expect(handle.errors.value).toBeNull();

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="live"]').text()).toBe('true');
    expect(handle.data.value?.speciesFavoriteToggled.favorite).toBe(true);
    const favorite = client.readMasked<{ favorite?: unknown }>(
      {
        fields: {
          favorite: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'favorite', visible: true },
        },
      },
      'Species:1',
    );
    expect(favorite?.favorite).toBe(true);

    wrapper.unmount();
    expect(transport.closes).toBe(1);
  });

  it('restarts on clearData(), and drops what the stream opened before it still delivers', async () => {
    const transport = fakeSubscribe();
    const client = new FakeClient({ subscribe: transport.subscribe });
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;
    const favoriteOf = (): unknown =>
      client.readMasked<{ favorite?: unknown }>(
        {
          fields: {
            favorite: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'favorite', visible: true },
          },
        },
        'Species:1',
      )?.favorite;

    client.cache.clearData();
    expect(transport.closes).toBe(1);
    expect(transport.requests).toHaveLength(2);
    expect(handle.connected.value).toBe(true);

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
    });
    transport.handlers[0]?.error(new Error('the previous session ended'));
    await flushPromises();
    expect(favoriteOf()).toBeUndefined();
    expect(handle.errors.value).toBeNull();

    transport.handlers[1]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
    });
    await flushPromises();
    expect(favoriteOf()).toBe(false);
    wrapper.unmount();
    expect(transport.closes).toBe(2);
  });

  it('clears the last payload of a subscription that had already ended when the data is cleared', async () => {
    const transport = fakeSubscribe();
    const client = new FakeClient({ subscribe: transport.subscribe });
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;
    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
    });
    transport.handlers[0]?.complete();
    await flushPromises();
    expect(handle.data.value).not.toBeNull();

    client.cache.clearData();

    expect(handle.data.value).toBeNull();
    expect(handle.errors.value).toBeNull();
    expect(transport.requests).toHaveLength(1);
    wrapper.unmount();
  });

  it('reports the payload errors and closes the transport on teardown', async () => {
    const transport = fakeSubscribe();
    const client = new FakeClient({ subscribe: transport.subscribe });
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    transport.handlers[0]?.error(new Error('socket closed'));

    expect(handle.connected.value).toBe(false);
    expect(handle.errors.value?.[0]?.message).toBe('socket closed');

    handle.close();
    expect(transport.closes).toBe(1);
    wrapper.unmount();
  });

  it('reconnects when the variables change', async () => {
    const transport = fakeSubscribe();
    const client = new FakeClient({ subscribe: transport.subscribe });
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });

    await wrapper.setProps({ id: 2 });

    expect(transport.requests).toEqual([
      'SpeciesFavoriteToggled:{"id":1}',
      'SpeciesFavoriteToggled:{"id":2}',
    ]);
    expect(transport.closes).toBe(1);
    wrapper.unmount();
    expect(transport.closes).toBe(2);
  });

  it('does not report a connection a transport refused synchronously', () => {
    const client = new FakeClient({
      subscribe: (_request, handlers) => {
        handlers.error(new Error('refused'));
        return () => undefined;
      },
    });
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });

    expect(wrapper.vm.handle.connected.value).toBe(false);
    expect(wrapper.vm.handle.errors.value?.[0]?.message).toBe('refused');
    wrapper.unmount();
  });

  it('stays disconnected with one warning when the client has no subscribe transport', () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(LiveFavorite, { props: { id: 1 }, global: { plugins: [plugin] } });

    expect(wrapper.vm.handle.connected.value).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/FLM3004/);

    warn.mockRestore();
    wrapper.unmount();
  });
});

function makeFavoriteSubscriptionHost(
  id: number,
  assign: (handle: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>) => void,
) {
  return defineComponent({
    setup() {
      assign(useSubscription(SpeciesFavoriteToggled, () => ({ id })));
      return () => h('div');
    },
  });
}

describe('useSubscription plugin routing and deduplication (FLM-202)', () => {
  const SPECIES_NAME_SELECTION = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    },
  } as const;

  const FAVORITES_QUERY: Artifact<
    'query',
    { readonly favorites: readonly { readonly id: number; readonly name: string }[] }
  > = {
    name: 'Favorites',
    kind: 'query',
    hash: 'favorites-list-query',
    raw: 'query Favorites { favorites { id name } }',
    rootType: 'Query',
    selection: {
      fields: {
        favorites: {
          type: 'Species',
          modifiers: '[Species!]!',
          keyRaw: 'favorites',
          visible: true,
          list: { name: 'FavoriteSpecies', type: 'Species', connection: false },
          selection: SPECIES_NAME_SELECTION,
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };

  const FAVORITE_ADDED_SUB: Artifact<
    'subscription',
    { readonly favoriteAdded: { readonly id: number; readonly name: string } },
    Record<string, never>
  > = {
    name: 'FavoriteAdded',
    kind: 'subscription',
    hash: 'favorite-added-sub',
    raw: 'subscription FavoriteAdded { favoriteAdded { id name } }',
    rootType: 'Subscription',
    selection: {
      fields: {
        favoriteAdded: {
          type: 'Species',
          modifiers: 'Species!',
          keyRaw: 'favoriteAdded',
          visible: true,
          selection: SPECIES_NAME_SELECTION,
        },
      },
    },
    operations: [
      {
        action: 'insert',
        list: 'FavoriteSpecies',
        position: 'last',
        path: ['favoriteAdded'],
      },
    ],
    stripVariables: [],
    pluginData: {},
  };

  it('routes through subscriptionPlugin so @list operations and ClientPlugin hooks fire', async () => {
    const transport = fakeSubscribe();
    const pluginEvents: string[] = [];
    const telemetryPlugin: ClientPlugin = {
      name: 'telemetry',
      beforeNetwork: (ctx) => {
        pluginEvents.push(`before:${ctx.artifact.name}`);
      },
      end: (ctx) => {
        pluginEvents.push(`end:${ctx.artifact.name}`);
      },
    };
    const client = createClient({
      fetch: async () => ({
        data: {
          favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }],
        },
      }),
      subscribe: transport.subscribe,
      plugins: [telemetryPlugin],
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    await client.query(FAVORITES_QUERY, {});
    const flamme = createFlamme({ client });

    let handle!: ReturnType<typeof useSubscription<typeof FAVORITE_ADDED_SUB>>;
    const Host = defineComponent({
      setup() {
        handle = useSubscription(FAVORITE_ADDED_SUB);
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(pluginEvents).toContain('before:FavoriteAdded');
    expect(pluginEvents).toContain('end:FavoriteAdded');
    expect(handle.connected.value).toBe(true);

    transport.handlers[0]?.next({
      data: {
        favoriteAdded: { __typename: 'Species', id: 25, name: 'Pikachu' },
      },
    });
    await flushPromises();

    expect(handle.data.value?.favoriteAdded.name).toBe('Pikachu');
    const cached = client.readQuery(FAVORITES_QUERY, {});
    expect(cached.data?.favorites.map((entry) => entry.name)).toEqual(['Bulbasaur', 'Pikachu']);

    wrapper.unmount();
    expect(transport.closes).toBe(1);
    flamme.dispose();
  });

  it('deduplicates concurrent callers sharing (client, artifact.hash, variables) and closes only when the last caller unmounts', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      fetch: async () => ({ data: {} }),
      subscribe: transport.subscribe,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const flamme = createFlamme({ client });

    let first!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let second!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let otherVars!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;

    const showFirst = ref(true);
    const showSecond = ref(true);
    const showOther = ref(true);
    const FirstChild = makeFavoriteSubscriptionHost(1, (sub) => {
      first = sub;
    });
    const SecondChild = makeFavoriteSubscriptionHost(1, (sub) => {
      second = sub;
    });
    const OtherChild = makeFavoriteSubscriptionHost(2, (sub) => {
      otherVars = sub;
    });
    const Parent = defineComponent({
      setup() {
        return () =>
          h('div', [
            showFirst.value ? h(FirstChild) : null,
            showSecond.value ? h(SecondChild) : null,
            showOther.value ? h(OtherChild) : null,
          ]);
      },
    });
    const wrapper = mount(Parent, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(transport.requests).toEqual([
      'SpeciesFavoriteToggled:{"id":1}',
      'SpeciesFavoriteToggled:{"id":2}',
    ]);
    expect(first.connected.value).toBe(true);
    expect(second.connected.value).toBe(true);
    expect(otherVars.connected.value).toBe(true);

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
    });
    await flushPromises();
    expect(first.data.value?.speciesFavoriteToggled.favorite).toBe(true);
    expect(second.data.value?.speciesFavoriteToggled.favorite).toBe(true);

    showFirst.value = false;
    await nextTick();
    expect(transport.closes).toBe(0);
    expect(second.connected.value).toBe(true);

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
    });
    await flushPromises();
    expect(second.data.value?.speciesFavoriteToggled.favorite).toBe(false);

    showSecond.value = false;
    await nextTick();
    expect(transport.closes).toBe(1);

    showOther.value = false;
    await nextTick();
    expect(transport.closes).toBe(2);

    wrapper.unmount();
    flamme.dispose();
  });

  it('clears shared data and errors on clearData() and resets stale data when switching to uncached variables', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      fetch: async () => ({ data: {} }),
      subscribe: transport.subscribe,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const flamme = createFlamme({ client });

    const activeId = ref(1);
    const mountLate = ref(false);
    let primary!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let lateJoiner: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>> | undefined;

    const LateChild = makeFavoriteSubscriptionHost(1, (sub) => {
      lateJoiner = sub;
    });
    const Host = defineComponent({
      setup() {
        primary = useSubscription(SpeciesFavoriteToggled, () => ({ id: activeId.value }));
        return () => h('div', [mountLate.value ? h(LateChild) : null]);
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
      errors: [{ message: 'account-1 warning' }],
    });
    await flushPromises();
    expect(primary.data.value?.speciesFavoriteToggled.favorite).toBe(true);
    expect(primary.errors.value?.[0]?.message).toBe('account-1 warning');

    client.cache.clearData();
    expect(primary.data.value).toBeNull();
    expect(primary.errors.value).toBeNull();

    mountLate.value = true;
    await nextTick();
    expect(lateJoiner?.data.value).toBeNull();
    expect(lateJoiner?.errors.value).toBeNull();

    let clearedDuringBroadcast = false;
    watch(
      primary.data,
      (value) => {
        if (value !== null && !clearedDuringBroadcast) {
          clearedDuringBroadcast = true;
          client.cache.clearData();
        }
      },
      { flush: 'sync' },
    );

    transport.handlers[1]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
      errors: [{ message: 'stale-during-clear' }],
    });
    await flushPromises();
    expect(clearedDuringBroadcast).toBe(true);
    expect(primary.data.value).toBeNull();
    expect(primary.errors.value).toBeNull();
    expect(lateJoiner?.data.value).toBeNull();
    expect(lateJoiner?.errors.value).toBeNull();

    transport.handlers[2]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
      errors: [{ message: 'account-2 warning' }],
    });
    await flushPromises();
    expect(primary.data.value?.speciesFavoriteToggled.favorite).toBe(false);
    expect(primary.errors.value?.[0]?.message).toBe('account-2 warning');

    activeId.value = 2;
    await nextTick();
    expect(primary.data.value).toBeNull();
    expect(primary.errors.value).toBeNull();

    wrapper.unmount();
    flamme.dispose();
  });
});

describe('useSubscription SSR guard and lifecycle options (FLM-265)', () => {
  it('is a clean no-op during SSR with no FLM3004 warning, no socket opened, and no transport error', async () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const noTransportClient = createClient({
        fetch: () => Promise.resolve({ data: {} }),
      });
      const noTransportFlamme = createFlamme({ client: noTransportClient });
      let ssrHandle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
      const NoTransportRoot = defineComponent({
        setup() {
          ssrHandle = useSubscription(SpeciesFavoriteToggled, { id: 1 });
          ssrHandle.start();
          ssrHandle.restart();
          ssrHandle.close();
          return () => h('div', String(ssrHandle.connected.value));
        },
      });
      const app1 = createSSRApp(NoTransportRoot);
      app1.use(noTransportFlamme.plugin);
      const html1 = await renderToString(app1);
      noTransportFlamme.dispose();

      expect(html1).toContain('false');
      expect(ssrHandle.connected.value).toBe(false);
      expect(ssrHandle.data.value).toBeNull();
      expect(ssrHandle.errors.value).toBeNull();
      expect(warn).not.toHaveBeenCalled();

      const subscribeSpy = vi.fn<SubscribeFn>(() => () => undefined);
      const transportClient = createClient({
        fetch: () => Promise.resolve({ data: {} }),
        subscribe: subscribeSpy,
      });
      const transportFlamme = createFlamme({ client: transportClient });
      let ssrWithTransport!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
      const WithTransportRoot = defineComponent({
        setup() {
          ssrWithTransport = useSubscription(SpeciesFavoriteToggled, { id: 1 });
          ssrWithTransport.start();
          return () => h('div', String(ssrWithTransport.connected.value));
        },
      });
      const app2 = createSSRApp(WithTransportRoot);
      app2.use(transportFlamme.plugin);
      await renderToString(app2);
      transportFlamme.dispose();

      expect(subscribeSpy).not.toHaveBeenCalled();
      expect(ssrWithTransport.connected.value).toBe(false);
      expect(ssrWithTransport.errors.value).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('pauses and resumes reactively via enabled without opening on variable changes while disabled', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transport.subscribe,
    });
    const flamme = createFlamme({ client });
    const enabled = ref(false);
    const id = ref(1);
    let handle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;

    const Host = defineComponent({
      setup() {
        handle = useSubscription(SpeciesFavoriteToggled, () => ({ id: id.value }), { enabled });
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(transport.requests).toHaveLength(0);
    expect(handle.connected.value).toBe(false);

    id.value = 2;
    await nextTick();
    await flushPromises();
    expect(transport.requests).toHaveLength(0);

    enabled.value = true;
    await nextTick();
    await flushPromises();
    expect(transport.requests).toHaveLength(1);
    expect(handle.connected.value).toBe(true);

    enabled.value = false;
    await nextTick();
    expect(transport.closes).toBe(1);
    expect(handle.connected.value).toBe(false);

    enabled.value = true;
    await nextTick();
    await flushPromises();
    expect(transport.requests).toHaveLength(2);
    expect(handle.connected.value).toBe(true);

    wrapper.unmount();
    expect(transport.closes).toBe(2);
    flamme.dispose();
  });

  it('fires onData for live payloads on shared handles and skips cache seeds and clearData resets', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transport.subscribe,
    });
    client.cache.write({
      selection: SpeciesFavoriteToggled.selection,
      parent: '_ROOT_',
      variables: { id: 1 },
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
    });
    const flamme = createFlamme({ client });

    const seenA: boolean[] = [];
    const seenB: boolean[] = [];
    const mountSecond = ref(false);
    let firstHandle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;

    const Second = defineComponent({
      setup() {
        useSubscription(
          SpeciesFavoriteToggled,
          { id: 1 },
          {
            onData: (payload) => {
              seenB.push(payload.speciesFavoriteToggled.favorite);
            },
          },
        );
        return () => h('div');
      },
    });
    const Host = defineComponent({
      setup() {
        firstHandle = useSubscription(
          SpeciesFavoriteToggled,
          { id: 1 },
          {
            onData: (payload) => {
              seenA.push(payload.speciesFavoriteToggled.favorite);
            },
          },
        );
        return () => h('div', [mountSecond.value ? h(Second) : null]);
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(firstHandle.data.value?.speciesFavoriteToggled.favorite).toBe(false);
    expect(seenA).toEqual([]);

    transport.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
    });
    await flushPromises();
    expect(seenA).toEqual([true]);

    mountSecond.value = true;
    await nextTick();
    expect(seenB).toEqual([]);

    client.cache.clearData();
    expect(seenA).toEqual([true]);
    expect(seenB).toEqual([]);

    transport.handlers[1]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
    });
    await flushPromises();
    expect(seenA).toEqual([true, false]);
    expect(seenB).toEqual([false]);

    wrapper.unmount();
    flamme.dispose();
  });

  it('supports imperative start() and restart() alongside close()', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transport.subscribe,
    });
    const flamme = createFlamme({ client });
    let handle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;

    const Host = defineComponent({
      setup() {
        handle = useSubscription(SpeciesFavoriteToggled, { id: 1 }, { enabled: false });
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(transport.requests).toHaveLength(0);

    handle.start();
    await flushPromises();
    expect(transport.requests).toHaveLength(1);
    expect(handle.connected.value).toBe(true);

    handle.start();
    await flushPromises();
    expect(transport.requests).toHaveLength(1);

    handle.restart();
    await flushPromises();
    expect(transport.closes).toBe(1);
    expect(transport.requests).toHaveLength(2);
    expect(handle.connected.value).toBe(true);

    transport.handlers[1]?.complete();
    expect(handle.connected.value).toBe(false);

    handle.start();
    await flushPromises();
    expect(transport.requests).toHaveLength(3);
    expect(handle.connected.value).toBe(true);

    handle.close();
    expect(transport.closes).toBe(3);
    expect(handle.connected.value).toBe(false);

    wrapper.unmount();
    handle.start();
    handle.restart();
    await flushPromises();
    expect(transport.requests).toHaveLength(3);

    flamme.dispose();
  });

  it('skips closed siblings, isolates throwing onData, and never resurrects a handle disposed during restart()', async () => {
    const transport = fakeSubscribe();
    const client = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transport.subscribe,
    });
    const flamme = createFlamme({ client });
    const seenB: boolean[] = [];
    const seenC: boolean[] = [];
    let handleB!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let handleC!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;

    const Host = defineComponent({
      setup() {
        useSubscription(
          SpeciesFavoriteToggled,
          { id: 1 },
          {
            onData: () => {
              handleB.close();
              throw new Error('listener-a boom');
            },
          },
        );
        handleB = useSubscription(
          SpeciesFavoriteToggled,
          { id: 1 },
          {
            onData: (payload) => {
              seenB.push(payload.speciesFavoriteToggled.favorite);
            },
          },
        );
        handleC = useSubscription(
          SpeciesFavoriteToggled,
          { id: 1 },
          {
            onData: (payload) => {
              seenC.push(payload.speciesFavoriteToggled.favorite);
            },
          },
        );
        return () => h('div');
      },
    });
    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(() => {
      transport.handlers[0]?.next({
        data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true } },
      });
    }).toThrow('listener-a boom');
    expect(seenB).toEqual([]);
    expect(handleB.data.value).toBeNull();
    expect(seenC).toEqual([true]);
    expect(handleC.data.value?.speciesFavoriteToggled.favorite).toBe(true);

    wrapper.unmount();
    flamme.dispose();

    const transportD = fakeSubscribe();
    const clientD = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transportD.subscribe,
    });
    const flammeD = createFlamme({ client: clientD });
    const scope = effectScope();
    let handleD!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    const ChildD = defineComponent({
      setup() {
        scope.run(() => {
          handleD = useSubscription(SpeciesFavoriteToggled, { id: 2 });
          watch(
            handleD.connected,
            (value) => {
              if (!value) {
                scope.stop();
              }
            },
            { flush: 'sync' },
          );
        });
        return () => h('div');
      },
    });
    const wrapperD = mount(ChildD, { global: { plugins: [flammeD.plugin] } });
    await flushPromises();
    const opensBefore = transportD.requests.length;

    handleD.restart();
    await flushPromises();
    expect(transportD.requests).toHaveLength(opensBefore);
    expect(handleD.connected.value).toBe(false);

    wrapperD.unmount();
    flammeD.dispose();

    const transportJoin = fakeSubscribe();
    const clientJoin = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: transportJoin.subscribe,
    });
    const flammeJoin = createFlamme({ client: clientJoin });
    let seedHandle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let joinHandle!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    const joinScope = effectScope();
    const JoinHost = defineComponent({
      setup() {
        seedHandle = useSubscription(SpeciesFavoriteToggled, { id: 3 });
        joinScope.run(() => {
          joinHandle = useSubscription(SpeciesFavoriteToggled, { id: 3 }, { enabled: false });
          watch(
            joinHandle.data,
            (value) => {
              if (value !== null) {
                joinScope.stop();
              }
            },
            { flush: 'sync' },
          );
        });
        return () => h('div');
      },
    });
    const wrapperJoin = mount(JoinHost, { global: { plugins: [flammeJoin.plugin] } });
    await flushPromises();
    transportJoin.handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 3, favorite: true } },
    });
    await flushPromises();
    expect(seedHandle.connected.value).toBe(true);

    joinHandle.start();
    expect(joinHandle.connected.value).toBe(false);

    wrapperJoin.unmount();
    flammeJoin.dispose();
  });

  it('forwards context and headers and avoids restarting when a variables getter returns structurally equal objects', async () => {
    const requests: Array<{
      readonly variables: Record<string, unknown>;
      readonly context?: Readonly<Record<string, unknown>>;
      readonly headers?: Readonly<Record<string, string>>;
    }> = [];
    const client = createClient({
      keys: { Species: ['id'] },
      fetch: () => Promise.resolve({ data: {} }),
      subscribe: (request) => {
        requests.push({
          variables: request.variables,
          ...(request.context === undefined ? {} : { context: request.context }),
          ...(request.headers === undefined ? {} : { headers: request.headers }),
        });
        return () => {};
      },
    });
    const flamme = createFlamme({ client });

    const NestedSub: Artifact<
      'subscription',
      { readonly speciesFavoriteToggled: { readonly id: number; readonly favorite: boolean } },
      { readonly id: number; readonly filter: { readonly tags: readonly string[] } }
    > = {
      name: SpeciesFavoriteToggled.name,
      kind: 'subscription',
      hash: 'nested-sub-hash',
      raw: SpeciesFavoriteToggled.raw,
      rootType: SpeciesFavoriteToggled.rootType,
      selection: SpeciesFavoriteToggled.selection,
      stripVariables: [],
      pluginData: {},
    };

    const tick = ref(0);
    const id = ref(1);
    const tag = ref('fire');

    const Host = defineComponent({
      setup() {
        useSubscription(
          NestedSub,
          () =>
            tick.value < 0
              ? { id: -1, filter: { tags: [] } }
              : { id: id.value, filter: { tags: [tag.value] } },
          {
            context: { channel: 'live' },
            headers: { 'x-sub-token': 'tok-1' },
          },
        );
        useSubscription(
          NestedSub,
          () => ({ id: id.value, filter: { tags: [tag.value] } }),
          {
            headers: { 'x-sub-token': 'tok-2' },
          },
        );
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(requests).toHaveLength(2);
    expect(requests[0]?.context).toEqual({ channel: 'live' });
    expect(requests[0]?.headers).toEqual({ 'x-sub-token': 'tok-1' });
    expect(requests[1]?.context).toBeUndefined();
    expect(requests[1]?.headers).toEqual({ 'x-sub-token': 'tok-2' });

    tick.value += 1;
    await flushPromises();
    expect(requests).toHaveLength(2);

    tag.value = 'water';
    await flushPromises();
    expect(requests).toHaveLength(4);
    expect(requests[2]?.variables).toEqual({ id: 1, filter: { tags: ['water'] } });

    wrapper.unmount();
    flamme.dispose();
  });
});
