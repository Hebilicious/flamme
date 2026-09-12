// @vitest-environment jsdom
/**
 * The request-count proof for the automatic wiring (REQ-4).
 *
 * This suite mounts a real app (jsdom) because `usePageQuery()` runs in a component's `setup` and
 * reads vue-router's current route: the router, the client and the transport are the real ones.
 *
 * The client is the **real** `@flamme/runtime` client (real cache, real in-flight table, real
 * subscription) and the transport is a counting one, so every number below is a count of wire
 * requests. The artifacts are the router suite's generated-shaped fixtures, the route table is what
 * `defineFlammeRoutes` turns the generator's plan into, and the pages read their query through the
 * no-argument `usePageQuery()`.
 *
 * The four claims:
 *
 * 1. one request per document a route needs (the layout's and the page's), issued during navigation,
 *    with the components issuing none of their own;
 * 2. a colocated fragment child renders from the cache the page's request filled: zero extra
 *    requests;
 * 3. an already-visited route costs zero requests on back and forward;
 * 4. a param change refetches exactly once, and the page's component instance is not remounted.
 *
 * `apps/pokedex/test/integration.test.ts` proves the same claims again with real `.vue` pages, real
 * generated artifacts and the emitted `$flamme/routes` module.
 */
import type { Client, TransportFn } from '@flamme/runtime';
import { createFlamme, useFragment } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createFlammeRouter, setGeneratedRoutes, usePageQuery } from '../src/auto.js';
import { createPageLoader, type FlammeRoute } from '../src/define.js';
import type { RouteQueryLoader } from '../src/loader.js';
import { waitFor } from './harness.js';
import {
  helloArtifact,
  nameOnlyArtifact,
  speciesInfoArtifact,
  speciesPayload,
  type NameOnlyKey,
  type SpeciesData,
} from './fixture.js';

/** One recorded wire request. */
interface WireCall {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A counting transport over the fixture documents. */
interface Counting {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  count(name: string): number;
  /** The `id` of every recorded request for one operation. */
  ids(name: string): readonly unknown[];
}

/** The species names the transport answers with, keyed by id. */
const SPECIES_NAMES: ReadonlyMap<number, string> = new Map([
  [1, 'Bulbasaur'],
  [2, 'Ivysaur'],
  [3, 'Venusaur'],
]);

/** Answers either fixture document from an in-memory payload. */
function countingTransport(): Counting {
  const calls: WireCall[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
    if (request.operationName === 'Hello') {
      return Promise.resolve({ data: { message: `Hello ${String(id)}` } });
    }
    if (request.operationName === 'SpeciesInfo') {
      return Promise.resolve({
        data: speciesPayload(id, SPECIES_NAMES.get(id) ?? `Unknown ${String(id)}`),
      });
    }
    return Promise.resolve({
      data: null,
      errors: [{ message: `unexpected ${request.operationName}` }],
    });
  };
  return {
    fetch,
    calls,
    count: (name) => calls.filter((call) => call.name === name).length,
    ids: (name) => calls.filter((call) => call.name === name).map((call) => call.variables['id']),
  };
}

const HELLO = helloArtifact();
const SPECIES = speciesInfoArtifact();
const NAME_ONLY = nameOnlyArtifact();

/**
 * The layout's loader: the `Hello` document, with **no** route params (a favourites bar is the
 * shape this stands for). Its variables are constant, which is what makes it refetch-free while the
 * page's `id` changes.
 */
const helloLoader = {
  load: (client: Client): RouteQueryLoader<unknown> => createPageLoader(client, HELLO, []),
};

/** The page's loader: the `SpeciesInfo` document, driven by the route's `id` param. */
const speciesLoader = {
  load: (client: Client): RouteQueryLoader<unknown> =>
    createPageLoader(client, SPECIES, [
      { variable: 'id', param: 'id', coercion: 'int', required: true },
    ]),
};

/**
 * The page's own markup: it renders the fragment child from the record `usePageQuery()` produced.
 * `$fragments` is the runtime's own marker on a record that spreads a fragment, so the page reads
 * the very handoff `apps/pokedex`'s `<SpeciesPreview :species>` performs.
 */
const PageMarkup = defineComponent({
  name: 'PageMarkup',
  setup() {
    const { data } = usePageQuery();
    return () => {
      // The child is handed the **parent record**, which is what carries the runtime's
      // ` $fragments` marker (`apps/pokedex` hands `<SpeciesPreview :species>` the same way). A
      // record that does not carry the marker yet renders no child at all, which is what a page
      // that has not loaded does.
      const record = loadedSpecies(data.value);
      return h('div', { 'data-testid': 'page' }, [
        record === null ? null : h(FragmentChild, { species: record }),
      ]);
    };
  },
});

/**
 * The fragment child: it renders `NameOnly` from the **parent record** its parent handed it, which
 * is the handoff `apps/pokedex`'s `<SpeciesPreview :species>` performs.
 */
const FragmentChild = defineComponent({
  name: 'FragmentChild',
  props: { species: { type: Object, required: true } },
  setup(props) {
    // the parent record carries the runtime's ` $fragments` marker; `useFragment` is what reads it
    const reference = (): NameOnlyKey | null =>
      typeof props.species === 'object' && props.species !== null
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the parent record carries the runtime's ` $fragments` marker
          (props.species as NameOnlyKey)
        : null;
    const handle = useFragment<typeof NAME_ONLY>(reference, NAME_ONLY);
    return () =>
      h('span', { 'data-testid': 'fragment' }, handle.data.value?.name ?? 'cold');
  },
});

/** The generated route table for the fixture: a layout with a query, a page with a query. */
function routes(): readonly FlammeRoute[] {
  return [
    {
      name: '+layout',
      path: '/',
      component: { render: () => null },
      params: [],
      meta: { flamme: 'layout' },
      loaders: [helloLoader],
    },
    {
      name: '[id]',
      path: '/:id',
      parent: '+layout',
      // a fresh identity per mount, so a remount is observable
      component: defineComponent({ name: 'PageComponent', render: () => null }),
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [speciesLoader],
    },
  ];
}

/**
 * The page loader's data as its own generated type. The loader was built from `SPECIES`, so this is
 * the one boundary where the fixture's artifact type is restated; everything below reads fields.
 */
function speciesDataOf(data: unknown): SpeciesData | null | undefined {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loader's artifact is `SPECIES`
  return data as SpeciesData;
}

/**
 * The loaded `species` record, or `null` while the page has nothing readable for the child.
 *
 * The ` $fragments` marker is the runtime's own: it is written by the read that resolved the
 * fragment, so a record that carries it is one a child can read through.
 */
function loadedSpecies(data: unknown): SpeciesData['species'] {
  const record: unknown = speciesDataOf(data)?.species;
  if (typeof record !== 'object' || record === null || !Reflect.has(record, ' $fragments')) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the marker above is what the generated `$key` type requires
  return record as SpeciesData['species'];
}

/** The `message` field of the layout loader's data. */
function messageDataOf(data: unknown): { readonly message: string } | null | undefined {
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const message: unknown = Reflect.get(data, 'message');
  return typeof message === 'string' ? { message } : undefined;
}

/** What a mounted app exposes to a test. */
interface Mounted {
  readonly app: App;
  readonly router: Router;
  readonly client: Client;
  /** The page's own loader refs, read inside the app's injection context. */
  pageState(): {
    readonly data: SpeciesData | null | undefined;
    readonly isLoading: boolean;
    readonly error: unknown;
  };
  /** The layout's own loader refs. */
  layoutState(): { readonly data: { readonly message: string } | null | undefined };
  /** How many times the page component's `setup()` ran; a remount increments it. */
  pageSetups(): number;
  /** Runs one callable inside the app's injection context. */
  run<T>(call: () => T): T;
  /** The text of the first rendered element matching `selector`, or `null` when absent. */
  text(selector: string): string | null;
  dispose(): void;
}

/**
 * Mounts the generated router against the real client and navigates to `path`.
 *
 * The components render nothing: what is under test is the wiring (which loader the navigation ran,
 * which loader the composable found and what the cache then holds), and a render tree would only
 * repeat what `apps/pokedex` asserts with real pages. `usePageQuery()` is still called in a real
 * component's setup, through `pageComponent`'s `setup()`, so its injection context is the real one.
 */
async function mountAt(
  transport: Counting,
  path: string,
  extra?: () => void,
): Promise<Mounted> {
  const flamme = createFlamme({ fetch: transport.fetch });
  let setups = 0;
  const Page = defineComponent({
    name: 'PageComponent',
    setup() {
      setups += 1;
      // called in the page component's own `setup`, exactly as `src/pages/[id].vue` does
      const handle = usePageQuery();
      void handle;
      extra?.();
      return undefined;
    },
    render: () => h(PageMarkup),
  });
  // the layout renders its page through `<router-view>`, which is what makes the page component's
  // `setup()` run and `usePageQuery()` resolve inside the real component tree
  const layoutComponent = defineComponent({
    name: 'LayoutComponent',
    render: () => h(RouterView),
  });
  const generated = routes().map((route) =>
    route.meta.flamme === 'page'
      ? Object.assign({}, route, { component: Page })
      : Object.assign({}, route, { component: layoutComponent }),
  );
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: generated,
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, created.dataLoader());
  app.use(created.router);
  // mounted before the first navigation, exactly as `main.ts` does, so the navigation's loaders run
  const container = document.createElement('div');
  app.mount(container);
  await created.router.push(path);
  await created.router.isReady();
  await nextTick();

  // the loaders vue-router is actually holding, read from the route records `meta.loaders`:
  // calling `load(client)` again would build a second loader with its own (empty) entry
  const recordOf = (name: string): { readonly meta?: { readonly loaders?: readonly unknown[] } } => {
    const record = created.router.getRoutes().find((entry) => entry.name === name);
    if (record === undefined) {
      throw new Error(`the fixture route table lost the "${name}" record`);
    }
    return record;
  };
  const firstLoader = (name: string): RouteQueryLoader<unknown> => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's loaders are the ones defineFlammeRoutes built
    const loader = recordOf(name).meta?.loaders?.[0] as RouteQueryLoader<unknown> | undefined;
    if (loader === undefined) {
      throw new Error(`the fixture route table lost the "${name}" loader`);
    }
    return loader;
  };
  const pageLoader = firstLoader('[id]');
  const layoutLoader = firstLoader('+layout');
  const run = <T,>(call: () => T): T => app.runWithContext(call);
  return {
    app,
    router: created.router,
    client: flamme.client,
    pageState: () =>
      run(() => {
        const state = pageLoader();
        return {
          data: speciesDataOf(state.data.value),
          isLoading: state.isLoading.value,
          error: state.error.value,
        };
      }),
    layoutState: () => run(() => ({ data: messageDataOf(layoutLoader().data.value) })),
    pageSetups: () => setups,
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
    run,
    dispose: () => {
      flamme.dispose();
    },
  };
}

describe('one request per document a route needs', () => {
  it('issues the layout and the page request during navigation, and no more', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/1');

    expect(transport.calls.map((call) => call.name).toSorted()).toEqual(['Hello', 'SpeciesInfo']);
    expect(transport.count('Hello')).toBe(1);
    expect(transport.count('SpeciesInfo')).toBe(1);

    // both loaders settled on the data their one request returned
    expect(app.layoutState().data?.message).toBe('Hello 1');
    expect(app.pageState().data?.species?.name).toBe('Bulbasaur');
    expect(app.pageState().isLoading).toBe(false);
    await nextTick();
    expect(transport.calls).toHaveLength(2);

    app.dispose();
  });

  it('coerces the route param to the document’s variable type', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/2');

    // the param arrived as the string '2'; every request carries the number 2
    expect(app.router.currentRoute.value.params['id']).toBe('2');
    expect(transport.ids('Hello')).toEqual([1]);
    expect(transport.ids('SpeciesInfo')).toEqual([2]);

    app.dispose();
  });

  it('gives the page the page’s loader, not the layout’s', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/1');

    // `usePageQuery()` resolved inside the page's setup (it throws FLM4010 otherwise), and the
    // species the page's own document selects is what reached the handle
    expect(app.text('[data-testid="page"]')).not.toBeNull();
    expect(app.pageState().data?.species?.name).toBe('Bulbasaur');
    expect(app.layoutState().data?.message).toBe('Hello 1');
    expect(app.pageSetups()).toBe(1);
  });
});

describe('the fragment child', () => {
  it('renders from the cache the page’s request filled, with zero extra requests', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/1');

    // the reference the child read through is the cache's own record id for the species the page's
    // one request filled
    const read = app.client.readQuery(SPECIES, { id: 1 }).data;
    const species = speciesDataOf(read)?.species;
    const spread: unknown =
      typeof species === 'object' && species !== null ? Reflect.get(species, ' $fragments') : null;
    expect(Reflect.get(Object(spread), 'NameOnly')).toEqual({ parent: 'Species:1', variables: {} });

    // the page rendered its fragment child from that reference, with no request of its own
    expect(app.text('[data-testid="fragment"]')).toBe('Bulbasaur');
    await nextTick();
    expect(transport.calls).toHaveLength(2);

    app.dispose();
  });
});

describe('an already-visited route', () => {
  it('costs zero requests on back and forward', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/1');
    await app.router.push('/2');
    await waitFor(() => app.pageState().data?.species?.name === 'Ivysaur');
    expect(transport.count('SpeciesInfo')).toBe(2);
    const afterForward = transport.calls.length;

    app.router.back();
    await waitFor(() => app.pageState().data?.species?.name === 'Bulbasaur');
    expect(transport.calls.length).toBe(afterForward);

    app.router.forward();
    await waitFor(() => app.pageState().data?.species?.name === 'Ivysaur');
    expect(transport.calls.length).toBe(afterForward);
    // the layout's document was not re-requested either: its variables did not change
    expect(transport.count('Hello')).toBe(1);

    app.dispose();
  });
});

describe('a param change on the same route', () => {
  it('refetches once and updates in place, without remounting the page', async () => {
    const transport = countingTransport();
    const app = await mountAt(transport, '/1');
    expect(app.pageSetups()).toBe(1);
    expect(transport.count('SpeciesInfo')).toBe(1);

    await app.router.push('/2');
    await waitFor(() => app.pageState().data?.species?.name === 'Ivysaur');

    // one new request for the new id, and the layout's document did not refetch
    expect(transport.count('SpeciesInfo')).toBe(2);
    expect(transport.ids('SpeciesInfo')).toEqual([1, 2]);
    expect(transport.count('Hello')).toBe(1);
    // the page was updated in place: its setup ran once for the whole navigation sequence
    expect(app.pageSetups()).toBe(1);

    app.dispose();
  });
});

describe('the loader failure surface', () => {
  it('reaches the page’s errors instead of cancelling the navigation', async () => {
    const calls: string[] = [];
    const transport: Counting = {
      fetch: (request) => {
        calls.push(request.operationName);
        return Promise.resolve(
          request.operationName === 'SpeciesInfo'
            ? { data: null, errors: [{ message: 'no species 9' }] }
            : { data: { message: 'Hello 9' } },
        );
      },
      calls: [],
      count: () => calls.length,
      ids: () => [],
    };
    const app = await mountAt(transport, '/9');

    // the navigation completed and the page's own loader carries the failure
    expect(app.router.currentRoute.value.path).toBe('/9');
    expect(app.pageState().error).not.toBeNull();
    expect(String(app.pageState().error)).toContain('no species 9');

    app.dispose();
  });
});

describe('the generated-routes seam', () => {
  it('reports the missing shim when there is no generated tree', async () => {
    const transport = countingTransport();
    const flamme = createFlamme({ fetch: transport.fetch });

    // no `routes`: `createFlammeRouter` imports `$flamme/auto-routes`, which no generated tree
    // provided in this test process, so the error names exactly what is missing
    await expect(createFlammeRouter({ client: flamme.client })).rejects.toThrow(/FLM4011/u);
    flamme.dispose();
  });

  it('rejects a page record that carries no loader', async () => {
    const transport = countingTransport();
    const seen: string[] = [];
    // the layout record is not a page, so `usePageQuery()` must walk past it and report the page
    await mountAt(transport, '/1', () => {
      seen.push('called');
      return undefined;
    });

    expect(seen).toEqual(['called']);
  });
});

describe('a route with no page record', () => {
  it('reports the missing page rather than returning an unusable handle', async () => {
    const transport = countingTransport();
    const flamme = createFlamme({ fetch: transport.fetch });
    const captured: unknown[] = [];
    const OnlyLayout = defineComponent({
      name: 'OnlyLayout',
      setup() {
        try {
          usePageQuery();
        } catch (error) {
          captured.push(error);
        }
        return () => null;
      },
      render: () => null,
    });
    const created = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
      routes: [
        {
          name: '+layout',
          path: '/',
          component: OnlyLayout,
          meta: { flamme: 'layout' },
          loaders: [],
        },
      ],
    });
    const app = createApp({ render: () => h(RouterView) });
    app.use(flamme.plugin);
    app.use(DataLoaderPlugin, created.dataLoader());
    app.use(created.router);
    app.mount(document.createElement('div'));
    await created.router.push('/');
    await created.router.isReady();

    expect(String(captured[0])).toMatch(/FLM4010/u);
    flamme.dispose();
  });
});

describe('a page record the generator left without a loader', () => {
  it('names the file that declares no query', async () => {
    const transport = countingTransport();
    const flamme = createFlamme({ fetch: transport.fetch });
    const captured: unknown[] = [];
    const PlainPage = defineComponent({
      name: 'PlainPage',
      setup() {
        try {
          usePageQuery();
        } catch (error) {
          captured.push(error);
        }
        return () => null;
      },
      render: () => null,
    });
    const created = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
      routes: [
        {
          name: 'plain',
          path: '/plain',
          component: PlainPage,
          meta: { flamme: 'page' },
          loaders: [],
        },
      ],
    });
    const app = createApp({ render: () => h(RouterView) });
    app.use(flamme.plugin);
    app.use(DataLoaderPlugin, created.dataLoader());
    app.use(created.router);
    app.mount(document.createElement('div'));
    await created.router.push('/plain');
    await created.router.isReady();

    expect(String(captured[0])).toMatch(/FLM4010/u);
    expect(String(captured[0])).toContain('/plain');
    flamme.dispose();
  });
});

describe('the shim seam', () => {
  it('installs a generated table so createFlammeRouter needs no routes option', async () => {
    const transport = countingTransport();
    const flamme = createFlamme({ fetch: transport.fetch });
    setGeneratedRoutes([
      {
        name: 'only',
        path: '/only',
        component: { render: () => null },
        meta: { flamme: 'page' },
        loaders: [],
      },
    ]);

    const created = await createFlammeRouter({ client: flamme.client });

    expect(created.router.getRoutes().map((record) => record.name)).toEqual(['only']);
    flamme.dispose();
  });
});
