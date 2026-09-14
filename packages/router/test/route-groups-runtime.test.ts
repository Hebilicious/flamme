// @vitest-environment jsdom
/**
 * The runtime half of route groups: two records, two components, two loaders, one navigation.
 *
 * A group is a **nested record**, not a second document on the page's record, so the page component
 * and the group component each read the loader their own record carries (`usePageQuery()` with no
 * argument). That is the whole point of the convention: the parent cannot read the group's document
 * and the group cannot read the parent's.
 *
 * The concurrency claim is measured here too: every loader of the matched records (the layout's, the
 * page's and the group's) is issued in the same round trip, which the transport below enforces by
 * refusing to answer until all three requests have arrived.
 */
import type { Artifact, Client, TransportFn } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App, type Component } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';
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
 * A transport that answers only once **every** expected request has arrived.
 *
 * A waterfall (one loader awaited before the next was issued) deadlocks here: the first request
 * waits out the budget and rejects, and the navigation fails with the message below. That is what
 * makes this test fail under sequential awaiting instead of merely timing out.
 */
function barrierTransport(
  expected: readonly string[],
  budgetMs = 250,
): {
  readonly fetch: TransportFn;
  readonly names: string[];
} {
  const names: string[] = [];
  const fetch: TransportFn = async (request) => {
    names.push(request.operationName);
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
  };
  return { fetch, names };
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

/** The page component: its own loader, and the group's section through `<RouterView />`. */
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

/** The group component: no argument, its own record's loader. */
const Group = defineComponent({
  name: 'GroupSection',
  setup() {
    const { data } = usePageQuery();
    return () => h('span', { 'data-testid': 'group' }, textOf(data.value));
  },
});

/** The layout: its own loader, then the routed page. */
const Layout = defineComponent({
  name: 'GroupLayout',
  render: () => h(RouterView),
});

/** The generated table of one page with one group nested under it. */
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
      name: '[id]',
      path: '/:id',
      parent: '+layout',
      component: page,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [{ load: loaderOf(SPECIES, ID_PARAM) }],
    },
    {
      name: '[id]/(types)',
      path: '',
      parent: '[id]',
      component: group,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [{ load: loaderOf(TYPES, ID_PARAM) }],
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

/** Mounts the fixture app and navigates to `/1`. */
async function mountGroup(transport: TransportFn, page: Component = Page): Promise<Mounted> {
  const flamme = createFlamme({ fetch: transport });
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: routes(page, Group),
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
    // the navigation completed: no loader was left waiting on another
    expect(mounted.router.currentRoute.value.path).toBe('/1');
    expect(mounted.text('[data-testid="group"]')).toBe('types of 1');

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

    flamme.dispose();
  });
});

describe('the retired document option', () => {
  it('throws a message that points at route groups', async () => {
    const mounted = await mountGroup(barrierTransport(DOCUMENTS).fetch);
    // the option is gone from the type, which is the point, so the call is forced through it
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an absent option is the case under test
    const retired = { document: 'types' } as unknown as Parameters<typeof usePageQuery>[0];

    expect(() => mounted.run(() => usePageQuery(retired))).toThrowError(/route group/u);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the indexed spelling is gone too
    const indexed = { document: 0 } as unknown as Parameters<typeof usePageQuery>[0];
    expect(() => mounted.run(() => usePageQuery(indexed))).toThrowError(/route group/u);

    mounted.dispose();
  });

  it('names the group the document moved to', async () => {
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

    expect(message).toContain('(types)/+page.gql');
    expect(message).toContain('usePageQuery()');

    mounted.dispose();
  });
});
