/**
 * Behaviour 2: `useQuery` (§8.3).
 *
 * The handle is reactive, seeded synchronously at setup, refetches exactly once per variables
 * change, keeps the previous data visible while the new request is in flight, and owns the whole
 * pagination surface (§8.3's "pagination is part of this handle and nothing else").
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref, watch, watchEffect } from 'vue';
import { describe, expect, it } from 'vitest';
import {
  createClient,
  type TransportRequest,
  type TransportResponse,
  type Variables,
} from '@flamme-graphql/runtime';

import { createFlamme, isPending, useQuery } from '../src/index.js';
import {
  Info,
  MovesQuery,
  infoPayload,
  movesPagePayload,
  registerFragments,
  speciesPayload,
} from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';
import MovesPanel from './fixtures/MovesPanel.vue';
import SpeciesPanel from './fixtures/SpeciesPanel.vue';

/** A client with the fixture fragments registered and a plugin to mount a component with. */
function harness(): { client: FakeClient; plugin: ReturnType<typeof createFlamme>['plugin'] } {
  const client = new FakeClient();
  registerFragments(client.cache);
  return { client, plugin: createFlamme({ client: asClient(client) }).plugin };
}

/** The second species payload, so a variables change has something distinct to resolve with. */
function otherSpeciesPayload(): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 2,
      name: 'Ivysaur',
      pokedexNumber: 2,
      favorite: true,
      sprites: { __typename: 'SpeciesSprites', front: '/ivysaur.png' },
    },
  };
}

describe('useQuery', () => {
  it('exposes every field of the §8.3 handle and fetches on mount', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SpeciesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    expect(client.sentRequests).toHaveLength(1);
    expect(client.sentRequests[0]?.request.variables).toEqual({ id: 1 });
    expect(isPending(handle.data.value?.species)).toBe(true);
    expect(handle.fetching.value).toBe(true);
    expect(handle.errors.value).toBeNull();
    expect(handle.partial.value).toBe(true);
    expect(handle.stale.value).toBe(false);
    expect(handle.variables.value).toEqual({ id: 1 });
    expect(handle.pageInfo!.value).toBeNull();
    expect(handle.hasNextPage!.value).toBe(false);
    expect(handle.hasPreviousPage!.value).toBe(false);
    expect(handle.loadingNextPage.value).toBe(false);
    expect(handle.loadingPreviousPage!.value).toBe(false);
    expect(typeof handle.refetch).toBe('function');
    expect(typeof handle.loadNextPage).toBe('function');
    expect(typeof handle.loadPreviousPage!).toBe('function');
    expect(handle.store.subscriberCount).toBe(1);

    client.resolveNext({ data: infoPayload() });
    await flushPromises();

    expect(handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(handle.fetching.value).toBe(false);
    expect(handle.errors.value).toBeNull();
    expect(handle.partial.value).toBe(false);
    expect(handle.store.state.source).toBe('network');
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="panel"]').attributes('data-loading')).toBe('false');
    wrapper.unmount();
  });

  it('refetches exactly once when the variables getter changes, keeping the old data visible', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SpeciesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });

    client.resolveNext({ data: infoPayload() });
    await flushPromises();
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');

    await wrapper.setProps({ id: 2 });

    expect(client.sentRequests).toHaveLength(2);
    expect(client.sentRequests[1]?.request.variables).toEqual({ id: 2 });
    expect(wrapper.vm.handle.variables.value).toEqual({ id: 2 });
    expect(wrapper.vm.handle.fetching.value).toBe(true);
    expect(wrapper.vm.handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="panel"]').attributes('data-fetching')).toBe('true');

    client.resolveNext({ data: otherSpeciesPayload() });
    await flushPromises();

    expect(wrapper.vm.handle.data.value?.species?.name).toBe('Ivysaur');
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Ivysaur');
    expect(client.sentRequests).toHaveLength(2);
    wrapper.unmount();
  });

  it('hides the previous data when keepPreviousData is off', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SpeciesPanel, {
      props: { id: 1, keepPreviousData: false },
      global: { plugins: [plugin] },
    });
    client.resolveNext({ data: infoPayload() });
    await flushPromises();
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Bulbasaur');

    await wrapper.setProps({ id: 2 });

    expect(wrapper.vm.handle.fetching.value).toBe(true);
    expect(isPending(wrapper.vm.handle.data.value?.species)).toBe(true);
    expect(wrapper.get('[data-testid="name"]').text()).toBe('-');

    client.resolveNext({ data: otherSpeciesPayload() });
    await flushPromises();
    expect(wrapper.get('[data-testid="name"]').text()).toBe('Ivysaur');
    wrapper.unmount();
  });

  it('defers the first request to refetch() when fetchOnMount is false', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SpeciesPanel, {
      props: { id: 1, fetchOnMount: false },
      global: { plugins: [plugin] },
    });

    expect(client.sentRequests).toHaveLength(0);

    const refetched = wrapper.vm.handle.refetch();
    expect(client.sentRequests).toHaveLength(1);
    client.resolveNext({ data: infoPayload() });
    await refetched;

    expect(wrapper.vm.handle.data.value?.species?.name).toBe('Bulbasaur');
    wrapper.unmount();
  });

  it('replaces the data on refetch and records no errors on an error response', async () => {
    const { client, plugin } = harness();
    const wrapper = mount(SpeciesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });

    client.resolveNext({ errors: [{ message: 'No Pokémon found with id 1' }], data: null });
    await flushPromises();
    expect(wrapper.vm.handle.errors.value?.[0]?.message).toBe('No Pokémon found with id 1');
    expect(wrapper.vm.handle.data.value?.species ?? null).toBeNull();
    expect(wrapper.get('[data-testid="name"]').text()).toBe('-');

    const refetched = wrapper.vm.handle.refetch();
    client.resolveNext({ data: infoPayload() });
    await refetched;
    await flushPromises();

    expect(wrapper.vm.handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(wrapper.vm.handle.errors.value).toBeNull();
    wrapper.unmount();
  });
});

describe('useQuery pagination', () => {
  it('surfaces pageInfo and appends a page without flipping fetching', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(MovesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    expect(client.sentRequests[0]?.request.artifact).toBe(MovesQuery);
    client.resolveNext({
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          moves: {
            __typename: 'SpeciesMoveConnection',
            edges: [
              {
                __typename: 'SpeciesMoveEdge',
                cursor: 'c1',
                node: { __typename: 'SpeciesMove', id: 'm1', name: 'Tackle' },
              },
              {
                __typename: 'SpeciesMoveEdge',
                cursor: 'c2',
                node: { __typename: 'SpeciesMove', id: 'm2', name: 'Growl' },
              },
            ],
            pageInfo: {
              __typename: 'PageInfo',
              startCursor: 'c1',
              endCursor: 'c2',
              hasNextPage: true,
              hasPreviousPage: false,
            },
          },
        },
      },
    });
    await flushPromises();

    expect(handle.pageInfo!.value).toEqual({
      startCursor: 'c1',
      endCursor: 'c2',
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(handle.hasNextPage!.value).toBe(true);
    expect(wrapper.get('[data-testid="edges"]').text()).toBe('2');

    const pending = handle.loadNextPage();
    expect(handle.loadingNextPage.value).toBe(true);
    await nextTick();
    expect(handle.fetching.value).toBe(false);
    expect(client.sentRequests[1]?.request.variables).toEqual({
      id: 1,
      first: 2,
      after: 'c2',
      last: null,
      before: null,
    });
    expect(wrapper.get('[data-testid="moves"]').attributes('data-loading-next')).toBe('true');

    client.resolveNext({ data: movesPagePayload() });
    await pending;
    await flushPromises();

    expect(handle.loadingNextPage.value).toBe(false);
    expect(handle.hasNextPage!.value).toBe(false);
    expect(handle.pageInfo!.value?.endCursor).toBe('c3');
    expect(wrapper.get('[data-testid="edges"]').text()).toBe('3');
    expect(wrapper.get('[data-testid="end"]').text()).toBe('c3');
    wrapper.unmount();
  });

  it('runs a previous-page request through the same handle', async () => {
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;
    const wrapper = mount(MovesPanel, { props: { id: 1 }, global: { plugins: [plugin] } });
    const handle = wrapper.vm.handle;

    client.resolveNext({
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          moves: {
            __typename: 'SpeciesMoveConnection',
            edges: [],
            pageInfo: {
              __typename: 'PageInfo',
              startCursor: 'c9',
              endCursor: 'c9',
              hasNextPage: false,
              hasPreviousPage: true,
            },
          },
        },
      },
    });
    await flushPromises();
    expect(handle.hasPreviousPage!.value).toBe(true);

    const pending = handle.loadPreviousPage!();
    expect(handle.loadingPreviousPage!.value).toBe(true);
    await nextTick();
    expect(client.sentRequests[1]?.request.variables).toEqual({
      id: 1,
      first: null,
      after: null,
      last: 2,
      before: 'c9',
    });
    client.resolveNext({ data: movesPagePayload() });
    await pending;

    expect(handle.loadingPreviousPage!.value).toBe(false);
    wrapper.unmount();
  });
});

function realClientHarness(fetch: () => Promise<TransportResponse>): {
  readonly client: ReturnType<typeof createClient>;
  readonly flamme: ReturnType<typeof createFlamme>;
} {
  const client = createClient({
    fetch,
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
  });
  return { client, flamme: createFlamme({ client }) };
}

describe('useQuery frame-0 fetching state (real Client)', () => {
  it('sets fetching: true synchronously on frame 0 for an uncached mount and never flashes { fetching: false, data: null }', async () => {
    let resolveFetch: ((response: TransportResponse) => void) | undefined;
    const { flamme } = realClientHarness(
      () =>
        new Promise<TransportResponse>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const observedFrames: Array<{ readonly fetching: boolean; readonly hasData: boolean }> = [];
    let handle!: ReturnType<typeof useQuery<typeof Info>>;

    const Host = defineComponent({
      setup() {
        handle = useQuery(Info, () => ({ id: 1 }));
        watchEffect(
          () => {
            observedFrames.push({
              fetching: handle.fetching.value,
              hasData: handle.data.value !== null,
            });
          },
          { flush: 'sync' },
        );
        return () => {
          const name = handle.data.value?.species?.name;
          return h(
            'div',
            {
              'data-testid': 'loader',
              'data-loading': String(handle.fetching.value && !handle.data.value),
            },
            typeof name === 'string' ? name : 'loading',
          );
        };
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });

    expect(handle.fetching.value).toBe(true);
    expect(wrapper.get('[data-testid="loader"]').attributes('data-loading')).toBe('true');

    await flushPromises();

    expect(resolveFetch).toBeDefined();
    expect(handle.fetching.value).toBe(true);
    expect(observedFrames.every((frame) => frame.fetching || frame.hasData)).toBe(true);

    resolveFetch!({ data: infoPayload() });
    await flushPromises();

    expect(handle.fetching.value).toBe(false);
    expect(handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(wrapper.get('[data-testid="loader"]').attributes('data-loading')).toBe('false');

    wrapper.unmount();
    flamme.dispose();
  });

  it('renders cached hits synchronously with data and fetching: false under CacheOrNetwork', async () => {
    let fetchCount = 0;
    const { client, flamme } = realClientHarness(async () => {
      fetchCount += 1;
      return { data: infoPayload() };
    });
    await client.query(Info, { variables: { id: 1 } });
    expect(fetchCount).toBe(1);

    let frame0Fetching = true;
    let frame0Name: unknown;

    const Host = defineComponent({
      setup() {
        const query = useQuery(Info, () => ({ id: 1 }));
        frame0Fetching = query.fetching.value;
        frame0Name = query.data.value?.species?.name;
        return () => {
          const name = query.data.value?.species?.name;
          return h('div', typeof name === 'string' ? name : '');
        };
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    expect(frame0Fetching).toBe(false);
    expect(frame0Name).toBe('Bulbasaur');
    await flushPromises();
    expect(fetchCount).toBe(1);

    wrapper.unmount();
    flamme.dispose();
  });

  it('keeps fetching: false when disabled or CacheOnly, and never flashes on concurrent shared-store subscribers', async () => {
    let resolveFetch: ((response: TransportResponse) => void) | undefined;
    const { flamme } = realClientHarness(
      () =>
        new Promise<TransportResponse>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    let disabledFetching = true;
    let cacheOnlyFetching = true;
    const secondObserved: Array<{ readonly fetching: boolean; readonly hasData: boolean }> = [];
    let firstHandle!: ReturnType<typeof useQuery<typeof Info>>;
    let secondHandle!: ReturnType<typeof useQuery<typeof Info>>;

    const Host = defineComponent({
      setup() {
        const disabled = useQuery(Info, () => ({ id: 99 }), { enabled: false });
        const cacheOnly = useQuery(Info, () => ({ id: 98 }), { policy: 'CacheOnly' });
        firstHandle = useQuery(Info, () => ({ id: 1 }));
        secondHandle = useQuery(Info, () => ({ id: 1 }));
        disabledFetching = disabled.fetching.value;
        cacheOnlyFetching = cacheOnly.fetching.value;
        watchEffect(
          () => {
            secondObserved.push({
              fetching: secondHandle.fetching.value,
              hasData: secondHandle.data.value !== null,
            });
          },
          { flush: 'sync' },
        );
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    expect(disabledFetching).toBe(false);
    expect(cacheOnlyFetching).toBe(false);
    expect(firstHandle.fetching.value).toBe(true);
    expect(secondHandle.fetching.value).toBe(true);

    await flushPromises();
    expect(resolveFetch).toBeDefined();
    expect(secondObserved.every((frame) => frame.fetching || frame.hasData)).toBe(true);

    resolveFetch!({ data: infoPayload() });
    await flushPromises();
    expect(firstHandle.fetching.value).toBe(false);
    expect(secondHandle.fetching.value).toBe(false);

    wrapper.unmount();
    flamme.dispose();
  });

  it('settles { data, fetching: false } in a single watcher update without pendingFetch flicker and allows synchronous refetch', async () => {
    const resolvers: Array<(response: TransportResponse) => void> = [];
    const { flamme } = realClientHarness(
      () =>
        new Promise<TransportResponse>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const transitions: Array<{ readonly name: string | null; readonly fetching: boolean }> = [];
    const syncTransitions: Array<{ readonly name: string | null; readonly fetching: boolean }> = [];
    const siblingSyncTransitions: Array<{
      readonly name: string | null;
      readonly fetching: boolean;
    }> = [];
    const refetches: Promise<void>[] = [];
    let handle!: ReturnType<typeof useQuery<typeof Info>>;
    let sibling!: ReturnType<typeof useQuery<typeof Info>>;

    const Host = defineComponent({
      setup() {
        handle = useQuery(Info, () => ({ id: 1 }));
        sibling = useQuery(Info, () => ({ id: 1 }));
        watch(
          [handle.data, handle.fetching],
          ([nextData, nextFetching]) => {
            const name = typeof nextData?.species?.name === 'string' ? nextData.species.name : null;
            syncTransitions.push({ name, fetching: nextFetching });
          },
          { flush: 'sync' },
        );
        watch(
          [sibling.data, sibling.fetching],
          ([nextData, nextFetching]) => {
            const name = typeof nextData?.species?.name === 'string' ? nextData.species.name : null;
            siblingSyncTransitions.push({ name, fetching: nextFetching });
          },
          { flush: 'sync' },
        );
        watch([handle.data, handle.fetching], ([nextData, nextFetching]) => {
          const name = typeof nextData?.species?.name === 'string' ? nextData.species.name : null;
          transitions.push({ name, fetching: nextFetching });
          if (!nextFetching && name === 'Bulbasaur' && refetches.length === 0) {
            refetches.push(handle.refetch());
          }
        });
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();
    expect(resolvers).toHaveLength(1);
    transitions.length = 0;
    syncTransitions.length = 0;
    siblingSyncTransitions.length = 0;

    resolvers[0]!({ data: infoPayload() });
    await flushPromises();

    expect(transitions.slice(0, 1)).toEqual([{ name: 'Bulbasaur', fetching: false }]);
    expect(syncTransitions.slice(0, 1)).toEqual([{ name: 'Bulbasaur', fetching: false }]);
    expect(siblingSyncTransitions.slice(0, 1)).toEqual([{ name: 'Bulbasaur', fetching: false }]);
    expect(refetches).toHaveLength(1);
    expect(resolvers).toHaveLength(2);

    resolvers[1]!({ data: infoPayload({ name: 'Ivysaur' }) });
    await Promise.all(refetches);
    await flushPromises();

    expect(handle.data.value?.species?.name).toBe('Ivysaur');
    expect(handle.fetching.value).toBe(false);
    expect(sibling.data.value?.species?.name).toBe('Ivysaur');
    expect(sibling.fetching.value).toBe(false);
    expect(transitions).toEqual([
      { name: 'Bulbasaur', fetching: false },
      { name: 'Bulbasaur', fetching: true },
      { name: 'Ivysaur', fetching: false },
    ]);
    expect(syncTransitions).toEqual([
      { name: 'Bulbasaur', fetching: false },
      { name: 'Bulbasaur', fetching: true },
      { name: 'Ivysaur', fetching: false },
    ]);
    expect(siblingSyncTransitions).toEqual([
      { name: 'Bulbasaur', fetching: false },
      { name: 'Bulbasaur', fetching: true },
      { name: 'Ivysaur', fetching: false },
    ]);

    wrapper.unmount();
    flamme.dispose();
  });

  it('forwards per-operation context and headers into TransportRequest and isolates distinct stores', async () => {
    const seen: TransportRequest[] = [];
    const client = createClient({
      fetch: async (request) => {
        seen.push(request);
        return { data: infoPayload() };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const flamme = createFlamme({ client });

    let first!: ReturnType<typeof useQuery<typeof Info>>;
    let second!: ReturnType<typeof useQuery<typeof Info>>;
    const Host = defineComponent({
      setup() {
        first = useQuery(Info, () => ({ id: 1 }), {
          context: { tenant: 'alpha' },
          headers: { 'x-tenant': 'alpha' },
        });
        second = useQuery(Info, () => ({ id: 1 }), {
          headers: { 'x-tenant': 'beta' },
        });
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(seen).toHaveLength(2);
    expect(seen[0]?.context).toEqual({ tenant: 'alpha' });
    expect(seen[0]?.headers).toEqual({ 'x-tenant': 'alpha' });
    expect(seen[1]?.context).toBeUndefined();
    expect(seen[1]?.headers).toEqual({ 'x-tenant': 'beta' });
    expect(first.store).not.toBe(second.store);

    await first.refetch();
    expect(seen).toHaveLength(3);
    expect(seen[2]?.context).toEqual({ tenant: 'alpha' });
    expect(seen[2]?.headers).toEqual({ 'x-tenant': 'alpha' });

    wrapper.unmount();
    flamme.dispose();
  });

  it('never fires network requests on clearData or invalidation refetch while disabled or before fetchOnMount: false first fetch', async () => {
    const seen: Variables[] = [];
    const flamme = createFlamme({
      fetch: async (request) => {
        seen.push(request.variables);
        const id = Number(request.variables['id'] ?? 1);
        return { data: { species: speciesPayload({ id, name: `species-${id}-${seen.length}` }) } };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    registerFragments(flamme.client.cache);

    flamme.client.cache.write({
      selection: Info.selection,
      variables: { id: 1 },
      data: { species: speciesPayload({ id: 1, name: 'CachedBulbasaur' }) },
    });

    const enabled = ref(false);
    const id = ref(1);
    const cancelFirstInfo = {
      ...Info,
      pluginData: { ...Info.pluginData, dedupe: { cancelFirst: true } },
    };
    let disabledHandle!: ReturnType<typeof useQuery<typeof Info>>;
    let deferredHandle!: ReturnType<typeof useQuery<typeof Info>>;

    const Host = defineComponent({
      setup() {
        disabledHandle = useQuery(cancelFirstInfo, () => ({ id: id.value }), { enabled });
        deferredHandle = useQuery(Info, () => ({ id: 2 }), { fetchOnMount: false });
        return () => h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    expect(seen).toHaveLength(0);
    expect(disabledHandle.data.value?.species?.name).toBe('CachedBulbasaur');

    flamme.client.cache.markTypeStale('Species', { refetch: true });
    flamme.client.flushNow();
    await flushPromises();
    expect(seen).toHaveLength(0);
    expect(disabledHandle.stale.value).toBe(true);

    flamme.client.cache.refresh('Species:1', { refetch: true });
    flamme.client.flushNow();
    await flushPromises();
    expect(seen).toHaveLength(0);

    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toHaveLength(0);
    expect(disabledHandle.data.value).toBeNull();
    expect(deferredHandle.data.value).toBeNull();

    id.value = 7;
    enabled.value = true;
    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toEqual([{ id: 7 }]);
    expect(disabledHandle.data.value?.species?.name).toBe('species-7-1');

    enabled.value = false;
    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toHaveLength(1);
    expect(disabledHandle.data.value).toBeNull();

    flamme.client.cache.write({
      selection: Info.selection,
      variables: { id: 7 },
      data: { species: speciesPayload({ id: 7, name: 'post-clear-cache-write' }) },
    });
    flamme.client.flushNow();
    await flushPromises();
    expect(seen).toHaveLength(1);
    expect(disabledHandle.data.value?.species?.name).toBe('post-clear-cache-write');

    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toHaveLength(1);
    expect(disabledHandle.data.value).toBeNull();

    enabled.value = true;
    id.value = 9;
    await flushPromises();
    expect(seen).toEqual([{ id: 7 }, { id: 9 }]);
    expect(disabledHandle.data.value?.species?.name).toBe('species-9-2');

    await deferredHandle.refetch();
    await flushPromises();
    expect(seen).toEqual([{ id: 7 }, { id: 9 }, { id: 2 }]);
    expect(deferredHandle.data.value?.species?.name).toBe('species-2-3');

    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toHaveLength(5);

    wrapper.unmount();
    flamme.dispose();
  });

  it('tracks auto-refetch eligibility across shared disabled and enabled handles', async () => {
    const seen: Variables[] = [];
    const flamme = createFlamme({
      fetch: async (request) => {
        seen.push(request.variables);
        return { data: { species: speciesPayload({ id: 1, name: `load-${seen.length}` }) } };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    registerFragments(flamme.client.cache);

    let disabledHandle!: ReturnType<typeof useQuery<typeof Info>>;
    const DisabledChild = defineComponent({
      setup() {
        disabledHandle = useQuery(Info, () => ({ id: 1 }), { enabled: false });
        return () => h('span');
      },
    });
    const EnabledChild = defineComponent({
      setup() {
        useQuery(Info, () => ({ id: 1 }), { enabled: true });
        return () => h('span');
      },
    });
    const showEnabled = ref(true);
    const Host = defineComponent({
      setup() {
        return () => h('div', [h(DisabledChild), showEnabled.value ? h(EnabledChild) : null]);
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();
    expect(seen).toHaveLength(1);

    flamme.client.cache.clearData();
    await flushPromises();
    expect(seen).toHaveLength(2);

    showEnabled.value = false;
    await nextTick();
    await flushPromises();

    flamme.client.cache.clearData();
    flamme.client.cache.markTypeStale('Species', { refetch: true });
    flamme.client.flushNow();
    await flushPromises();
    expect(seen).toHaveLength(2);
    expect(disabledHandle.data.value).toBeNull();

    wrapper.unmount();
    flamme.dispose();
  });
});
