import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, shallowRef } from 'vue';

import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';
import type {
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

import {
  FLAMME_DEVTOOLS_INSPECTOR_ID,
  FLAMME_DEVTOOLS_PLUGIN_ID,
  FLAMME_DEVTOOLS_TIMELINE_ID,
  buildInspectorState,
  buildInspectorTree,
  createDevtoolsTracker,
  extractDevtoolsSnapshot,
  setupFlammeDevtools,
  type DevtoolsHookLike,
  type DevtoolsInspectorState,
  type DevtoolsPluginApiLike,
  type DevtoolsPluginDescriptor,
  type DevtoolsTreeNode,
} from '../src/devtools.js';
import {
  FlammePlugin,
  createFlamme,
  useFragment,
  useMutation,
  useQuery,
  useSubscription,
} from '../src/index.js';
import {
  Info,
  SpeciesFavoriteToggled,
  SpriteInfo,
  ToggleFavorite,
  type SpriteInfo$key,
} from './fakes/artifacts.js';

interface RecordedApi {
  readonly inspectorRegistrations: string[];
  readonly timelineLayers: string[];
  readonly timelineEvents: { readonly layerId: string; readonly title: string }[];
  readonly refreshActions: (() => void)[];
  treeUpdates: number;
  stateUpdates: number;
  getTree(filter?: string): DevtoolsTreeNode[];
  getState(nodeId: string): DevtoolsInspectorState;
}

function createFakeDevtoolsHost(): {
  readonly hook: DevtoolsHookLike;
  readonly descriptors: DevtoolsPluginDescriptor[];
  readonly apis: RecordedApi[];
  dispatchTree(app: unknown, filter?: string): DevtoolsTreeNode[];
  dispatchState(app: unknown, nodeId: string): DevtoolsInspectorState;
} {
  const descriptors: DevtoolsPluginDescriptor[] = [];
  const apis: RecordedApi[] = [];
  const treeHandlers: ((payload: {
    readonly app: unknown;
    readonly inspectorId: string;
    readonly filter: string;
    rootNodes: DevtoolsTreeNode[];
  }) => void)[] = [];
  const stateHandlers: ((payload: {
    readonly app: unknown;
    readonly inspectorId: string;
    readonly nodeId: string;
    state: DevtoolsInspectorState;
  }) => void)[] = [];
  const hook: DevtoolsHookLike = {
    emit(event, descriptor, setupFn) {
      if (event !== 'devtools-plugin:setup') {
        return;
      }
      const existingKitBuffer: unknown = Reflect.get(
        globalThis,
        '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__',
      );
      const kitBuffer: unknown[] = Array.isArray(existingKitBuffer) ? existingKitBuffer : [];
      kitBuffer.push([descriptor, setupFn]);
      Reflect.set(globalThis, '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__', kitBuffer);
      descriptors.push(descriptor);
      let treeHandler:
        | ((payload: {
            readonly app: unknown;
            readonly inspectorId: string;
            readonly filter: string;
            rootNodes: DevtoolsTreeNode[];
          }) => void)
        | undefined;
      let stateHandler:
        | ((payload: {
            readonly app: unknown;
            readonly inspectorId: string;
            readonly nodeId: string;
            state: DevtoolsInspectorState;
          }) => void)
        | undefined;

      const recorded: RecordedApi = {
        inspectorRegistrations: [],
        timelineLayers: [],
        timelineEvents: [],
        refreshActions: [],
        treeUpdates: 0,
        stateUpdates: 0,
        getTree(filter = '') {
          const payload = {
            app: descriptor.app,
            inspectorId: FLAMME_DEVTOOLS_INSPECTOR_ID,
            filter,
            rootNodes: [] as DevtoolsTreeNode[],
          };
          treeHandler?.(payload);
          return payload.rootNodes;
        },
        getState(nodeId: string) {
          const payload = {
            app: descriptor.app,
            inspectorId: FLAMME_DEVTOOLS_INSPECTOR_ID,
            nodeId,
            state: {} as DevtoolsInspectorState,
          };
          stateHandler?.(payload);
          return payload.state;
        },
      };

      const api: DevtoolsPluginApiLike = {
        addInspector(options) {
          recorded.inspectorRegistrations.push(options.id);
          for (const action of options.actions ?? []) {
            recorded.refreshActions.push(action.action);
          }
        },
        addTimelineLayer(options) {
          recorded.timelineLayers.push(options.id);
        },
        addTimelineEvent(options) {
          recorded.timelineEvents.push({
            layerId: options.layerId,
            title: options.event.title,
          });
        },
        sendInspectorTree() {
          recorded.treeUpdates += 1;
        },
        sendInspectorState() {
          recorded.stateUpdates += 1;
        },
        on: {
          getInspectorTree(handler) {
            treeHandler = handler;
            treeHandlers.push(handler);
          },
          getInspectorState(handler) {
            stateHandler = handler;
            stateHandlers.push(handler);
          },
        },
      };
      apis.push(recorded);
      setupFn(api);
    },
  };
  return {
    hook,
    descriptors,
    apis,
    dispatchTree(app: unknown, filter = '') {
      const payload = {
        app,
        inspectorId: FLAMME_DEVTOOLS_INSPECTOR_ID,
        filter,
        rootNodes: [] as DevtoolsTreeNode[],
      };
      for (const handler of treeHandlers) {
        handler(payload);
      }
      return payload.rootNodes;
    },
    dispatchState(app: unknown, nodeId: string) {
      const payload = {
        app,
        inspectorId: FLAMME_DEVTOOLS_INSPECTOR_ID,
        nodeId,
        state: {} as DevtoolsInspectorState,
      };
      for (const handler of stateHandlers) {
        handler(payload);
      }
      return payload.state;
    },
  };
}

function speciesPayload(id = 1, name = 'Bulbasaur', favorite = false): TransportResponse {
  return {
    data: {
      species: {
        __typename: 'Species',
        id,
        name,
        pokedexNumber: id,
        favorite,
        sprites: {
          __typename: 'SpeciesSprites',
          front: `https://img.local/${String(id)}.png`,
          back: `https://img.local/${String(id)}-back.png`,
        },
        moves: {
          __typename: 'SpeciesMoveConnection',
          pageInfo: {
            __typename: 'PageInfo',
            startCursor: null,
            endCursor: null,
            hasNextPage: false,
            hasPreviousPage: false,
          },
          edges: [],
        },
      },
    },
  };
}

afterEach(() => {
  const carrier = globalThis as Record<string, unknown>;
  delete carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'];
  delete carrier['__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__'];
  delete carrier['__VUE_DEVTOOLS_HOOK_REPLAY__'];
  delete carrier['__VUE_DEVTOOLS_PLUGINS__'];
  vi.restoreAllMocks();
});

describe('Vue DevTools snapshot extraction', () => {
  it('extracts normalized records by Type:key, Base/Optimistic/Local layers, active queries/fragments/subscriptions, recent operations, and outbox state', async () => {
    let online = true;
    const transport: TransportFn = (request: TransportRequest) => {
      if (request.operationName === 'Info') {
        return Promise.resolve(speciesPayload(1, 'Bulbasaur', false));
      }
      if (!online) {
        return Promise.reject(new TypeError('offline'));
      }
      return Promise.resolve({
        data: {
          toggleFavorite: {
            __typename: 'ToggleFavoriteOutput',
            species: { __typename: 'Species', id: 1, favorite: true },
          },
        },
      });
    };

    let pushSub: ((value: TransportResponse) => void) | undefined;
    const subscribe: SubscribeFn = (_request, handlers) => {
      pushSub = handlers.next;
      return () => {
        pushSub = undefined;
      };
    };

    const tracker = createDevtoolsTracker(10);
    const host = createFakeDevtoolsHost();
    const carrier = globalThis as Record<string, unknown>;
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = host.hook;
    const flamme = createFlamme({
      fetch: transport,
      subscribe,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      plugins: [tracker.plugin],
      local: createLocalFirst({
        adapter: memoryAdapter(),
        key: 'devtools-test',
        online: () => online,
        events: null,
        locks: null,
        channel: null,
      }),
    });
    await flamme.ready;

    let mutateFavorite: ReturnType<typeof useMutation<typeof ToggleFavorite>>['mutate'] | undefined;
    const Child = defineComponent({
      name: 'SpriteChild',
      props: {
        species: {
          type: Object as () => SpriteInfo$key | null | undefined,
          default: null,
        },
      },
      setup(props) {
        const frag = useFragment(() => props.species, SpriteInfo);
        return () => {
          const name = frag.data.value?.name;
          return h('span', typeof name === 'string' ? name : '');
        };
      },
    });

    const Host = defineComponent({
      name: 'DevtoolsHost',
      setup() {
        const query = useQuery(Info, { id: 1 });
        const mutation = useMutation(ToggleFavorite);
        mutateFavorite = (opts) => mutation.mutate(opts);
        const sub = useSubscription(SpeciesFavoriteToggled, { id: 1 });
        return () => {
          const species = query.data.value?.species;
          const fragmentRef =
            species !== undefined &&
            species !== null &&
            typeof species === 'object' &&
            ' $fragments' in species &&
            (species as { readonly ' $fragments'?: Record<string, unknown> })[' $fragments']?.[
              'SpriteInfo'
            ] !== undefined
              ? (species as SpriteInfo$key)
              : null;
          return h('div', [
            ...(fragmentRef === null ? [] : [h(Child, { species: fragmentRef })]),
            h('em', String(sub.connected.value)),
          ]);
        };
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await flushPromises();

    pushSub?.({
      data: {
        speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false },
      },
    });

    online = false;
    await mutateFavorite?.({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });

    const extraOptimistic = flamme.client.cache.createLayer(true);
    flamme.client.cache.storage.set('Species:1', 'nickname', 'Bulba', extraOptimistic);

    const snapshot = extractDevtoolsSnapshot([
      { name: 'default', client: flamme.client, local: flamme.local, tracker },
    ]);

    expect(snapshot.clients).toHaveLength(1);
    const clientSnap = snapshot.clients[0]!;
    expect(clientSnap.name).toBe('default');

    const speciesRecord = clientSnap.records.find((record) => record.id === 'Species:1');
    expect(speciesRecord).toBeDefined();
    expect(speciesRecord?.type).toBe('Species');
    expect(speciesRecord?.key).toBe('1');
    expect(speciesRecord?.fields['name']).toBe('Bulbasaur');
    expect(speciesRecord?.fields['favorite']).toBe(true);
    expect(speciesRecord?.fields['nickname']).toBe('Bulba');
    expect(clientSnap.recordsByType['Species']?.map((r) => r.id)).toEqual(['Species:1']);

    expect(clientSnap.layers.map((layer) => layer.kind)).toEqual(['Base', 'Local', 'Optimistic']);
    expect(clientSnap.layers[1]?.operationName).toBe('ToggleFavorite');
    expect(clientSnap.layers[1]?.mutationId).toBeDefined();

    expect(clientSnap.activeQueries.map((query) => query.name)).toContain('Info');
    expect(clientSnap.activeFragments.some((frag) => frag.parentID === 'Species:1')).toBe(true);
    expect(clientSnap.liveSubscriptions).toHaveLength(1);
    expect(clientSnap.liveSubscriptions[0]?.name).toBe('SpeciesFavoriteToggled');
    expect(clientSnap.liveSubscriptions[0]?.connected).toBe(true);

    expect(
      clientSnap.recentOperations.some((op) => op.name === 'Info' && op.status === 'complete'),
    ).toBe(true);

    expect(clientSnap.outbox).not.toBeNull();
    expect(clientSnap.outbox?.status.online).toBe(false);
    expect(clientSnap.outbox?.entries).toHaveLength(1);
    expect(clientSnap.outbox?.entries[0]?.operationName).toBe('ToggleFavorite');
    expect(clientSnap.outbox?.entries[0]?.hasOptimistic).toBe(true);

    const tree = buildInspectorTree(snapshot);
    expect(tree.map((node) => node.id)).toEqual([
      'records',
      'layers',
      'active',
      'operations',
      'outbox',
    ]);

    const filtered = buildInspectorTree(snapshot, 'Species:1');
    expect(filtered.some((node) => node.id === 'records')).toBe(true);

    expect(buildInspectorState(snapshot, 'records')['Summary']).toBeDefined();
    expect(buildInspectorState(snapshot, 'type:Species')['Type']).toBeDefined();
    expect(buildInspectorState(snapshot, 'record:Species:1')['Fields']).toBeDefined();
    expect(buildInspectorState(snapshot, 'layers')['Stack']).toHaveLength(3);
    expect(
      buildInspectorState(snapshot, `layer:${String(clientSnap.layers[1]!.id)}`)['Layer'],
    ).toBeDefined();
    expect(buildInspectorState(snapshot, 'active')['Summary']).toBeDefined();
    expect(
      buildInspectorState(snapshot, `query:${clientSnap.activeQueries[0]!.key}`)['Query'],
    ).toBeDefined();
    expect(
      buildInspectorState(snapshot, `sub:${clientSnap.activeFragments[0]!.key}`)['Subscription'],
    ).toBeDefined();
    expect(
      buildInspectorState(snapshot, `live:${String(clientSnap.liveSubscriptions[0]!.id)}`)[
        'Subscription'
      ],
    ).toBeDefined();
    expect(buildInspectorState(snapshot, 'operations')['Recent']).toBeDefined();
    expect(
      buildInspectorState(snapshot, `op:${String(clientSnap.recentOperations[0]!.id)}`)[
        'Operation'
      ],
    ).toBeDefined();
    expect(buildInspectorState(snapshot, 'outbox')['Status']).toBeDefined();
    expect(
      buildInspectorState(snapshot, `outbox:${clientSnap.outbox!.entries[0]!.id}`)['Queue Entry'],
    ).toBeDefined();

    flamme.client.cache.clearLayer(extraOptimistic, { resolve: false });
    wrapper.unmount();
    flamme.dispose();
  });

  it('nests inspector tree and state per client in multi-client apps', async () => {
    const fetch: TransportFn = () => Promise.resolve(speciesPayload(1, 'Bulbasaur'));
    const flamme = createFlamme({
      devtools: false,
      clients: {
        pokedex: { fetch, keys: { Species: ['id'] } },
        billing: { fetch, keys: { Species: ['id'] } },
      },
    });
    await flamme.clients['pokedex']!.query(Info, { variables: { id: 1 } });

    const snapshot = extractDevtoolsSnapshot([
      { name: 'pokedex', client: flamme.clients['pokedex']!, local: null },
      { name: 'billing', client: flamme.clients['billing']!, local: null },
    ]);

    const tree = buildInspectorTree(snapshot);
    expect(tree.map((node) => node.id)).toEqual(['client:pokedex', 'client:billing']);
    expect(buildInspectorState(snapshot, 'client:pokedex')['Summary']).toBeDefined();
    expect(
      buildInspectorState(snapshot, 'client:pokedex::record:Species:1')['Metadata'],
    ).toBeDefined();
    expect(buildInspectorState(snapshot, 'client:missing')).toEqual({});

    flamme.dispose();
  });
});

describe('Vue DevTools plugin hook registration and lifecycle', () => {
  it('registers inspector and timeline through the global hook, streams updates, and cleans up on dispose', async () => {
    const host = createFakeDevtoolsHost();
    const carrier = globalThis as Record<string, unknown>;
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = host.hook;

    const flamme = createFlamme({
      fetch: () => Promise.resolve(speciesPayload(25, 'Pikachu')),
      keys: { Species: ['id'] },
    });
    const app = createApp({ render: () => null });
    app.use(flamme.plugin);

    expect(host.descriptors).toHaveLength(1);
    expect(host.descriptors[0]?.id).toBe(FLAMME_DEVTOOLS_PLUGIN_ID);
    const api = host.apis[0]!;
    expect(api.inspectorRegistrations).toEqual([FLAMME_DEVTOOLS_INSPECTOR_ID]);
    expect(api.timelineLayers).toEqual([FLAMME_DEVTOOLS_TIMELINE_ID]);

    await flamme.client.query(Info, { variables: { id: 25 } });
    await flushPromises();

    expect(api.timelineEvents.some((event) => event.title === 'query: Info')).toBe(true);
    expect(api.treeUpdates).toBeGreaterThan(0);
    expect(api.stateUpdates).toBeGreaterThan(0);

    const nodes = api.getTree();
    const recordsNode = nodes.find((node) => node.id === 'records');
    expect(recordsNode?.children?.some((typeNode) => typeNode.id === 'type:Species')).toBe(true);
    const state = api.getState('record:Species:25');
    expect(state['Fields']?.find((field) => field.key === 'name')?.value).toBe('Pikachu');

    const beforeRefresh = api.treeUpdates;
    api.refreshActions[0]?.();
    expect(api.treeUpdates).toBe(beforeRefresh + 1);

    flamme.dispose();
    expect(api.getTree()).toEqual([]);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__')).toEqual([]);
  });

  it('buffers late DevTools registration for Kit v7/v8 and v6, cleans queues on dispose, and respects devtools: false', async () => {
    const flammeDisabled = createFlamme({
      fetch: () => Promise.resolve(speciesPayload()),
      subscribe: () => () => undefined,
      devtools: false,
    });
    const DisabledHost = defineComponent({
      name: 'DisabledHost',
      setup() {
        useSubscription(SpeciesFavoriteToggled, { id: 1 });
        return () => h('div');
      },
    });
    const disabledWrapper = mount(DisabledHost, {
      global: { plugins: [flammeDisabled.plugin] },
    });

    const carrier = globalThis as Record<string, unknown>;
    expect(carrier['__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__']).toBeUndefined();
    expect(carrier['__VUE_DEVTOOLS_HOOK_REPLAY__']).toBeUndefined();
    expect(carrier['__VUE_DEVTOOLS_PLUGINS__']).toBeUndefined();
    expect(
      extractDevtoolsSnapshot([{ name: 'default', client: flammeDisabled.client, local: null }])
        .clients[0]?.liveSubscriptions,
    ).toEqual([]);
    disabledWrapper.unmount();
    flammeDisabled.dispose();

    const flammeDisposedBeforeInit = createFlamme({
      fetch: () => Promise.resolve(speciesPayload()),
    });
    const disposedApp = createApp({ render: () => null });
    disposedApp.use(flammeDisposedBeforeInit.plugin);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__')).toHaveLength(1);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_PLUGINS__')).toHaveLength(1);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_HOOK_REPLAY__')).toHaveLength(1);

    flammeDisposedBeforeInit.dispose();
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__')).toEqual([]);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_PLUGINS__')).toEqual([]);
    expect(Reflect.get(globalThis, '__VUE_DEVTOOLS_HOOK_REPLAY__')).toEqual([]);

    const flammeEnabled = createFlamme({
      fetch: () => Promise.resolve(speciesPayload(1, 'Bulbasaur')),
    });
    const appEnabled = createApp({ render: () => null });
    appEnabled.use(flammeEnabled.plugin);

    const replay: unknown = Reflect.get(globalThis, '__VUE_DEVTOOLS_HOOK_REPLAY__');
    const kitBuffer: unknown = Reflect.get(globalThis, '__VUE_DEVTOOLS_KIT_PLUGIN_BUFFER__');
    expect(Array.isArray(replay)).toBe(true);
    expect(Array.isArray(kitBuffer)).toBe(true);
    if (!Array.isArray(replay) || !Array.isArray(kitBuffer)) {
      throw new Error('expected late registration queues');
    }

    const host = createFakeDevtoolsHost();
    let subscribed = false;
    const kitStyleHook: DevtoolsHookLike = {
      emit(event, descriptor, setupFn) {
        if (!subscribed) {
          return;
        }
        host.hook.emit(event, descriptor, setupFn);
      },
    };
    for (const cb of replay) {
      if (typeof cb === 'function') {
        cb(kitStyleHook);
      }
    }
    subscribed = true;
    await flushPromises();
    expect(host.descriptors).toHaveLength(1);
    expect(host.apis[0]?.inspectorRegistrations).toEqual([FLAMME_DEVTOOLS_INSPECTOR_ID]);

    const kitEntry: unknown = kitBuffer[0];
    if (Array.isArray(kitEntry) && typeof kitEntry[1] === 'function') {
      kitEntry[1]({
        addInspector: () => {
          throw new Error('duplicate setup must not run once attached');
        },
        sendInspectorTree: () => undefined,
        sendInspectorState: () => undefined,
        on: { getInspectorTree: () => undefined, getInspectorState: () => undefined },
      });
    }
    flammeEnabled.dispose();
  });

  it('isolates inspector trees and state across two Vue apps sharing one DevTools host', async () => {
    const host = createFakeDevtoolsHost();
    const carrier = globalThis as Record<string, unknown>;
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = host.hook;

    const flammeA = createFlamme({
      fetch: () => Promise.resolve(speciesPayload(1, 'Bulbasaur')),
      keys: { Species: ['id'] },
    });
    const flammeB = createFlamme({
      fetch: () => Promise.resolve(speciesPayload(25, 'Pikachu')),
      keys: { Species: ['id'] },
    });

    const appA = createApp({ render: () => null });
    const appB = createApp({ render: () => null });
    appA.use(flammeA.plugin);
    appB.use(flammeB.plugin);

    await flammeA.client.query(Info, { variables: { id: 1 } });
    await flammeB.client.query(Info, { variables: { id: 25 } });

    const treeA = host.dispatchTree(appA);
    const treeB = host.dispatchTree(appB);
    const idsA =
      treeA
        .find((node) => node.id === 'records')
        ?.children?.find((node) => node.id === 'type:Species')
        ?.children?.map((node) => node.id) ?? [];
    const idsB =
      treeB
        .find((node) => node.id === 'records')
        ?.children?.find((node) => node.id === 'type:Species')
        ?.children?.map((node) => node.id) ?? [];

    expect(idsA).toEqual(['record:Species:1']);
    expect(idsB).toEqual(['record:Species:25']);

    expect(
      host.dispatchState(appA, 'record:Species:1')['Fields']?.find((field) => field.key === 'name')
        ?.value,
    ).toBe('Bulbasaur');
    expect(
      host.dispatchState(appB, 'record:Species:25')['Fields']?.find((field) => field.key === 'name')
        ?.value,
    ).toBe('Pikachu');

    flammeA.dispose();
    flammeB.dispose();
  });

  it('tracks subscription lifecycle activity in recent operations, timeline, and inspector refreshes', async () => {
    const host = createFakeDevtoolsHost();
    const carrier = globalThis as Record<string, unknown>;
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = host.hook;

    let handlersRef:
      | {
          readonly next: (value: TransportResponse) => void;
          readonly error: (error: unknown) => void;
          readonly complete: () => void;
        }
      | undefined;
    let refuseSynchronously = false;
    const flamme = createFlamme({
      fetch: () => Promise.resolve(speciesPayload(1, 'Bulbasaur')),
      subscribe: (_req, handlers) => {
        if (refuseSynchronously) {
          handlers.error(new Error('refused immediately'));
          return () => undefined;
        }
        handlersRef = handlers;
        return () => {
          handlersRef = undefined;
        };
      },
      keys: { Species: ['id'] },
    });

    const idRef = shallowRef(1);
    const SubHost = defineComponent({
      name: 'SubActivityHost',
      setup() {
        const sub = useSubscription(SpeciesFavoriteToggled, () => ({ id: idRef.value }));
        return () => h('div', String(sub.connected.value));
      },
    });
    const wrapper = mount(SubHost, {
      global: { plugins: [flamme.plugin] },
    });
    await flushPromises();

    const api = host.apis[0]!;
    const beforeUpdates = api.treeUpdates;
    handlersRef?.next({
      data: {
        speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: true },
      },
    });
    await flushPromises();
    expect(api.treeUpdates).toBeGreaterThan(beforeUpdates);
    expect(
      api.timelineEvents.some((event) => event.title === 'subscription: SpeciesFavoriteToggled'),
    ).toBe(true);

    idRef.value = 2;
    await flushPromises();
    const opsAfterSwitch = api.getTree().find((node) => node.id === 'operations')?.children ?? [];
    const closeOp = opsAfterSwitch.find((node) => node.label.includes('SpeciesFavoriteToggled'));
    expect(closeOp).toBeDefined();
    const closeEvent = opsAfterSwitch
      .map((node) => api.getState(node.id))
      .find(
        (state) => state['Operation']?.find((field) => field.key === 'hash')?.value === 'close',
      );
    expect(closeEvent?.['Operation']?.find((field) => field.key === 'variables')?.value).toEqual({
      id: 1,
    });

    refuseSynchronously = true;
    idRef.value = 3;
    await flushPromises();
    const latestOps = (api.getTree().find((node) => node.id === 'operations')?.children ?? []).map(
      (node) => api.getState(node.id)['Operation'],
    );
    expect(latestOps[0]?.find((field) => field.key === 'hash')?.value).toBe('error');
    expect(latestOps[0]?.find((field) => field.key === 'status')?.value).toBe('error');

    const closeCountBefore = latestOps.filter(
      (op) => op?.find((field) => field.key === 'hash')?.value === 'close',
    ).length;
    idRef.value = 4;
    await flushPromises();
    const opsAfterSettledSwitch = (
      api.getTree().find((node) => node.id === 'operations')?.children ?? []
    ).map((node) => api.getState(node.id)['Operation']);
    const closeCountAfter = opsAfterSettledSwitch.filter(
      (op) => op?.find((field) => field.key === 'hash')?.value === 'close',
    ).length;
    expect(closeCountAfter).toBe(closeCountBefore);

    wrapper.unmount();
    flamme.dispose();
  });

  it('also registers DevTools through FlammePlugin and supports tracker ring buffer + clear + direct setupFlammeDevtools', async () => {
    const host = createFakeDevtoolsHost();
    const carrier = globalThis as Record<string, unknown>;
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = host.hook;

    const tracker = createDevtoolsTracker(2);
    const flamme = createFlamme({
      fetch: (req) =>
        req.variables['id'] === 999
          ? Promise.resolve({ data: null, errors: [{ message: 'Not found' }] })
          : Promise.resolve(speciesPayload(Number(req.variables['id'] ?? 1))),
      devtools: false,
      plugins: [tracker.plugin],
    });
    const app = createApp({ render: () => null });
    app.use(FlammePlugin, { client: flamme.client });
    expect(host.descriptors).toHaveLength(1);

    await flamme.client.query(Info, { variables: { id: 1 } });
    await flamme.client.query(Info, { variables: { id: 2 } });
    await flamme.client.query(Info, { variables: { id: 999 } }).catch(() => undefined);
    expect(tracker.operations()).toHaveLength(2);
    expect(tracker.operations()[0]?.status).toBe('error');

    const directHost = createFakeDevtoolsHost();
    const handle = setupFlammeDevtools(
      app,
      [{ name: 'default', client: flamme.client, local: null, tracker }],
      { hook: directHost.hook },
    );
    expect(directHost.apis[0]?.getTree()).toHaveLength(4);
    tracker.clear();
    expect(tracker.operations()).toEqual([]);

    handle.dispose();
    handle.dispose();
    flamme.dispose();
  });

  it('handles stale records, aborted/failed operations, local outbox timeline events, and missing node state lookups', async () => {
    const host = createFakeDevtoolsHost();
    let rejectQuery = false;
    const flamme = createFlamme({
      fetch: (request, signal) => {
        if (rejectQuery) {
          return Promise.reject(new Error('network down'));
        }
        if (request.operationName === 'ToggleFavorite') {
          return Promise.resolve({
            data: null,
            errors: [{ message: 'Validation failed' }],
          });
        }
        if (request.variables['id'] === 77) {
          if (signal.aborted) {
            return Promise.reject(new DOMException('Aborted', 'AbortError'));
          }
          return new Promise((_, reject) => {
            signal.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          });
        }
        return Promise.resolve(speciesPayload(1, 'Bulbasaur'));
      },
      keys: { Species: ['id'] },
      devtools: false,
      local: createLocalFirst({
        adapter: memoryAdapter(),
        key: 'devtools-events',
        online: () => true,
        events: null,
        locks: null,
        channel: null,
      }),
    });
    await flamme.ready;

    const app = createApp({ render: () => null });
    const handle = setupFlammeDevtools(
      app,
      [{ name: 'default', client: flamme.client, local: flamme.local }],
      { hook: host.hook },
    );
    const api = host.apis[0]!;

    await flamme.client.query(Info, { variables: { id: 1 } });
    flamme.client.cache.markRecordStale('Species:1');

    const controller = new AbortController();
    const aborted = flamme.client.query(Info, {
      variables: { id: 77 },
      signal: controller.signal,
    });
    controller.abort();
    await aborted.catch(() => undefined);

    rejectQuery = true;
    await flamme.client.query(Info, { variables: { id: 88 } }).catch(() => undefined);
    rejectQuery = false;

    await flamme.local?.mutate(ToggleFavorite, {
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
    await flushPromises();

    expect(api.timelineEvents.some((event) => event.title === 'outbox: parked')).toBe(true);

    const filteredNone = api.getTree('does-not-exist');
    expect(filteredNone).toEqual([]);
    const filteredRoot = api.getTree('Cache Records');
    expect(filteredRoot.map((node) => node.id)).toEqual(['records']);

    for (const missingId of [
      'record:Missing:1',
      'layer:999',
      'query:missing',
      'sub:missing',
      'live:999',
      'op:999',
      'outbox:missing',
      'unknown-section',
    ]) {
      expect(api.getState(missingId)).toEqual({});
    }
    expect(api.getState('type:Missing')['Type']).toBeDefined();

    handle.dispose();
    flamme.dispose();
  });
});
