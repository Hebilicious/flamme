/**
 * Behaviour 2: `useQuery` (§8.3).
 *
 * The handle is reactive, seeded synchronously at setup, refetches exactly once per variables
 * change, keeps the previous data visible while the new request is in flight, and owns the whole
 * pagination surface (§8.3's "pagination is part of this handle and nothing else").
 */
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';

import { createFlamme, isPending } from '../src/index.js';
import {
  MovesQuery,
  infoPayload,
  movesPagePayload,
  registerFragments,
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
    // the four-state result: data is the selection's loading branch, not `null`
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

    // one new request, for the new variables only
    expect(client.sentRequests).toHaveLength(2);
    expect(client.sentRequests[1]?.request.variables).toEqual({ id: 2 });
    expect(wrapper.vm.handle.variables.value).toEqual({ id: 2 });
    // the previous data is still visible while the new request is in flight (`keepPreviousData`)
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
    // `keepPreviousData: false`: the panel blanks to the new selection's loading branch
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
              { __typename: 'SpeciesMoveEdge', cursor: 'c1', node: { __typename: 'SpeciesMove', id: 'm1', name: 'Tackle' } },
              { __typename: 'SpeciesMoveEdge', cursor: 'c2', node: { __typename: 'SpeciesMove', id: 'm2', name: 'Growl' } },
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
    // a page request does not flip the query's own `fetching` flag (§8.3)
    expect(handle.fetching.value).toBe(false);
    // the forward page request carries all four cursor arguments (§6.8; `refetch.pageSize` is 2)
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
    // the backward page request carries `last`/`before` with `first`/`after` null (§6.8)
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
