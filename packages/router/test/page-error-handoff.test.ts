// @vitest-environment jsdom
/**
 * Settled page-error rule, per-participant composed-route attribution, hover-prefetch handoff,
 * streaming post-first-payload errors, and SSR error serialization/hydration (FLM-162).
 */
import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { createClient, type Artifact, type IncrementalPatch } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';

function mountHost(configure: (app: App) => void): {
  readonly root: HTMLElement;
  readonly unmount: () => void;
} {
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp(defineComponent({ render: () => h(RouterView) }));
  configure(app);
  app.mount(root);
  return {
    root,
    unmount: () => {
      app.unmount();
      root.remove();
    },
  };
}

import {
  DataLoaderPlugin,
  QueryLoaderError,
  hydrateRouteErrors,
  prefetchRoute,
  queryLoader,
  serializeRouteErrors,
  useRouteQuery,
} from '../src/index.js';
import { waitFor } from './harness.js';
import { createFlammeRouter, usePageQuery } from '../src/auto.js';
import { createComposedPageLoader, createPageLoader, type FlammeRoute } from '../src/define.js';

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;

function pageArtifact(hash = 'page-hash'): Artifact<
  'query',
  {
    readonly species: {
      readonly id: number;
      readonly name: string;
      readonly note: string | null;
    } | null;
  },
  { readonly id: number }
> {
  return {
    name: 'SpeciesDetail',
    kind: 'query',
    hash,
    raw: 'query SpeciesDetail($id: Int!) { species(id: $id) { id name note } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              note: { type: 'String', modifiers: 'String', keyRaw: 'note', visible: true },
            },
          },
        },
      },
    },
  };
}

function layoutArtifact(): Artifact<
  'query',
  { readonly viewer: { readonly id: number; readonly handle: string } | null }
> {
  return {
    name: 'LayoutViewer',
    kind: 'query',
    hash: 'layout-viewer-hash',
    raw: 'query LayoutViewer { viewer { id handle } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    selection: {
      fields: {
        viewer: {
          type: 'Viewer',
          modifiers: 'Viewer',
          keyRaw: 'viewer',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              handle: { type: 'String', modifiers: 'String!', keyRaw: 'handle', visible: true },
            },
          },
        },
      },
    },
  };
}

describe('settled page-error rule and continuous handoff (FLM-162)', () => {
  it('resolves when page data is complete alongside GraphQL errors without setting loaderError, and preserves errors across hover prefetch and SSR hydration', async () => {
    let calls = 0;
    const client = createClient({
      throwOnError: false,
      fetch: async () => {
        calls += 1;
        return {
          data: {
            species: { __typename: 'Species', id: 1, name: 'Bulbasaur', note: null },
          },
          errors: [
            { message: 'Forbidden', path: ['species', 'note'] },
            { message: 'Forbidden', path: ['species', 'extra'] },
          ],
        };
      },
    });
    const artifact = pageArtifact();
    const loader = queryLoader({
      client,
      artifact,
      variables: (route) => ({ id: Number(route.params['id'] ?? 1) }),
    });

    const Page = defineComponent({
      setup() {
        const handle = useRouteQuery(loader);
        return () =>
          h('div', {
            'data-name': handle.data.value?.species?.name ?? '',
            'data-loader-error': handle.loaderError.value === null ? 'none' : 'failed',
            'data-errors': JSON.stringify(
              handle.errors.value?.map((e) => ({ message: e.message, path: e.path })) ?? [],
            ),
          });
      },
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/species/:id', component: Page, meta: { loaders: [loader] } }],
    });
    const flamme = createFlamme({ client });

    await prefetchRoute(client, router, '/species/1');
    expect(calls).toBe(1);

    const mounted = mountHost((app) => {
      app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
      app.use(router);
      app.use(flamme.plugin);
    });
    await router.push('/species/1');
    await router.isReady();
    await nextTick();

    expect(calls).toBe(1);
    const el = mounted.root.querySelector('div');
    expect(el?.getAttribute('data-name')).toBe('Bulbasaur');
    expect(el?.getAttribute('data-loader-error')).toBe('none');
    expect(JSON.parse(el?.getAttribute('data-errors') ?? '[]')).toEqual([
      { message: 'Forbidden', path: ['species', 'note'] },
      { message: 'Forbidden', path: ['species', 'extra'] },
    ]);

    const snapshot = client.serialize();
    const serializedErrors = serializeRouteErrors(client);
    expect(serializedErrors).toBeDefined();

    const browserClient = createClient({
      throwOnError: false,
      fetch: async () => {
        throw new Error('browser should hydrate without refetching');
      },
    });
    browserClient.cache.hydrate(snapshot);
    hydrateRouteErrors(browserClient, serializedErrors);
    const browserLoader = queryLoader({
      client: browserClient,
      artifact,
      variables: (route) => ({ id: Number(route.params['id'] ?? 1) }),
    });
    const BrowserPage = defineComponent({
      setup() {
        const handle = useRouteQuery(browserLoader);
        return () =>
          h('div', {
            'data-errors': String(handle.errors.value?.length ?? 0),
            'data-loader-error': handle.loaderError.value === null ? 'none' : 'failed',
          });
      },
    });
    const browserRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/species/:id', component: BrowserPage, meta: { loaders: [browserLoader] } },
      ],
    });
    const browserFlamme = createFlamme({ client: browserClient });
    const browserMounted = mountHost((app) => {
      app.use(DataLoaderPlugin, { router: browserRouter, errors: [QueryLoaderError] });
      app.use(browserRouter);
      app.use(browserFlamme.plugin);
    });
    await browserRouter.push('/species/1');
    await browserRouter.isReady();
    await nextTick();

    const browserEl = browserMounted.root.querySelector('div');
    expect(browserEl?.getAttribute('data-errors')).toBe('2');
    expect(browserEl?.getAttribute('data-loader-error')).toBe('none');

    mounted.unmount();
    browserMounted.unmount();
    flamme.dispose();
    browserFlamme.dispose();
  });

  it('attributes composed errors per participant by response path without failing a healthy layout', async () => {
    const layout = layoutArtifact();
    const page = pageArtifact();
    const composed: Artifact<'query', Record<string, unknown>> = {
      name: 'ComposedRoute',
      kind: 'query',
      hash: 'composed-hash',
      raw: 'query ComposedRoute($id: Int!) { viewer { id handle } species(id: $id) { id name note } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      selection: {
        fields: {
          ...layout.selection.fields,
          ...page.selection.fields,
        },
      },
    };

    const client = createClient({
      throwOnError: false,
      fetch: async () => ({
        data: {
          viewer: { __typename: 'Viewer', id: 1, handle: 'ash' },
          species: { __typename: 'Species', id: 1, name: 'Bulbasaur', note: null },
        },
        errors: [{ message: 'Note failed', path: ['species', 'note'] }],
      }),
    });

    const idParam = [{ variable: 'id', param: 'id', coercion: 'int' as const }];
    const LayoutView = defineComponent({
      setup() {
        const handle = usePageQuery(layout);
        return () =>
          h('div', { 'data-layout-errors': String(handle.errors.value?.length ?? 0) }, [
            h(RouterView),
          ]);
      },
    });
    const PageView = defineComponent({
      setup() {
        const handle = usePageQuery(page);
        return () =>
          h('p', {
            'data-page-error': handle.errors.value?.[0]?.message ?? '',
            'data-page-loader-error': handle.loaderError.value === null ? 'none' : 'failed',
          });
      },
    });

    const routes: readonly FlammeRoute[] = [
      {
        name: 'layout',
        path: '/',
        component: LayoutView,
        params: [],
        meta: { flamme: 'page' },
        loaders: [{ load: (c) => createComposedPageLoader(c, layout, [], ['layout']) }],
        unattachedLoaders: [{ load: (c) => createPageLoader(c, layout, []) }],
        composedChain: ['layout'],
      },
      {
        name: 'species',
        path: '/species/:id',
        parent: 'layout',
        segment: 'species/:id',
        component: PageView,
        params: ['id'],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (c) => createComposedPageLoader(c, composed, idParam, ['layout', 'species']),
          },
        ],
        unattachedLoaders: [{ load: (c) => createPageLoader(c, page, idParam) }],
        composedChain: ['layout', 'species'],
      },
    ];

    const flamme = createFlamme({ client });
    const created = await createFlammeRouter({
      client,
      routes,
      history: createMemoryHistory(),
    });
    const { router } = created;
    const mounted = mountHost((app) => {
      app.use(flamme.plugin);
      app.use(DataLoaderPlugin, created.dataLoader());
      app.use(router);
    });

    await router.push('/species/1');
    await router.isReady();
    await nextTick();

    expect(mounted.root.querySelector('div')?.getAttribute('data-layout-errors')).toBe('0');
    expect(mounted.root.querySelector('p')?.getAttribute('data-page-error')).toBe('Note failed');
    expect(mounted.root.querySelector('p')?.getAttribute('data-page-loader-error')).toBe('none');

    mounted.unmount();
    flamme.dispose();
  });

  it('delivers post-first-payload @defer patch errors to useRouteQuery().errors after loader resolves', async () => {
    let releasePatch!: () => void;
    const artifact: Artifact<
      'query',
      { readonly species: { readonly id: number; readonly note?: string | null } | null }
    > = {
      name: 'DeferredSpecies',
      kind: 'query',
      hash: 'deferred-species',
      raw: 'query DeferredSpecies($id: Int!) { species(id: $id) { id ... @defer(label: "n") { note } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      deferred: [{ label: 'n', kind: 'fragment', path: ['species'] }],
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                note: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'note',
                  visible: true,
                  defer: { label: 'n', kind: 'fragment', path: ['species'] },
                },
              },
            },
          },
        },
      },
    };

    const client = createClient({
      throwOnError: false,
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1 } },
        hasNext: true,
        patches: (async function* (): AsyncGenerator<IncrementalPatch> {
          await new Promise<void>((resolve) => {
            releasePatch = resolve;
          });
          yield {
            path: ['species'],
            label: 'n',
            failed: true,
            errors: [{ message: 'Deferred note failed', path: ['species', 'note'] }],
            hasNext: false,
          };
        })(),
      }),
    });

    const loader = queryLoader({ client, artifact, variables: () => ({ id: 1 }) });
    const Page = defineComponent({
      setup() {
        const handle = useRouteQuery(loader);
        return () =>
          h('div', { 'data-errors': handle.errors.value?.map((e) => e.message).join(',') ?? '' });
      },
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/d', component: Page, meta: { loaders: [loader] } }],
    });
    const flamme = createFlamme({ client });
    const mounted = mountHost((app) => {
      app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
      app.use(router);
      app.use(flamme.plugin);
    });

    await router.push('/d');
    await router.isReady();
    await nextTick();
    expect(mounted.root.querySelector('div')?.getAttribute('data-errors')).toBe('');

    releasePatch();
    await waitFor(
      () =>
        mounted.root.querySelector('div')?.getAttribute('data-errors') === 'Deferred note failed',
    );
    expect(mounted.root.querySelector('div')?.getAttribute('data-errors')).toBe(
      'Deferred note failed',
    );

    mounted.unmount();
    flamme.dispose();
  });

  it('rejects non-CacheOnly loader when server returns data: null with no errors, and drops superseded prefetch errors', async () => {
    const nullQuery: Artifact<'query', { species?: { id: string } | null }> = {
      name: 'NullPage',
      kind: 'query',
      hash: 'null-page-hash',
      raw: 'query NullPage { species { id } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              },
            },
          },
        },
      },
    };

    const nullClient = createClient({
      fetch: async () => ({ data: null }),
    });
    const nullLoader = queryLoader({
      artifact: nullQuery,
      client: nullClient,
      variables: () => ({}),
    });
    const NullPage = defineComponent({
      setup() {
        const result = useRouteQuery(nullLoader);
        return () =>
          h('div', {
            'data-loader-err': result.loaderError.value?.message ?? '',
          });
      },
    });
    const nullRouter = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/null', component: NullPage, meta: { loaders: [nullLoader] } }],
    });
    const nullFlamme = createFlamme({ client: nullClient });
    const nullMounted = mountHost((app) => {
      app.use(DataLoaderPlugin, { router: nullRouter, errors: [QueryLoaderError] });
      app.use(nullRouter);
      app.use(nullFlamme.plugin);
    });
    await nullRouter.push('/null');
    await nullRouter.isReady();
    await nextTick();
    expect(nullMounted.root.querySelector('div')?.getAttribute('data-loader-err')).toContain(
      'incomplete or empty data',
    );
    nullMounted.unmount();
    nullFlamme.dispose();

    let call = 0;
    let releaseFirst!: () => void;
    const raceClient = createClient({
      fetch: async () => {
        call += 1;
        if (call === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          return {
            data: { species: { __typename: 'Species', id: '1' } },
            errors: [{ message: 'stale prefetch error', path: ['species'] }],
          };
        }
        return {
          data: { species: { __typename: 'Species', id: '1' } },
        };
      },
    });
    const raceQuery: Artifact<'query', { species?: { id: string } | null }> = {
      ...nullQuery,
      name: 'RacePage',
      hash: 'race-page-hash',
      policy: 'CacheOrNetwork',
      pluginData: { dedupe: { cancelFirst: true, match: 'variables' } },
    };
    const raceLoader = queryLoader({
      artifact: raceQuery,
      client: raceClient,
      variables: () => ({}),
      policy: 'NetworkOnly',
    });
    const RacePage = defineComponent({
      setup() {
        const result = useRouteQuery(raceLoader);
        return () =>
          h('div', {
            'data-errors': result.errors.value?.map((e) => e.message).join('|') ?? '',
          });
      },
    });
    const raceRouter = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/race', component: RacePage, meta: { loaders: [raceLoader] } }],
    });
    const firstPrefetch = prefetchRoute(raceClient, raceRouter, '/race').catch(() => []);
    await waitFor(() => call === 1);
    const secondPrefetch = prefetchRoute(raceClient, raceRouter, '/race');
    await secondPrefetch;
    releaseFirst();
    await firstPrefetch;

    const raceFlamme = createFlamme({ client: raceClient });
    const raceMounted = mountHost((app) => {
      app.use(DataLoaderPlugin, { router: raceRouter, errors: [QueryLoaderError] });
      app.use(raceRouter);
      app.use(raceFlamme.plugin);
    });
    await raceRouter.push('/race');
    await raceRouter.isReady();
    await nextTick();
    expect(raceMounted.root.querySelector('div')?.getAttribute('data-errors')).toBe('');
    raceMounted.unmount();
    raceFlamme.dispose();
  });
});
