import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClient } from '@flamme-graphql/runtime';
import { createFlamme, useQuery, type UseQueryOptions } from '../src/index.js';
import { Info, registerFragments, speciesPayload } from './fakes/artifacts.js';
import { FakeClient, asClient } from './fakes/fake-client.js';

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setVisibility('visible');
});

describe('useQuery polling and focus/reconnect refresh', () => {
  it('polls on pollInterval, pauses while hidden, resumes when visible, and cleans up on unmount', async () => {
    vi.useFakeTimers();
    const docAdd = vi.spyOn(document, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');

    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;

    const Host = defineComponent({
      setup() {
        const query = useQuery(Info, { id: 1 }, { pollInterval: 1_000 });
        return { query };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [plugin] } });
    expect(client.sentRequests).toHaveLength(1);
    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.sentRequests).toHaveLength(2);
    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();

    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.sentRequests).toHaveLength(2);

    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(999);
    expect(client.sentRequests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.sentRequests).toHaveLength(3);
    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();

    wrapper.unmount();

    const addedVisibility = docAdd.mock.calls.filter(
      ([type]) => type === 'visibilitychange',
    ).length;
    const removedVisibility = docRemove.mock.calls.filter(
      ([type]) => type === 'visibilitychange',
    ).length;
    expect(addedVisibility).toBe(1);
    expect(removedVisibility).toBe(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.sentRequests).toHaveLength(3);
  });

  it('never overlaps an in-flight poll and reacts to enabled/pollInterval changes', async () => {
    vi.useFakeTimers();
    const client = new FakeClient();
    registerFragments(client.cache);
    const plugin = createFlamme({ client: asClient(client) }).plugin;

    const enabled = ref(true);
    const interval = ref<number | null>(500);
    const Host = defineComponent({
      setup() {
        const query = useQuery(Info, { id: 1 }, { enabled, pollInterval: interval });
        return { query };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [plugin] } });
    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();
    expect(client.sentRequests).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(500);
    expect(client.sentRequests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.sentRequests).toHaveLength(2);

    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(500);
    expect(client.sentRequests).toHaveLength(3);
    client.resolveNext({ data: { species: speciesPayload({ id: 1 }) } });
    await flushPromises();

    enabled.value = false;
    await flushPromises();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.sentRequests).toHaveLength(3);

    enabled.value = true;
    interval.value = null;
    await flushPromises();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.sentRequests).toHaveLength(3);

    wrapper.unmount();
  });

  it('supports refetchOnFocus and refetchOnReconnect with client defaults, per-query overrides, and listener cleanup', async () => {
    const winAdd = vi.spyOn(window, 'addEventListener');
    const winRemove = vi.spyOn(window, 'removeEventListener');

    let calls = 0;
    const makeFlamme = () => {
      const realClient = createClient({
        fetch: async () => {
          calls += 1;
          return { data: { species: speciesPayload({ id: 1 }) } };
        },
        keys: { Species: ['id'] },
        refetchOnFocus: true,
        refetchOnReconnect: true,
      });
      registerFragments(realClient.cache);
      return createFlamme({ client: realClient });
    };

    const Host = defineComponent({
      props: {
        queryOptions: {
          type: Object as () => UseQueryOptions,
          default: () => ({}),
        },
      },
      setup(props) {
        const query = useQuery(Info, { id: 1 }, props.queryOptions);
        return { query };
      },
      render() {
        return h('div');
      },
    });

    const first = makeFlamme();
    const inherited = mount(Host, { global: { plugins: [first.plugin] } });
    await flushPromises();
    expect(calls).toBe(1);

    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(calls).toBe(2);

    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(calls).toBe(3);

    inherited.unmount();

    const second = makeFlamme();
    const optedOut = mount(Host, {
      props: { queryOptions: { refetchOnFocus: false, refetchOnReconnect: false } },
      global: { plugins: [second.plugin] },
    });
    await flushPromises();
    expect(calls).toBe(4);

    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(calls).toBe(4);

    optedOut.unmount();

    const addedFocus = winAdd.mock.calls.filter(([type]) => type === 'focus').map(([, cb]) => cb);
    const removedFocus = winRemove.mock.calls
      .filter(([type]) => type === 'focus')
      .map(([, cb]) => cb);
    const addedOnline = winAdd.mock.calls.filter(([type]) => type === 'online').map(([, cb]) => cb);
    const removedOnline = winRemove.mock.calls
      .filter(([type]) => type === 'online')
      .map(([, cb]) => cb);
    expect(addedFocus.length).toBeGreaterThan(0);
    expect(removedFocus).toEqual(expect.arrayContaining(addedFocus));
    expect(addedOnline.length).toBeGreaterThan(0);
    expect(removedOnline).toEqual(expect.arrayContaining(addedOnline));
  });

  it('stops timers and listeners without throwing FLM4006 when the client is disposed before unmount', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const realClient = createClient({
      fetch: async () => {
        calls += 1;
        return { data: { species: speciesPayload({ id: 1 }) } };
      },
      keys: { Species: ['id'] },
    });
    registerFragments(realClient.cache);
    const flamme = createFlamme({ client: realClient });

    const Host = defineComponent({
      setup() {
        const query = useQuery(
          Info,
          { id: 1 },
          { pollInterval: 500, refetchOnFocus: true, refetchOnReconnect: true },
        );
        return { query };
      },
      render() {
        return h('div');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();
    expect(calls).toBe(1);

    realClient.dispose();
    await vi.advanceTimersByTimeAsync(2_000);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(calls).toBe(1);

    wrapper.unmount();
  });

  it('registers at most one client disposal hook across repeated mounts and unmounts', async () => {
    const realClient = createClient({
      fetch: async () => ({ data: { species: speciesPayload({ id: 1 }) } }),
      keys: { Species: ['id'] },
    });
    registerFragments(realClient.cache);
    const retainSpy = vi.spyOn(realClient, 'retain');
    const flamme = createFlamme({ client: realClient });

    const Child = defineComponent({
      setup() {
        const query = useQuery(Info, { id: 1 }, { pollInterval: 500 });
        return { query };
      },
      render() {
        return h('span');
      },
    });

    const show = ref(true);
    const Host = defineComponent({
      render() {
        return h('div', show.value ? [h(Child)] : []);
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    const toggleOnce = async (): Promise<void> => {
      show.value = false;
      await nextTick();
      show.value = true;
      await nextTick();
      await flushPromises();
    };
    await toggleOnce();
    await toggleOnce();
    await toggleOnce();
    await toggleOnce();

    expect(retainSpy).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
