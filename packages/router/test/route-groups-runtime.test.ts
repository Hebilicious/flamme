// @vitest-environment jsdom
/**
 * The runtime half of route groups for layouts: a page, a group layout and a page inside the group.
 *
 * A group contributes no URL segment, so its layout is a **pathless record** that renders at the
 * page's own URL, and the pages inside it are records of their own. Each page component reads the
 * loader its own record carries (`usePageQuery()` with no argument); a layout component reads its
 * record's document with `useQuery(Document)`, which the navigation's loader has already written to
 * the cache. That is the whole point of the convention: a record reads its own document and nothing
 * else.
 *
 * The concurrency claim is measured here too: every loader of the matched records (the root
 * layout's, the group layout's and the page's) is issued in the same round trip, which the transport
 * below enforces by refusing to answer until all three requests have arrived.
 */
import type { Artifact, Client, TransportFn } from '@flamme/runtime';
import { createFlamme, useQuery } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App, type Component } from 'vue';
import { RouterView, createMemoryHistory, useRoute, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createFlammeRouter, usePageQuery } from '../src/auto.js';
import { createPageLoader, type FlammeRoute } from '../src/define.js';
import type { RouteQueryLoader } from '../src/loader.js';
import type { RouteParamSource } from '../src/variables.js';
import { helloArtifact, noticeArtifact, speciesInfoArtifact, speciesPayload } from './fixture.js';

const SPECIES = speciesInfoArtifact();
/** The group's own document: its own root field, so no other loader can answer for it. */
const TYPES = noticeArtifact();
/** The layout's own document, with no route params. */
const HELLO = helloArtifact('Hello', 'hello-hash');

/** The three documents one navigation of the fixture route renders. */
const DOCUMENTS = ['Hello', 'SpeciesInfo', 'SpeciesTypes'] as const;

/** One client-bound loader factory for one document. */
function loaderOf(
  artifact: Artifact<'query'>,
  params: readonly RouteParamSource[],
): (client: Client) => RouteQueryLoader<unknown> {
  return (client) => createPageLoader(client, artifact, params);
}

const ID_PARAM: readonly RouteParamSource[] = [
  { variable: 'id', param: 'id', coercion: 'int', required: true },
];

/**
 * A transport that answers only once **every** expected request has arrived, and that records how
 * many requests were in flight together.
 *
 * Two independent things are measured. The barrier gives a waterfall teeth: a request answered
 * before its siblings were requested rejects, and the rejection is what the navigation sees. The
 * peak in-flight count is what makes a serialization regression *observable*: `DataLoaderPlugin` is
 * installed with `errors: [QueryLoaderError]`, so a guard that awaited its loaders one at a time
 * turns the barrier's rejection into an expected error and the navigation still completes - the
 * names alone cannot tell the two apart. A concurrent guard issues every one of these requests
 * before any answer arrives, so the peak equals the number of documents; a serialized guard never
 * has two requests on the wire at once.
 */
function barrierTransport(
  expected: readonly string[],
  budgetMs = 250,
): {
  readonly fetch: TransportFn;
  readonly names: string[];
  readonly maxInFlight: () => number;
} {
  const names: string[] = [];
  let inFlight = 0;
  let peak = 0;
  const fetch: TransportFn = async (request) => {
    names.push(request.operationName);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    try {
      if (!expected.every((name) => names.includes(name))) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, budgetMs);
        });
      }
      const missing = expected.filter((name) => !names.includes(name));
      if (missing.length > 0) {
        throw new Error(
          `waterfall: "${request.operationName}" was answered before ${missing.join(', ')} was requested`,
        );
      }
      const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
      if (request.operationName === 'SpeciesInfo') {
        return { data: speciesPayload(id, 'Bulbasaur') };
      }
      if (request.operationName === 'SpeciesTypes') {
        return { data: { notice: `types of ${String(id)}` } };
      }
      return { data: { message: 'hello from the layout' } };
    } finally {
      inFlight -= 1;
    }
  };
  return { fetch, names, maxInFlight: () => peak };
}

/** The one text field of a read: the species name, the layout's message or the group's notice. */
function textOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return 'cold';
  }
  for (const field of ['message', 'notice'] as const) {
    const text: unknown = Reflect.get(value, field);
    if (typeof text === 'string') {
      return text;
    }
  }
  const species: unknown = Reflect.get(value, 'species');
  if (typeof species === 'object' && species !== null) {
    const name: unknown = Reflect.get(species, 'name');
    if (typeof name === 'string') {
      return name;
    }
  }
  return 'cold';
}

/** The page component inside the group: its own record's document, through `usePageQuery()`. */
const Page = defineComponent({
  name: 'GroupPage',
  setup() {
    const { data } = usePageQuery();
    return () =>
      h('div', { 'data-testid': 'page-root' }, [
        h('span', { 'data-testid': 'page' }, textOf(data.value)),
        h(RouterView),
      ]);
  },
});

/**
 * The group layout component: its own record's document, read with `useQuery`.
 *
 * A layout record has no page handle (`usePageQuery()` skips layout records by contract), so the
 * layout names its document. The navigation's loader for the same record has already written the
 * payload, so the read costs no request.
 */
const Group = defineComponent({
  name: 'GroupSection',
  setup() {
    const route = useRoute();
    const { data } = useQuery(TYPES, () => ({
      id: Number(route.params['id'] ?? 1),
    }));
    return () =>
      h('div', { 'data-testid': 'group-root' }, [
        h('span', { 'data-testid': 'group' }, textOf(data.value)),
        h(RouterView),
      ]);
  },
});

/** The group layout component of the unread case: it renders its slot, and reads nothing. */
const SilentGroup = defineComponent({
  name: 'SilentGroupSection',
  render: () =>
    h('div', [
      h('span', { 'data-testid': 'silent-group' }, 'types'),
      h(RouterView),
    ]),
});

/** The root layout: the routed page renders inside it. */
const Layout = defineComponent({
  name: 'RootLayout',
  render: () => h(RouterView),
});

/** The index page of the fixture: a page at `/`, so the root layout is a record of its own. */
const Home = defineComponent({
  name: 'HomePage',
  render: () => h('span', { 'data-testid': 'home' }, 'home'),
});

/**
 * The generated table of one group layout above one page: the shape `planRoutes` produces for
 * `(types)/+layout.vue` and `(types)/[id].vue` beside an `index.vue`.
 */
function routes(page: Component, group: Component): readonly FlammeRoute[] {
  return [
    {
      name: '+layout',
      path: '/',
      component: Layout,
      params: [],
      meta: { flamme: 'layout' },
      loaders: [{ load: loaderOf(HELLO, []) }],
    },
    {
      name: 'index',
      path: '/',
      parent: '+layout',
      segment: '',
      component: Home,
      params: [],
      meta: { flamme: 'page' },
      loaders: [],
    },
    {
      // the group layout: no URL segment of its own, so it renders at the root layout's URL
      name: '(types).+layout',
      path: '/',
      parent: '+layout',
      segment: '',
      component: group,
      params: ['id'],
      meta: { flamme: 'layout' },
      loaders: [{ load: loaderOf(TYPES, ID_PARAM) }],
    },
    {
      // a page inside the group: the group elides its segment, so its URL is `/:id`
      name: '(types).[id]',
      path: '/:id',
      parent: '(types).+layout',
      segment: ':id',
      component: page,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [{ load: loaderOf(SPECIES, ID_PARAM) }],
    },
  ];
}

/** What a mounted app exposes to a test. */
interface Mounted {
  readonly app: App;
  readonly router: Router;
  readonly client: Client;
  text(selector: string): string | null;
  run<T>(call: () => T): T;
  dispose(): void;
}

/** Mounts the fixture app and navigates to the page inside the group. */
async function mountGroup(
  transport: TransportFn,
  page: Component = Page,
  group: Component = Group,
): Promise<Mounted> {
  const flamme = createFlamme({ fetch: transport });
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: routes(page, group),
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, created.dataLoader());
  app.use(created.router);
  const container = document.createElement('div');
  app.mount(container);
  await created.router.push('/1');
  await created.router.isReady();
  await nextTick();
  return {
    app,
    router: created.router,
    client: flamme.client,
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
    run: <T>(call: () => T): T => app.runWithContext(call),
    dispose: () => {
      flamme.dispose();
    },
  };
}

describe('a group’s loader belongs to the group’s record', () => {
  it('gives each component the loader of the record that renders it', async () => {
    const mounted = await mountGroup(barrierTransport(DOCUMENTS).fetch);

    // the page reads its own document; the group reads its own, and neither reads the other's
    expect(mounted.text('[data-testid="page"]')).toBe('Bulbasaur');
    expect(mounted.text('[data-testid="group"]')).toBe('types of 1');

    mounted.dispose();
  });

  it('issues every matched record’s loaders in one round trip, never a waterfall', async () => {
    const transport = barrierTransport(DOCUMENTS);
    const mounted = await mountGroup(transport.fetch);

    expect(transport.names.toSorted()).toEqual([...DOCUMENTS].toSorted());
    // every request was on the wire before any answer arrived: a guard that awaited its loaders one
    // at a time can never reach two, and its barrier rejections are swallowed as expected errors
    expect(transport.maxInFlight()).toBe(DOCUMENTS.length);
    // the navigation completed: no loader was left waiting on another
    expect(mounted.router.currentRoute.value.path).toBe('/1');
    expect(mounted.text('[data-testid="group"]')).toBe('types of 1');

    mounted.dispose();
  });

  it('loads a declared document no component reads', async () => {
    // the group layout's component renders without reading: the declaration is what the
    // navigation's loader list is built from, so the request goes out anyway
    const transport = barrierTransport(DOCUMENTS);
    const mounted = await mountGroup(transport.fetch, Page, SilentGroup);

    expect(transport.names.toSorted()).toEqual([...DOCUMENTS].toSorted());
    expect(mounted.text('[data-testid="silent-group"]')).toBe('types');
    expect(mounted.text('[data-testid="page"]')).toBe('Bulbasaur');

    mounted.dispose();
  });

  it('rejects a request issued before its siblings, so a waterfall regression fails here', async () => {
    // The barrier above is only evidence if it has teeth: one request on its own (what a guard that
    // awaited its loaders in sequence would issue first) never gets an answer.
    const transport = barrierTransport(DOCUMENTS);
    const flamme = createFlamme({ fetch: transport.fetch });

    // the client wraps the transport's rejection in a `NetworkError`, so the barrier's own message
    // is the cause
    const rejection: unknown = await flamme.client.query(SPECIES, { variables: { id: 1 } }).then(
      () => null,
      (error: unknown) => error,
    );
    const cause = rejection instanceof Error ? rejection.cause : rejection;
    expect(String(cause)).toMatch(/waterfall/u);
    expect(transport.maxInFlight()).toBe(1);

    flamme.dispose();
  });
});

describe('the retired document option', () => {
  it('throws a message that points at fragments and component-owned queries', async () => {
    const mounted = await mountGroup(barrierTransport(DOCUMENTS).fetch);
    // the option is gone from the type, which is the point, so the call is forced through it
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an absent option is the case under test
    const retired = { document: 'types' } as unknown as Parameters<typeof usePageQuery>[0];

    expect(() => mounted.run(() => usePageQuery(retired))).toThrowError(/useFragment/u);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the indexed spelling is gone too
    const indexed = { document: 0 } as unknown as Parameters<typeof usePageQuery>[0];
    expect(() => mounted.run(() => usePageQuery(indexed))).toThrowError(/useQuery\(Document/u);

    mounted.dispose();
  });

  it('names both replacements at the call site', async () => {
    const mounted = await mountGroup(barrierTransport(DOCUMENTS).fetch);
    let message = '';
    mounted.run(() => {
      try {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an absent option is the case under test
        usePageQuery({ document: 'types' } as unknown as Parameters<typeof usePageQuery>[0]);
      } catch (error) {
        message = String(error);
      }
      return undefined;
    });

    expect(message).toContain('+page.types.gql');
    expect(message).toContain('useFragment');
    expect(message).toContain('useQuery');

    mounted.dispose();
  });
});
