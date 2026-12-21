/**
 * @vitest-environment jsdom
 */
import { createApp, defineComponent, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createRouter, RouterView } from 'vue-router';
import { defineBasicLoader } from 'vue-router/experimental';

import {
  createClient,
  type Artifact,
  type Client,
  type TransportFn,
} from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import {
  DataLoaderPlugin,
  createFlammeRouter,
  createMemoryHistory,
  createPageLoader,
  installFlammeNavigation,
  usePageQuery,
  usePendingNavigation,
  type FlammeRoute,
} from '../src/auto.js';
import { queryLoader } from '../src/loader.js';

interface DexData {
  readonly items: readonly { readonly id: string; readonly name: string }[];
}

const DexArtifact: Artifact<'query', DexData, Record<string, never>> = {
  name: 'DexItems',
  kind: 'query',
  hash: 'dex-items-hash',
  raw: 'query DexItems { items { id name } }',
  rootType: 'Query',
  selection: {
    fields: {
      items: {
        type: 'Item',
        modifiers: '[Item!]!',
        keyRaw: 'items',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

const SearchArtifact: Artifact<'query', DexData, { readonly q: string }> = {
  name: 'SearchItems',
  kind: 'query',
  hash: 'search-items-hash',
  raw: 'query SearchItems($q: String!) { items(q: $q) { id name } }',
  rootType: 'Query',
  selection: {
    fields: {
      items: {
        type: 'Item',
        modifiers: '[Item!]!',
        keyRaw: 'items(q: $q)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
  input: { fields: { q: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
};

const DexPage = defineComponent({
  setup() {
    const query = usePageQuery(DexArtifact);
    const pending = usePendingNavigation();
    return { query, pending };
  },
  render() {
    return h('div', { 'data-pending': this.pending?.fullPath ?? '' });
  },
});

const SearchPage = defineComponent({
  setup() {
    const query = usePageQuery(SearchArtifact);
    const pending = usePendingNavigation();
    return { query, pending };
  },
  render() {
    return h('div', { 'data-pending': this.pending?.fullPath ?? '' });
  },
});

const PlainPage = defineComponent({
  setup() {
    const pending = usePendingNavigation();
    return { pending };
  },
  render() {
    return h('div', { 'data-pending': this.pending?.fullPath ?? '' });
  },
});

function countLoaderCalls(loader: object, onCall: () => void): void {
  const internal: unknown = Reflect.get(loader, '_');
  if (typeof internal !== 'object' || internal === null) {
    return;
  }
  const orig: unknown = Reflect.get(internal, 'load');
  if (typeof orig !== 'function') {
    return;
  }
  Reflect.set(internal, 'load', (...args: unknown[]) => {
    onCall();
    return Reflect.apply(orig, internal, args);
  });
}

function mountRouterApp(
  client: Client,
  router: Awaited<ReturnType<typeof createFlammeRouter>>['router'],
  dataLoader: Awaited<ReturnType<typeof createFlammeRouter>>['dataLoader'],
): () => void {
  const host = document.createElement('div');
  const app = createApp({ render: () => h(RouterView) });
  app.use(createFlamme({ client }).plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  app.mount(host);
  return () => {
    app.unmount();
  };
}

const staticDexFetch: TransportFn = async () => ({
  data: { items: [{ __typename: 'Item', id: '1', name: 'Bulbasaur' }] },
});

function queryValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

describe('FLM-3: query-only router.replace skips loaders and exposes in-flight navigation', () => {
  it('does not invoke the record loader on query-only replace while navigation guards see it once', async () => {
    const client = createClient({ fetch: staticDexFetch, keys: { Item: ['id'] } });
    let loaderInvocations = 0;

    const routes: readonly FlammeRoute[] = [
      {
        name: 'dex',
        path: '/dex',
        component: DexPage,
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (resolve) => {
              const loader = createPageLoader(resolve, DexArtifact, []);
              countLoaderCalls(loader, () => {
                loaderInvocations += 1;
              });
              return loader;
            },
          },
        ],
      },
    ];

    const { router, dataLoader, pendingNavigation } = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes,
    });

    const beforeEachSpy = vi.fn<(path: string) => void>();
    router.beforeEach((to) => {
      beforeEachSpy(to.fullPath);
    });

    const unmount = mountRouterApp(client, router, dataLoader);

    await router.push('/dex');
    await router.isReady();
    await nextTick();

    expect(loaderInvocations).toBe(1);
    expect(beforeEachSpy).toHaveBeenCalledTimes(1);
    expect(pendingNavigation.value).toBeNull();

    const firstReplace = router.replace({ query: { q: 'a' } });
    expect(pendingNavigation.value?.fullPath).toBe('/dex?q=a');
    await firstReplace;
    await nextTick();

    expect(pendingNavigation.value).toBeNull();
    expect(loaderInvocations).toBe(1);
    expect(beforeEachSpy).toHaveBeenCalledTimes(2);

    const secondReplace = router.replace({ query: { q: 'ab' } });
    expect(pendingNavigation.value?.fullPath).toBe('/dex?q=ab');
    await secondReplace;
    await nextTick();

    expect(pendingNavigation.value).toBeNull();
    expect(loaderInvocations).toBe(1);
    expect(beforeEachSpy).toHaveBeenCalledTimes(3);

    unmount();
  });

  it('still invokes a loader when its resolved variables depend on route.query', async () => {
    const queries: string[] = [];
    const fetch: TransportFn = async (request) => {
      const q = queryValue(request.variables['q']);
      queries.push(q);
      return {
        data: { items: [{ __typename: 'Item', id: '1', name: q }] },
      };
    };
    const client = createClient({ fetch, keys: { Item: ['id'] } });

    const routes: readonly FlammeRoute[] = [
      {
        name: 'search',
        path: '/search',
        component: SearchPage,
        meta: { flamme: 'page' },
        loaders: [
          {
            load: () =>
              queryLoader({
                client,
                artifact: SearchArtifact,
                variables: (route) => ({ q: String(route.query['q'] ?? '') }),
              }),
          },
        ],
      },
    ];

    const { router, dataLoader } = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes,
    });

    const unmount = mountRouterApp(client, router, dataLoader);

    await router.push('/search?q=a');
    await router.isReady();
    await nextTick();
    expect(queries).toEqual(['a']);

    await router.replace({ query: { q: 'ab' } });
    await nextTick();
    expect(queries).toEqual(['a', 'ab']);

    unmount();
  });

  it('still invokes the loader when router.replace changes route params', async () => {
    let loaderInvocations = 0;
    const client = createClient({ fetch: staticDexFetch, keys: { Item: ['id'] } });

    const routes: readonly FlammeRoute[] = [
      {
        name: 'item',
        path: '/items/:id',
        component: DexPage,
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (resolve) => {
              const loader = createPageLoader(resolve, DexArtifact, []);
              countLoaderCalls(loader, () => {
                loaderInvocations += 1;
              });
              return loader;
            },
          },
        ],
      },
    ];

    const { router, dataLoader } = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes,
    });

    const unmount = mountRouterApp(client, router, dataLoader);

    await router.push('/items/1');
    await router.isReady();
    await nextTick();
    expect(loaderInvocations).toBe(1);

    await router.replace('/items/2');
    await nextTick();
    expect(loaderInvocations).toBe(2);

    unmount();
  });

  it('invokes a loader when query-only replace flips enabled(route) from false to true', async () => {
    let fetches = 0;
    const fetch: TransportFn = async () => {
      fetches += 1;
      return { data: { items: [{ __typename: 'Item', id: '1', name: 'Bulbasaur' }] } };
    };
    const client = createClient({ fetch, keys: { Item: ['id'] } });

    const routes: readonly FlammeRoute[] = [
      {
        name: 'conditional',
        path: '/conditional',
        component: DexPage,
        meta: { flamme: 'page' },
        loaders: [
          {
            load: () =>
              queryLoader({
                client,
                artifact: DexArtifact,
                variables: () => ({}),
                enabled: (route) => route.query['show'] === '1',
              }),
          },
        ],
      },
    ];

    const { router, dataLoader } = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes,
    });
    const unmount = mountRouterApp(client, router, dataLoader);

    await router.push('/conditional');
    await router.isReady();
    await nextTick();
    expect(fetches).toBe(0);

    await router.replace({ query: { show: '1' } });
    await nextTick();
    expect(fetches).toBe(1);

    await router.replace({ query: { show: '1', tab: 'stats' } });
    await nextTick();
    expect(fetches).toBe(1);

    unmount();
  });

  it('does not skip arbitrary non-Flamme data loaders on query-only replace', async () => {
    let customCalls = 0;
    const customLoader = defineBasicLoader(async (route) => {
      customCalls += 1;
      return String(route.query['q'] ?? '');
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          name: 'custom',
          path: '/custom',
          component: PlainPage,
          meta: { loaders: [customLoader] },
        },
      ],
    });
    installFlammeNavigation(router);

    const host = document.createElement('div');
    const app = createApp({ render: () => h(RouterView) });
    app.use(DataLoaderPlugin, { router });
    app.use(router);
    app.mount(host);

    await router.push('/custom?q=a');
    await router.isReady();
    await nextTick();
    expect(customCalls).toBe(1);

    await router.replace({ query: { q: 'ab' } });
    await nextTick();
    expect(customCalls).toBe(2);

    app.unmount();
  });

  it('keeps pendingNavigation pointed at the newer navigation when an older navigation to the same URL is superseded', async () => {
    const client = createClient({ fetch: staticDexFetch, keys: { Item: ['id'] } });
    const releases: (() => void)[] = [];

    const routes: readonly FlammeRoute[] = [
      {
        name: 'slow',
        path: '/slow',
        component: PlainPage,
        meta: { flamme: 'page' },
        loaders: [],
      },
    ];

    const { router, dataLoader, pendingNavigation } = await createFlammeRouter({
      client,
      history: createMemoryHistory(),
      routes,
    });

    let gateEnabled = false;
    router.beforeEach(async () => {
      if (!gateEnabled) {
        return;
      }
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    });

    const unmount = mountRouterApp(client, router, dataLoader);
    await router.push('/slow');
    await router.isReady();

    gateEnabled = true;
    const first = router.replace({ query: { q: 'same' } });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    const second = router.replace({ query: { q: 'same' } });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(pendingNavigation.value?.fullPath).toBe('/slow?q=same');
    expect(releases).toHaveLength(2);

    releases[0]?.();
    await first;
    await nextTick();
    expect(pendingNavigation.value?.fullPath).toBe('/slow?q=same');

    releases[1]?.();
    await second;
    await nextTick();
    expect(pendingNavigation.value).toBeNull();

    unmount();
  });
});
