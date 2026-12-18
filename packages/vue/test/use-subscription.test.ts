/**
 * `useSubscription` (§8.6).
 *
 * The handle tracks the transport's connection, streams each payload into the cache through the
 * subscription's own selection (so any mounted query or fragment that reads the same record updates),
 * surfaces the payload's errors, reconnects when the variables change, and closes on teardown. A
 * client without a subscription transport gets `connected: false` and one dev warning (FLM3004).
 */
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { SubscribeFn, TransportResponse } from '@flamme-graphql/runtime';

import { createFlamme } from '../src/index.js';
import { resetWarnings } from '../src/dev.js';
import { Info, registerFragments, speciesPayload } from './fakes/artifacts.js';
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
