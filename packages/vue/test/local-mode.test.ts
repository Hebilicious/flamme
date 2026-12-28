/**
 * The local-first **mode** of the main entry points: `createFlamme({ local })`, `useMutation` and
 * the sync status.
 *
 * The owner's rule this file pins: a local-first app writes the same component code as any other
 * app. There is no `@flamme-graphql/local` import below, no `createLocalFirst()`, no `localFirstPlugin` and
 * no `useLocalMutation`: the container builds and installs the store, and `useMutation` is
 * local-first because the store is there.
 *
 * What is proven, in order:
 *
 * 1. `createFlamme({ local })` builds the store, installs it with its own plugin and restores the
 *    snapshot before the first render (`await flamme.ready`);
 * 2. `useMutation` queues durably when the network is gone: the optimistic payload is readable
 *    immediately, the entry is in the queue and in the adapter, and the outcome says `queued`;
 * 3. the same call confirms on a live network, with the same handle shape it always had;
 * 4. a GraphQL rejection parks the entry instead of rejecting the call, and reports the errors on
 *    the handle (`throwOnError: true` still rejects);
 * 5. `pending` is the call's own lifetime, not the queue's;
 * 6. without `local`, nothing changes: no store, the status composable says so, and the same
 *    `useMutation` handle has no local outcome.
 */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, createApp, h } from 'vue';

import {
  DEFAULT_KEY,
  createLocalFirst,
  memoryAdapter,
  type LocalAdapter,
  type LocalFirst,
} from '@flamme-graphql/local';
import type {
  SubscriptionSelection,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

import {
  createFlamme,
  useMutation,
  useSyncStatus,
  type FlammeApp,
  type MutationHandle,
  type SyncStatusHandle,
} from '../src/index.js';
import {
  Info,
  infoPayload,
  registerFragments,
  ToggleFavorite,
  type ToggleFavorite$result,
} from './fakes/artifacts.js';

/** The species fields the optimistic write touches, read the way a component reads them. */
const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
    id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
    favorite: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'favorite', visible: true },
  },
};

/** The `favorite` the cache holds for `Species:1`, or `null`. */
function favoriteOf(app: FlammeApp): unknown {
  return (
    app.client.cache.read<{ readonly favorite?: unknown }>({
      selection: speciesSelection,
      parent: 'Species:1',
      variables: {},
      mask: true,
    }).data?.favorite ?? null
  );
}

/** A transport with an online switch, a call log and a per-operation answer. */
interface Network {
  readonly transport: TransportFn;
  readonly calls: readonly string[];
  online: boolean;
  answer: (request: TransportRequest) => TransportResponse | Promise<TransportResponse>;
}

function createNetwork(): Network {
  const calls: string[] = [];
  const network: Network = {
    online: true,
    calls,
    answer: () => ({ data: null }),
    transport: async (request) => {
      if (!network.online) {
        throw new Error('the network is down');
      }
      calls.push(request.operationName);
      return network.answer(request);
    },
  };
  return network;
}

/** What the probe component hands back to the test. */
interface Probe {
  handle: MutationHandle<ToggleFavorite$result, { id: number }> | null;
  status: SyncStatusHandle | null;
}

/**
 * A component that uses the two main composables, so the test sees what a page sees.
 *
 * `status: false` is the local-free app: `useSyncStatus()` throws there by design, so the probe
 * only asks for the mutation handle.
 */
function probeComponent(
  probe: Probe,
  options: { readonly status?: boolean } = {},
): ReturnType<typeof defineComponent> {
  return defineComponent({
    name: 'LocalModeProbe',
    setup() {
      if (options.status !== false) {
        probe.status = useSyncStatus();
      }
      probe.handle = useMutation(ToggleFavorite);
      return () => h('span', { class: 'pending' }, String(probe.handle?.pending.value ?? false));
    },
  });
}

/** A container, its installed plugin and the mounted probe. */
interface Mounted {
  readonly app: FlammeApp;
  readonly wrapper: VueWrapper;
  readonly probe: Probe;
  dispose(): void;
}

function mountContainer(app: FlammeApp, options: { readonly status?: boolean } = {}): Mounted {
  const probe: Probe = { handle: null, status: null };
  const wrapper = mount(probeComponent(probe, options), { global: { plugins: [app.plugin] } });
  return {
    app,
    wrapper,
    probe,
    dispose(): void {
      wrapper.unmount();
      app.dispose();
    },
  };
}

/** Builds a local-first store with a memory snapshot and the injected connectivity. */
function localOptions(
  network: Network,
  adapter: LocalAdapter = memoryAdapter(),
  extra: { readonly user?: string | null; readonly scope?: string } = {},
): LocalFirst {
  return createLocalFirst({
    adapter,
    online: () => network.online,
    events: null,
    ...extra,
  });
}

describe('createFlamme({ local })', () => {
  it('builds the store, installs it with its own plugin, and restores before the first render', async () => {
    const adapter = memoryAdapter();
    const offline = createNetwork();
    offline.online = false;

    const first = mountContainer(
      createFlamme({ fetch: offline.transport, local: localOptions(offline, adapter) }),
    );
    await first.app.ready;
    expect(first.app.local).not.toBeNull();
    expect(first.probe.status?.online.value).toBe(false);
    await first.probe.handle?.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    expect(await adapter.get(DEFAULT_KEY)).toContain('ToggleFavorite');
    first.dispose();

    const second = createNetwork();
    second.online = false;
    const reloaded = mountContainer(
      createFlamme({ fetch: second.transport, local: localOptions(second, adapter) }),
    );
    await reloaded.app.ready;

    expect(reloaded.app.local?.queue).toHaveLength(1);
    expect(favoriteOf(reloaded.app)).toBe(true);
    expect(reloaded.probe.status?.pending.value).toBe(1);
    expect(second.calls).toEqual([]);
    reloaded.dispose();
  });

  it('binds a store to a client the caller passed, and leaves a local-free container alone', async () => {
    const network = createNetwork();
    const plain = createFlamme({ fetch: network.transport });
    expect(plain.local).toBeNull();
    await expect(plain.ready).resolves.toBeUndefined();
    plain.dispose();

    const client = createFlamme({ fetch: network.transport });
    const bound = createFlamme({
      client: client.client,
      local: localOptions(network),
    });
    expect(bound.local).not.toBeNull();
    await expect(bound.ready).resolves.toBeUndefined();
    bound.dispose();
    client.dispose();
  });

  it('reports the sync status through the main composable', async () => {
    const network = createNetwork();
    network.online = false;
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network) }),
    );
    await mounted.app.ready;

    expect(mounted.probe.status?.online.value).toBe(false);
    expect(mounted.probe.status?.pending.value).toBe(0);
    expect(mounted.probe.status?.syncing.value).toBe(false);
    expect(mounted.probe.status?.error.value).toBeNull();
    expect(mounted.probe.status?.queue.value).toEqual([]);

    await mounted.probe.handle?.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await flushPromises();
    expect(mounted.probe.status?.pending.value).toBe(1);
    expect(mounted.probe.status?.queue.value).toHaveLength(1);

    await mounted.probe.status?.retry();
    await mounted.probe.status?.flush();
    await mounted.probe.status?.discard('unknown-id');
    expect(mounted.probe.status?.pending.value).toBe(1);
    expect(mounted.probe.status?.queue.value).toHaveLength(1);
    mounted.dispose();
  });

  it('switches users through the sync status, keeping each user’s queue to that user', async () => {
    const network = createNetwork();
    network.online = false;
    const mounted = mountContainer(
      createFlamme({
        fetch: network.transport,
        local: localOptions(network, memoryAdapter(), { user: 'ash' }),
      }),
    );
    await mounted.app.ready;
    expect(mounted.probe.status?.user.value).toBe('ash');
    await mounted.probe.handle?.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await flushPromises();
    expect(mounted.probe.status?.pending.value).toBe(1);

    await mounted.probe.status?.setUser('misty');
    await flushPromises();
    expect(mounted.probe.status?.user.value).toBe('misty');
    expect(mounted.probe.status?.pending.value).toBe(0);
    expect(mounted.probe.status?.awaitingCredentials.value).toBe(false);

    await mounted.probe.status?.setUser('ash');
    await flushPromises();
    expect(mounted.probe.status?.pending.value).toBe(1);
    await mounted.probe.status?.resume();
    mounted.dispose();
  });

  it('says so loudly when the status is asked for without a store', () => {
    const network = createNetwork();
    const app = createFlamme({ fetch: network.transport });
    const host = createApp({ render: () => null });
    host.use(app.plugin);
    expect(() => host.runWithContext(() => useSyncStatus())).toThrow(/no local-first store found/);
    app.dispose();
  });

  it('forwards local.scope to rotate persisted cache on scope change while preserving queued mutations', async () => {
    const adapter = memoryAdapter();
    const v1Network = createNetwork();
    v1Network.answer = () => ({ data: infoPayload({ name: 'Build 1 Name' }) });

    const v1 = mountContainer(
      createFlamme({
        fetch: v1Network.transport,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
        local: localOptions(v1Network, adapter, { scope: 'v1' }),
      }),
    );
    await v1.app.ready;
    registerFragments(v1.app.client.cache);
    await v1.app.client.query(Info, { variables: { id: 1 } });

    v1Network.online = false;
    await v1.probe.handle?.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await v1.app.local?.persist();
    expect(
      v1.app.client.cache.storage.get('Species:1', 'name', v1.app.client.cache.storage.baseLayer()),
    ).toBe('Build 1 Name');
    v1.dispose();

    const v2Network = createNetwork();
    v2Network.online = false;
    const v2 = mountContainer(
      createFlamme({
        fetch: v2Network.transport,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
        local: localOptions(v2Network, adapter, { scope: 'v2' }),
      }),
    );
    await v2.app.ready;

    expect(
      v2.app.client.cache.storage.get('Species:1', 'name', v2.app.client.cache.storage.baseLayer()),
    ).toBeUndefined();
    expect(v2.app.local?.queue).toHaveLength(1);
    expect(v2.probe.status?.pending.value).toBe(1);
    expect(v2.probe.status?.error.value).toBeNull();
    expect(favoriteOf(v2.app)).toBe(true);
    v2.dispose();
  });

  it('exposes durable reactively through useSyncStatus() when storage fails and recovers', async () => {
    const backing = memoryAdapter();
    let failWrites = false;
    const flakyAdapter: LocalAdapter = {
      get: (key) => backing.get(key),
      set: async (key, value) => {
        if (failWrites) {
          throw new Error('storage quota exceeded');
        }
        await backing.set(key, value);
      },
      remove: (key) => backing.remove(key),
    };
    const network = createNetwork();
    network.online = false;
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network, flakyAdapter) }),
    );
    await mounted.app.ready;

    expect(mounted.probe.status?.durable.value).toBe(true);

    failWrites = true;
    await mounted.probe.handle?.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await flushPromises();
    expect(mounted.probe.status?.durable.value).toBe(false);
    expect(mounted.probe.status?.error.value?.kind).toBe('storage');

    failWrites = false;
    await mounted.app.local?.persist();
    await flushPromises();
    expect(mounted.probe.status?.durable.value).toBe(true);
    mounted.dispose();
  });
});

describe('useMutation with a local store', () => {
  it('queues offline: visible immediately, durable, and the outcome says queued', async () => {
    const adapter = memoryAdapter();
    const network = createNetwork();
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network, adapter) }),
    );
    await mounted.app.ready;
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }

    network.online = false;
    const call = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });

    expect(favoriteOf(mounted.app)).toBe(true);

    const data = await call;
    expect(data).toBeNull();
    expect(handle.outcome.value?.status).toBe('queued');
    expect(handle.pending.value).toBe(false);
    expect(handle.errors.value).toBeNull();
    expect(mounted.app.local?.queue).toHaveLength(1);
    expect(await adapter.get(DEFAULT_KEY)).toContain('ToggleFavorite');
    expect(network.calls).toEqual([]);
    mounted.dispose();
  });

  it('confirms on a live network and hands back the response data', async () => {
    const network = createNetwork();
    network.answer = () => ({
      data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
    });
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network) }),
    );
    await mounted.app.ready;
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }

    const data = await handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });

    expect(data).toMatchObject({ toggleFavorite: { id: 1, favorite: true } });
    expect(handle.data.value).toMatchObject({ toggleFavorite: { id: 1, favorite: true } });
    expect(handle.errors.value).toBeNull();
    expect(handle.outcome.value?.status).toBe('confirmed');
    expect(handle.pending.value).toBe(false);
    expect(mounted.app.local?.queue).toEqual([]);
    expect(network.calls).toEqual(['ToggleFavorite']);
    mounted.dispose();
  });

  it('parks a GraphQL rejection instead of rejecting the call', async () => {
    const network = createNetwork();
    network.answer = () => ({ data: null, errors: [{ message: 'the star is on strike' }] });
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network) }),
    );
    await mounted.app.ready;
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }

    const data = await handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });

    expect(data).toBeNull();
    expect(handle.errors.value?.[0]?.message).toBe('the star is on strike');
    expect(handle.outcome.value?.status).toBe('parked');
    expect(mounted.app.local?.status.pending).toBe(1);
    expect(favoriteOf(mounted.app)).toBe(true);
    mounted.dispose();
  });

  it('still rejects a parked write with structured GraphQL errors when the caller asks for it', async () => {
    const network = createNetwork();
    const structuredErrors = [
      {
        message: 'the star is on strike',
        path: ['toggleFavorite'],
        locations: [{ line: 2, column: 3 }],
        extensions: { code: 'STRIKE' },
      },
    ] as const;
    network.answer = () => ({ data: null, errors: structuredErrors });
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network) }),
    );
    await mounted.app.ready;
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }

    await expect(
      handle.mutate({
        variables: { id: 1 },
        optimistic: { toggleFavorite: { id: 1, favorite: true } },
        throwOnError: true,
      }),
    ).rejects.toEqual(structuredErrors);
    expect(handle.errors.value).toEqual(structuredErrors);
    mounted.dispose();
  });

  it('keeps pending to the call itself, not to the queue', async () => {
    let release: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const releaseNow = (): void => {
      release?.();
    };
    const network = createNetwork();
    network.answer = async () => {
      await held;
      return { data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } } };
    };
    const mounted = mountContainer(
      createFlamme({ fetch: network.transport, local: localOptions(network) }),
    );
    await mounted.app.ready;
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }

    const call = handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await flushPromises();

    expect(handle.pending.value).toBe(true);
    expect(handle.fetching.value).toBe(true);

    releaseNow();
    await call;
    expect(handle.pending.value).toBe(false);
    expect(handle.outcome.value?.status).toBe('confirmed');
    mounted.dispose();
  });

  it('needs no local store to keep its old shape', async () => {
    const network = createNetwork();
    const mounted = mountContainer(createFlamme({ fetch: network.transport }), { status: false });
    await mounted.app.ready;

    expect(mounted.app.local).toBeNull();
    const handle = mounted.probe.handle;
    if (handle === null) {
      throw new Error('the probe did not build a mutation handle');
    }
    expect(handle.data.value).toBeNull();
    expect(handle.errors.value).toBeNull();
    expect(handle.outcome.value).toBeNull();
    expect(handle.pending.value).toBe(false);
    mounted.dispose();
  });
});
