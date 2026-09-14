// @vitest-environment jsdom
/**
 * The page-query proof: a `+page.gql` query, its generated loader, and the atom that reads it.
 *
 * This is the claim the whole entry exists for. A page declares `query SpeciesInfo($id: Int!)` in
 * `+page.gql`; the compiler generates the artifact and the route's loader; the loader runs during
 * navigation and writes the cache. The page then reads **through an atom**, and the atom adds no
 * request: it shares the cache entry the loader wrote.
 *
 * The numbers below are wire requests from a real client with a counting transport, and the route
 * table is the generated shape (`meta.loaders` materialised by `defineFlammeRoutes`).
 */
import type { Client } from '@flamme/runtime';
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter, createPageLoader, type FlammeRoute } from '@flamme/router/auto';
import { AsyncResult, useAtomValue } from '@effect/atom-vue';
import { createApp, defineComponent, h, type App, type Component } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { clientLayer } from '../../src/layer.js';
import {
  createFlammeAtoms,
  flammeAtomsPlugin,
  pageSourceOf,
  queryData,
  useFlammeAtoms,
  usePageAtom,
} from '../../src/vue/index.js';
import {
  SpeciesInfo,
  SpeciesTypes,
  speciesPayload,
  typesPayload,
  type SpeciesInfoData,
  type SpeciesTypesData,
} from './fixture.js';
import { countingClient, countingTransport, waitFor, type Counting } from './harness.js';

/**
 * The page this app declares, as the type registry the argument-free `usePageAtom()` reads. The
 * generated `$flamme/routes` module performs the same augmentation for a real app.
 */
declare module '@flamme/effect/vue' {
  interface FlammePageRegistry {
    readonly page: SpeciesInfoData;
  }
}

const NAMES: ReadonlyMap<number, string> = new Map([
  [1, 'Bulbasaur'],
  [2, 'Ivysaur'],
]);

/** Answers `SpeciesInfo` from an in-memory payload, and nothing else. */
function transport(): Counting {
  return countingTransport((request) => {
    const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
    return { data: speciesPayload(id, NAMES.get(id) ?? `Unknown ${String(id)}`, id === 1) };
  });
}

/** The page component: the loader comes from the route, the data from the atom. */
const Page = defineComponent({
  name: 'Page',
  setup() {
    const page = usePageAtom();
    const data = useAtomValue(() => queryData(page()));
    return () => h('div', { 'data-testid': 'page' }, data.value?.species?.name ?? 'cold');
  },
});

/** A second reader of the same page atom, to show that it adds no request. */
const Widget = defineComponent({
  name: 'Widget',
  setup() {
    const page = usePageAtom();
    const data = useAtomValue(() => queryData(page()));
    return () => h('div', { 'data-testid': 'widget' }, data.value?.species?.name ?? 'cold');
  },
});

/** The generated route table: one page whose loader is the page's own `+page.gql` query. */
function routes(component: Component = Page): readonly FlammeRoute[] {
  return [
    {
      name: 'page',
      path: '/:id',
      component,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [
        {
          load: (client: Client) =>
            createPageLoader(client, SpeciesInfo, [
              { variable: 'id', param: 'id', coercion: 'int', required: true },
            ]),
        },
      ],
    },
  ];
}

/** The page's loader definition, with the route's `id` coerced to the document's `Int!`. */
const pageLoader = {
  load: (client: Client) =>
    createPageLoader(client, SpeciesInfo, [
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]),
};

/** The group's own document, loaded from the group's own record. */
const groupLoader = {
  load: (client: Client) =>
    createPageLoader(client, SpeciesTypes, [
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]),
};

/**
 * The route-group component: it calls `usePageAtom()` with no loader, exactly like `Page`, and
 * renders the **group's** document.
 */
const Group = defineComponent({
  name: 'Group',
  setup() {
    const page = usePageAtom<SpeciesTypesData>();
    const data = useAtomValue(() => queryData(page()));
    return () => h('div', { 'data-testid': 'group' }, data.value?.types ?? 'cold');
  },
});

/** The page component that renders the group through `<RouterView />`, as `[[id]].vue` does. */
const PageWithGroup = defineComponent({
  name: 'PageWithGroup',
  setup() {
    const page = usePageAtom();
    const data = useAtomValue(() => queryData(page()));
    return () =>
      h('div', [
        h('div', { 'data-testid': 'page' }, data.value?.species?.name ?? 'cold'),
        h(RouterView),
      ]);
  },
});

/** The generated table of a page with a route group: two page records, one URL, two documents. */
function groupRoutes(): readonly FlammeRoute[] {
  return [
    {
      name: 'page',
      path: '/:id',
      component: PageWithGroup,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [pageLoader],
    },
    {
      name: 'page/(types)',
      path: '',
      parent: 'page',
      component: Group,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [groupLoader],
    },
  ];
}

/** Answers the page's document and the group's own document. */
function groupTransport(): Counting {
  return countingTransport((request) => {
    const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
    if (request.operationName === 'SpeciesTypes') {
      return { data: typesPayload(id) };
    }
    return { data: speciesPayload(id, NAMES.get(id) ?? `Unknown ${String(id)}`, id === 1) };
  });
}

/** What a mounted page app exposes to a test. */
interface MountedPage {
  readonly text: (selector: string) => string | null;
  readonly router: Router;
  readonly app: App;
  readonly atoms: ReturnType<typeof createFlammeAtoms>;
  readonly client: Client;
  unmount(): void;
}

/** Mounts the generated router and navigates to `path`, with the client's atoms installed. */
async function mountPage(
  wire: Counting,
  path: string,
  component: Component = Page,
): Promise<MountedPage> {
  return await mountRoutes(wire, path, routes(component));
}

/** The same mount over an explicit route table, for the page-with-a-group case. */
async function mountRoutes(
  wire: Counting,
  path: string,
  table: readonly FlammeRoute[],
): Promise<MountedPage> {
  const client = countingClient(wire);
  const atoms = createFlammeAtoms(clientLayer(client));
  const created = await createFlammeRouter({
    client,
    history: createMemoryHistory(),
    routes: table,
  });
  const Root = defineComponent({ render: () => h(RouterView) });
  const app = createApp(Root);
  app.use(DataLoaderPlugin, created.dataLoader());
  app.use(created.router);
  app.use(flammeAtomsPlugin(atoms));
  const container = document.createElement('div');
  document.body.append(container);
  app.mount(container);
  await created.router.push(path);
  await created.router.isReady();

  return {
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
    router: created.router,
    app,
    atoms,
    client,
    unmount: () => {
      app.unmount();
      container.remove();
      client.dispose();
    },
  };
}

/** Mounts the page-with-a-group app at `path`. */
async function mountGroupedPage(wire: Counting, path: string): Promise<MountedPage> {
  return await mountRoutes(wire, path, groupRoutes());
}

describe('a page query read through an atom', () => {
  it('costs exactly one request, the loader’s, and the atom adds none', async () => {
    const wire = transport();
    const page = await mountPage(wire, '/1');

    await waitFor(() => page.text('[data-testid="page"]') === 'Bulbasaur');
    expect(wire.count('SpeciesInfo')).toBe(1);
    expect(page.text('[data-testid="page"]')).toBe('Bulbasaur');

    page.unmount();
  });

  it('adds no request for a second component that reads the same page atom', async () => {
    const wire = transport();
    const Both = defineComponent({ render: () => h('div', [h(Page), h(Widget)]) });
    const page = await mountPage(wire, '/1', Both);

    await waitFor(() => page.text('[data-testid="widget"]') === 'Bulbasaur');
    expect(page.text('[data-testid="page"]')).toBe('Bulbasaur');
    expect(wire.count('SpeciesInfo')).toBe(1);

    page.unmount();
  });

  it('follows a param change with the loader’s own request, not a third one', async () => {
    const wire = transport();
    const page = await mountPage(wire, '/1');
    await waitFor(() => page.text('[data-testid="page"]') === 'Bulbasaur');

    await page.router.push('/2');
    await waitFor(() => page.text('[data-testid="page"]') === 'Ivysaur');

    // two navigations, two loader requests, and the atom read each cache entry the loader wrote
    expect(wire.count('SpeciesInfo')).toBe(2);
    expect(wire.calls.map((call) => call.variables['id'])).toEqual([1, 2]);

    page.unmount();
  });

  it('reads the loader’s entry when the page names its own loader', async () => {
    const wire = transport();
    const page = await mountPage(wire, '/1', PageWithLoader);

    await waitFor(() => page.text('[data-testid="page"]') === 'Bulbasaur');
    // the loader was built by hand with the same variables the route's own loader resolves, so the
    // atom lands on the cache entry the navigation wrote: still one request
    expect(wire.count('SpeciesInfo')).toBe(1);

    page.unmount();
  });

  it('reads the same atom the page loader wrote when it is opened outside the router', async () => {
    const wire = transport();
    const page = await mountPage(wire, '/1');
    await waitFor(() => page.text('[data-testid="page"]') === 'Bulbasaur');

    const data = page.atoms.registry.get(page.atoms.query(SpeciesInfo, { id: 1 }));
    expect(AsyncResult.isSuccess(data)).toBe(true);
    expect(wire.count('SpeciesInfo')).toBe(1);

    page.unmount();
  });
});

/** The page component of an app that names its own loader instead of the route's. */
const PageWithLoader = defineComponent({
  name: 'PageWithLoader',
  setup() {
    const atoms = useFlammeAtoms();
    // the same read a generated loader performs: the route's `id`, coerced to the document's `Int!`
    const loader = createPageLoader(atoms.client, SpeciesInfo, [
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]);
    const page = usePageAtom(loader);
    const data = useAtomValue(() => queryData(page()));
    return () => h('div', { 'data-testid': 'page' }, data.value?.species?.name ?? 'cold');
  },
});

describe('pageSourceOf', () => {
  it('reports a page record whose loader the generator never emitted', async () => {
    const wire = transport();
    const client = countingClient(wire);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: bareRoutes(),
    });
    await router.push('/bare');
    await router.isReady();
    expect(() => pageSourceOf(router.currentRoute.value)).toThrowError(/FLM4014/);

    await router.push('/layout');
    expect(() => pageSourceOf(router.currentRoute.value)).toThrowError(/No page record/);

    client.dispose();
  });
});

describe('a page with a route group', () => {
  it('resolves the record that renders the component, not the deepest page record', async () => {
    const page = await mountGroupedPage(groupTransport(), '/1');

    // both records carry a document, and the group's record is the deepest matched record. The page
    // component is rendered by the page record, so its atom is the page's document.
    await waitFor(() => page.text('[data-testid="group"]') === 'types 1');
    expect(page.text('[data-testid="page"]')).toBe('Bulbasaur');
    expect(page.text('[data-testid="group"]')).toBe('types 1');

    page.unmount();
  });

  it('reads each record’s own document, with one request each', async () => {
    const wire = groupTransport();
    const page = await mountGroupedPage(wire, '/1');
    await waitFor(() => page.text('[data-testid="group"]') === 'types 1');

    // one request per record, both issued during navigation: neither atom issues one of its own
    expect(wire.count('SpeciesInfo')).toBe(1);
    expect(wire.count('SpeciesTypes')).toBe(1);

    page.unmount();
  });

  it('names the page’s own loader when the record is read directly', async () => {
    const wire = groupTransport();
    const page = await mountGroupedPage(wire, '/1');
    const own = page.router.getRoutes().find((record) => record.name === 'page');

    // the same route, with and without the record that renders the component
    expect(pageSourceOf(page.router.currentRoute.value, own)?.artifact.name).toBe('SpeciesInfo');
    expect(pageSourceOf(page.router.currentRoute.value)?.artifact.name).toBe('SpeciesTypes');

    page.unmount();
  });

  it('falls back to the deepest page record when there is no record to own', async () => {
    const wire = groupTransport();
    const page = await mountGroupedPage(wire, '/1');

    // a component outside a `<RouterView>` has no injected record: the deepest page record is the
    // documented fallback, which here is the group
    expect(pageSourceOf(page.router.currentRoute.value)?.artifact.name).toBe('SpeciesTypes');

    page.unmount();
  });
});

/** Two records that are not pages with loaders: a page with no loader, and a layout. */
function bareRoutes(): Parameters<typeof createRouter>[0]['routes'] {
  return [
    {
      name: 'bare',
      path: '/bare',
      component: { render: () => null },
      meta: { flamme: 'page' },
    },
    {
      name: 'layout',
      path: '/layout',
      component: { render: () => null },
      meta: { flamme: 'layout' },
    },
  ];
}
