/**
 * REQ-1/REQ-3/REQ-5/REQ-6 through the app's own wiring: the route's `Info` loader is the page's one
 * source of truth, and every fragment under it (page and layout) resolves out of the cache the
 * loader filled.
 *
 * The decisive measurement is the request count. `mountRoute` mounts the real `SpeciesPage` through
 * the app's router with **no layout**, so a navigation's network traffic is exactly the page's; each
 * test then asserts how many requests that navigation cost, which is what separates "fragments
 * resolve warm" from a waterfall.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, type Component } from 'vue';
import {
  RouterView,
  createMemoryHistory,
  createRouter,
  type Router,
} from 'vue-router';
import { describe, expect, it } from 'vitest';

import { DataLoaderPlugin, QueryLoaderError } from '@flamme/router';
import { defineFlammeRoutes } from '@flamme/router/auto';
import { memoryAdapter } from '@flamme/local';
import type { Client, TransportFn } from '@flamme/runtime';

import FavoritePreview from '../src/components/FavoritePreview.vue';
import SpeciesPage from '../src/pages/[[id]].vue';
import SpeciesPreview from '../src/components/SpeciesPreview.vue';
import { createAppClient } from '../src/client.js';
import FavoritesQuery from '../src/documents/Favorites.gql';
import type { FlammeRoute } from '../src/routes.js';
import { Info, SpeciesPreview as SpeciesPreviewFragment, type Info$result } from '$flamme';
import { records } from '$flamme/routes';
import { RouteQueryHarness } from './helpers/harnesses.js';
import { mountApp, waitFor, type MountPlugins } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  PAGE_OPERATIONS,
  WHOLE_APP_OPERATIONS,
  countForId,
  createMockTransport,
  isWarmRequest,
  operationsWithoutWarming,
  type MockTransport,
  type SpeciesFixture,
} from './helpers/mock-transport.js';

/** The plugin list type test-utils takes, named once for the fragment mounts below. */
/** A shell that renders only the routed page, so the layout's own query is not part of a count. */
const PageOnly = defineComponent({
  name: 'PageOnly',
  setup() {
    return () => h(RouterView);
  },
});

/**
 * The generated records with the page's component swapped for the one under test, and **no
 * layout**.
 *
 * `$flamme/routes` exports `records`, the flat generated table (`defineFlammeRoutes` is what nests
 * it), so the loader factories stay the generator's and only the component changes. The layout
 * record is dropped and the page is re-rooted, which is what makes a navigation's traffic exactly
 * the page's: the layout's own `Favorites` read would otherwise be part of every count below.
 *
 * A **route group** keeps its own component and its parent: it is a section of the page (its own
 * record, its own `SpeciesTypes` loader, its own `usePageQuery()`), not a second copy of the page
 * under test, and swapping its component would either lose its read or render the page recursively.
 * The whole app, layout included, is mounted by `mountApp` (and by every other file).
 */
function pageRoutes(component: Component): readonly FlammeRoute[] {
  const kept = records.filter((route) => route.meta.flamme !== 'layout');
  const names = new Set(kept.map((route) => route.name));
  return kept.map((route) => {
    // a group's name is `<enclosing record name>/(name)`; its component is the group's own
    if (route.meta.flamme !== 'page' || route.name.includes('/')) {
      return route;
    }
    return Object.assign({}, route, {
      component,
      ...(route.parent !== undefined && names.has(route.parent) ? {} : { parent: undefined }),
    });
  });
}

/** A route + app whose routed component is `component`, on the **generated** route table. */
function mountRouteWith(
  component: Component,
  options: { readonly transport: TransportFn; readonly path: string },
): {
  readonly wrapper: ReturnType<typeof mount>;
  readonly router: Router;
  readonly client: Client;
  /** The client + router installs a fragment component mounted on its own needs. */
  readonly fragmentPlugins: MountPlugins;
  dispose(): void;
} {
  const flamme = createAppClient({ fetch: options.transport, adapter: memoryAdapter() });
  // the generated records, their paths, params and loaders; the page alone, so the layout's own
  // `Favorites` query is not part of a navigation's count
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(pageRoutes(component), flamme.client),
  });
  const plugins: MountPlugins = [
    flamme.plugin,
    [DataLoaderPlugin, { router, errors: [QueryLoaderError] }],
    router,
  ];
  const wrapper = mount(PageOnly, { global: { plugins } });
  return {
    wrapper,
    router,
    client: flamme.client,
    fragmentPlugins: [flamme.plugin, router],
    dispose(): void {
      wrapper.unmount();
      flamme.dispose();
    },
  };
}

/**
 * Species 1 and 2 with a chain that does not contain 2, so the `next` navigation's record is cold:
 * the page's own `Info` read never wrote it.
 */
function coldNextFixture(): readonly SpeciesFixture[] {
  const first = FIXTURE_SPECIES[0];
  const second = FIXTURE_SPECIES[1];
  if (first === undefined || second === undefined) {
    throw new Error('the shared fixture lost its first two species');
  }
  return [
    { ...first, evolutionChain: [1] },
    { ...second, evolutionChain: [1, 2] },
  ];
}

/** Mounts the page at `path` and asserts the loader asked for `id` exactly once. */
async function expectRouteId(mock: MockTransport, path: string, id: number): Promise<void> {
  // counted as a delta: an earlier mount's neighbour warming may already have asked for this id
  const before = countForId(mock, COMPOSED_PAGE_OPERATION, id);
  const app = await mountRoute({ transport: mock.transport, path });
  await waitFor(() => dexOf(app.wrapper) === String(id), app.client, `dex ${id}`);
  // the navigation's composed request names its own id, once; the warming the screen starts after
  // it mounted issues composed requests of its own, and always for the species beside it
  expect(countForId(mock, COMPOSED_PAGE_OPERATION, id)).toBe(before + 1);
  expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
  app.dispose();
}

/** Mounts the real page under the app's router, with no layout. */
async function mountRoute(options: {
  readonly transport: TransportFn;
  readonly path: string;
}): Promise<ReturnType<typeof mountRouteWith>> {
  const app = mountRouteWith(SpeciesPage, options);
  await app.router.push(options.path);
  await app.router.isReady();
  return app;
}

/** Mounts the routed page inside the real layout. */
async function mountWholeApp(options: {
  readonly transport: TransportFn;
  readonly path: string;
}): Promise<Awaited<ReturnType<typeof mountApp>>> {
  return mountApp({ transport: options.transport, path: options.path });
}

/** The dex number the visible page renders. */
function dexOf(wrapper: ReturnType<typeof mount>): string {
  try {
    return wrapper.find('[data-testid="dex-number"]').text();
  } catch {
    console.log('DEBUG html', wrapper.html().slice(0, 600));
    throw new Error('no dex');
  }
}

/**
 * Every request the mock transport recorded **for `id` itself**, with its operation.
 *
 * The species screen warms the species either side of the one on screen (`src/pages/[[id]].vue`), so
 * a raw request log is the navigation's read *plus* the preload. Every "what did this navigation
 * cost" claim below is about `id`'s own reads, which is what this returns.
 */
function requestsFor(mock: MockTransport, id: number): readonly string[] {
  return mock.calls
    .filter((call) => !isWarmRequest(call, id))
    .map((call) => call.operationName);
}

/** Mounts one fragment component on the app's client and router, and nothing else. */
function mountFragment(
  component: Parameters<typeof mount>[0],
  props: Readonly<Record<string, unknown>>,
  plugins: MountPlugins,
): ReturnType<typeof mount> {
  return mount(component, { props, global: { plugins } });
}

describe('REQ-1: one source of truth per route', () => {
  it('renders the loader’s query from the cache with exactly one request for the navigation', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });

    // The route's documents load in the background (`routing.loaders: 'background'`), so the page
    // mounts with its own pending state and the loader's one request fills it in place.
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(dexOf(app.wrapper)).toBe('1');
    expect(app.wrapper.find('[data-testid="flavor-text"]').text()).toContain('seed');

    // The component's handle did read the document (it renders `Info` data) and still no second
    // request went out: it is the same read, through the cache. Exactly one composed request, the
    // one the navigation's loader started.
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);
    await flushPromises();
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    app.dispose();
  });

  it('exposes useQuery’s whole handle, sourced from the loader', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = mountRouteWith(RouteQueryHarness, { transport: mock.transport, path: '/1' });
    await app.router.push('/1');
    await app.router.isReady();
    await waitFor(
      () => app.wrapper.find('[data-testid="rq-name"]').text() === 'Bulbasaur',
      app.client,
      'the harness species',
    );

    expect(app.wrapper.find('[data-testid="rq-name"]').text()).toBe('Bulbasaur');
    expect(app.wrapper.find('[data-testid="rq-fetching"]').text()).toBe('false');
    expect(app.wrapper.find('[data-testid="rq-errors"]').text()).toBe('');
    expect(app.wrapper.find('[data-testid="rq-source"]').text()).toBe('cache');
    // `pageInfo` is the pagination surface: `Info` pages its moves one at a time.
    expect(app.wrapper.find('[data-testid="rq-next"]').text()).toBe('true');

    await app.wrapper.find('[data-testid="rq-load-next"]').trigger('click');
    await waitFor(
      () => mock.countPage('cursor:0') === 1,
      app.client,
      'the next move page',
    );
    await app.wrapper.find('[data-testid="rq-refetch"]').trigger('click');
    await waitFor(() => mock.count('Info') >= 2, app.client, 'the refetch');

    // the page handle pages and refetches through its own document (`Info`), never through the
    // composed one: the navigation's single composed request answered both declared documents, so
    // neither participant was requested on its own, and the handle's page request and refetch are
    // the only two `Info` requests
    expect(mock.count(COMPOSED_PAGE_OPERATION)).toBe(1);
    // the page's own two `Info` requests (the next move page and the refetch); the species screen's
    // neighbour warming asks for other ids and is not part of this count
    expect(countForId(mock, 'Info', 1)).toBe(2);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(0);
    app.dispose();
  });
});

describe('REQ-3: fragments resolve warm after the loader, with no waterfall', () => {
  it('mounts fragment children after the loader and issues no further request', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });
    // The route's documents load in the background: the page mounts first, the payload fills it
    await waitFor(
      () => app.wrapper.find('[data-testid="evolution-chain"]').findAll('a').length === 3,
      app.client,
      'the evolution chain',
    );
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    // The page rendered its own fragment children (the evolution chain) out of the loader's data…

    // …and mounting another consumer of the same colocated fragment, with the real reference the
    // page's masked object carries, costs nothing: the fragment is already in the cache.
    const data = app.client.readQuery<Info$result>(Info, { id: 1 }).data;
    const form = data?.species?.evolution_chain?.[1];
    expect(form).toBeDefined();
    const child = mountFragment(SpeciesPreview, { species: form, number: 2 }, app.fragmentPlugins);

    expect(child.find('a').attributes('href')).toBe('/2');
    expect(child.find('img').attributes('src')).toContain('http');
    expect(child.text()).toContain('Ivysaur');
    await flushPromises();
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    child.unmount();
    app.dispose();
  });

  it('resolves a layout fragment and a page fragment from their own two requests', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [2], delayMs: 5 });
    const app = await mountWholeApp({ transport: mock.transport, path: '/1' });

    // The layout's `Favorites` read and the route's `Info` read: the layout fragment (the bar) comes
    // from the first, the page fragments from the second.
    await waitFor(
      () => app.wrapper.find('[data-testid="favorites-list"] img').exists(),
      app.client,
      'the favourites bar',
    );
    expect(operationsWithoutWarming(mock.calls, 1)).toEqual([...WHOLE_APP_OPERATIONS].toSorted());
    expect(app.wrapper.find('[data-testid="favorites-list"] img').attributes('src')).toContain(
      'http',
    );
    expect(app.wrapper.find('[data-testid="evolution-chain"]').findAll('img')).toHaveLength(3);

    // A second consumer of the layout fragment, mounted after both reads settled: still nothing.
    const list = app.client.readQuery(FavoritesQuery, {}).data?.favorites;
    const entry = Array.isArray(list) ? list[0] : undefined;
    expect(entry).toBeDefined();
    const child = mountFragment(FavoritePreview, { species: entry }, app.fragmentPlugins);

    expect(child.find('img').attributes('src')).toContain('http');
    await flushPromises();
    expect(operationsWithoutWarming(mock.calls, 1)).toEqual([...WHOLE_APP_OPERATIONS].toSorted());

    child.unmount();
    app.dispose();
  });
});

describe('REQ-4: fragment-aware prefetch', () => {
  it('is a cache read, not a request, when the fragment is already warm', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    // Species 2's `SpeciesPreview` fields came with the page's own composed request (it is in the
    // evolution chain, and the chain's entries are part of the `Info` selection the composed
    // document carries), so the hover's fragment read is already warm and issues nothing. The
    // group's `SpeciesTypes` is a different document, and the chain entries do not select `types`,
    // so that half of the hover warms species 2 with its own one request.
    const entries = app.wrapper.find('[data-testid="evolution-chain"]').findAll('a');
    await entries[1]?.trigger('mouseenter');
    await flushPromises();
    // Everything species 2 needed was already on the wire: the screen warms the species beside it on
    // mount (one composed request per neighbour), so the hover's fragment read is a cache read and
    // adds nothing.
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    const warm = app.client.readFragment(SpeciesPreviewFragment, {
      parent: 'Species:2',
      variables: {},
    });
    expect(warm.data?.name).toBe('Ivysaur');
    app.dispose();
  });

  it('warms a species the page never loaded, and the click that follows costs no request', async () => {
    // A chain that does not contain the next species, so its record is genuinely cold.
    const species = coldNextFixture();
    const mock = createMockTransport({ species, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });
    expect(requestsFor(mock, 1)).toEqual([...PAGE_OPERATIONS]);

    // The screen itself warms its two neighbours on mount (`src/pages/[[id]].vue`): species 2's
    // `Info` and `SpeciesTypes` are on the wire before the reader does anything. This is the
    // requirement — "preload the next and previous species" — measured on its own.
    await waitFor(
      () =>
        app.client.readFragment(SpeciesPreviewFragment, {
          parent: 'Species:2',
          variables: {},
        }).data?.name === 'Ivysaur',
      app.client,
      'the neighbour warming',
    );
    const warmed = mock.calls.length;
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);

    // Hovering `next` therefore finds the fragment warm and issues nothing of its own…
    const next = app.wrapper.find('nav a');
    expect(next.attributes('href')).toBe('/2');
    await next.trigger('mouseenter');
    await flushPromises();
    expect(mock.calls.length).toBe(warmed);

    // …and the navigation the hover was for is served from the same warm data: one composed request
    // for species 2 in total, the one the screen's warm started.
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    await next.trigger('click');
    await waitFor(() => dexOf(app.wrapper) === '2', app.client, 'dex 2');

    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 2)).toBe(1);
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    app.dispose();
  });
});

describe('REQ-5: route params to variables', () => {
  it('maps the route’s id segment into the loader’s variables', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });

    // `/` (the absent segment), an explicit id, and a non-numeric segment that falls back to 1.
    await expectRouteId(mock, '/', 1);
    await expectRouteId(mock, '/2', 2);
    await expectRouteId(mock, '/bulbasaur', 1);
    // three navigations (one composed request each, asserted per id above) and the one-step warming
    // each mounted screen starts: `/` and `/bulbasaur` open species 1 and warm 2, `/2` warms 1 and 3
    expect(mock.count(COMPOSED_PAGE_OPERATION)).toBe(7);
  });

  it('refetches when the id changes on the same route, without remounting the page', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });
    const page = app.wrapper.findComponent(SpeciesPage);
    expect(page.exists()).toBe(true);
    const uid = page.vm.$.uid;

    await app.router.push('/2');
    await waitFor(() => dexOf(app.wrapper) === '2', app.client, 'dex 2');

    // the same component instance rendered the new id: no remount, no blank frame
    expect(app.wrapper.findComponent(SpeciesPage).vm.$.uid).toBe(uid);
    // one composed read of the new id in total: the *first* screen warmed species 2 (it is next to
    // 1), so the navigation that follows is a cache read or a join rather than a request of its own.
    // The rest of the composed traffic is the species the two screens warmed beside themselves.
    expect(
      mock.calls.filter(
        (call) => call.variables['id'] === 2 && call.operationName === COMPOSED_PAGE_OPERATION,
      ),
    ).toHaveLength(PAGE_OPERATIONS.length);
    expect(mock.count(COMPOSED_PAGE_OPERATION)).toBe(3);
    expect(countForId(mock, 'Info', 1)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 1)).toBe(0);
    expect(app.wrapper.find('[data-testid="flavor-text"]').text()).toContain('bulb');

    app.dispose();
  });
});

describe('REQ-6: failure modes', () => {
  it('shows a GraphQL error from the loader instead of blanking the app', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/999' });

    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'the error panel',
    );
    expect(app.wrapper.text()).toContain('No Pokémon found with id 999');
    app.dispose();
  });

  it('carries the loader’s GraphQL error on the handle, merged and deduplicated', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = mountRouteWith(RouteQueryHarness, { transport: mock.transport, path: '/999' });
    await app.router.push('/999');
    await app.router.isReady();
    await waitFor(
      () => app.wrapper.find('[data-testid="rq-errors"]').text().length > 0,
      app.client,
      'the merged errors on the handle',
    );

    // The failure is on the handle's `errors`, exactly once. It arrives from the **composed** loader:
    // while a composed request is open, the record's own document loader is paused behind the claim,
    // so it never sent a request of its own and its own `error` ref (`rq-loader-errors`) stays empty.
    // `withComposedFailure` is what folds the composed loader's failure into `errors`, which is the
    // surface the app renders: `[[id]].vue`'s error row reads `errors`/`fetching`, which is why an
    // out-of-range id lands on `ErrorPanel` (`integration.test.ts`, "No Pokémon found with id 1026")
    // rather than on a blank screen or a cancelled navigation.
    expect(app.wrapper.find('[data-testid="rq-errors"]').text()).toBe(
      'No Pokémon found with id 999',
    );
    expect(app.wrapper.find('[data-testid="rq-loader-errors"]').text()).toBe('');
    app.dispose();
  });

  it('keeps the out-of-range failure from cancelling the navigation', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });

    await expect(app.router.push('/152')).resolves.toBeUndefined();
    expect(app.router.currentRoute.value.path).toBe('/152');
    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'the error panel',
    );
    app.dispose();
  });
});

describe('REQ-3: navigation edge cases', () => {
  it('serves a back navigation from the cache with zero requests', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 5 });
    const app = await mountRoute({ transport: mock.transport, path: '/1' });
    await app.router.push('/2');
    await waitFor(() => dexOf(app.wrapper) === '2', app.client, 'dex 2');
    const afterForward = mock.calls.length;
    // the two visited species cost one composed read each (species 2's is the warm screen 1 started)
    expect(
      mock.calls.filter(
        (call) =>
          call.operationName === COMPOSED_PAGE_OPERATION && (call.variables['id'] === 1 || call.variables['id'] === 2),
      ),
    ).toHaveLength(PAGE_OPERATIONS.length * 2);

    app.router.back();
    await waitFor(() => dexOf(app.wrapper) === '1', app.client, 'dex 1 again');

    // the way back is a cache read: not one new request, of any kind
    expect(mock.calls.length).toBe(afterForward);
    expect(app.wrapper.find('[data-testid="flavor-text"]').text()).toContain('seed');
    app.dispose();
  });


});
