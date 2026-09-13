// @vitest-environment jsdom
/**
 * The runtime half of "several documents on one route": a route whose record carries two documents
 * runs two requests during navigation, the page reads them by handle and by index from the cache the
 * navigation filled, and the second document is loaded even when no component reads it.
 *
 * The registry augmentation below is what the generated `$flamme/routes` module writes for such an
 * app; here it is written by hand so `usePageQuery({ document })` is typed exactly as it is in an
 * app (an un-augmented registry makes every named read a compile error, which is the point).
 */
import type { Client, TransportFn } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createFlammeRouter, usePageQuery } from '../src/auto.js';
import { createPageLoader, type FlammeRoute } from '../src/define.js';
import type { RouteQueryLoader } from '../src/loader.js';
import {
  helloArtifact,
  speciesInfoArtifact,
  speciesPayload,
  type HelloData,
  type SpeciesData,
} from './fixture.js';

declare module '../src/auto.js' {
  interface FlammeGeneratedPageDocuments {
    readonly hello: HelloData;
  }
  interface FlammeGeneratedRouteDocuments {
    readonly species: readonly [SpeciesData, HelloData];
  }
}

/** One recorded wire request. */
interface WireCall {
  readonly name: string;
}

/** A counting transport over the two fixture documents. */
function countingTransport(): {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  count(name: string): number;
} {
  const calls: WireCall[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName });
    if (request.operationName === 'SpeciesInfo') {
      const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 1;
      return Promise.resolve({ data: speciesPayload(id, 'Bulbasaur') });
    }
    return Promise.resolve({ data: { message: 'hello from Hello' } });
  };
  return { fetch, calls, count: (name) => calls.filter((call) => call.name === name).length };
}

const SPECIES = speciesInfoArtifact();
const HELLO = helloArtifact();

/** The species name or the message of a read, whichever the document selected. */
function textOf(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return 'cold';
  }
  const message: unknown = Reflect.get(value, 'message');
  if (typeof message === 'string') {
    return message;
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

/** The route's primary loader: the `SpeciesInfo` document, driven by the route's `id`. */
function primaryLoader(): NonNullable<FlammeRoute['loaders']>[number] {
  return {
    load: (client: Client): RouteQueryLoader<unknown> =>
      createPageLoader(client, SPECIES, [
        { variable: 'id', param: 'id', coercion: 'int', required: true },
      ]),
  };
}

/** The route's two loaders: the primary `SpeciesInfo` and the handled `Hello`. */
function loaders(): NonNullable<FlammeRoute['loaders']> {
  return [
    primaryLoader(),
    {
      handle: 'hello',
      load: (client: Client): RouteQueryLoader<unknown> => createPageLoader(client, HELLO, []),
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

/**
 * Mounts the page, which reads the primary document always and the handled one when `read` is
 * `'both'`, so the unread document's request is observable.
 */
async function mountPage(read: 'both' | 'primary'): Promise<{
  readonly mounted: Mounted;
  readonly transport: ReturnType<typeof countingTransport>;
}> {
  const transport = countingTransport();
  const flamme = createFlamme({ fetch: transport.fetch });
  const Page = defineComponent({
    name: 'TwoDocumentPage',
    setup() {
      const primary = usePageQuery();
      const named = read === 'both' ? usePageQuery({ document: 'hello' }) : undefined;
      const indexed = read === 'both' ? usePageQuery({ document: 1 }) : undefined;
      return () =>
        h('div', { 'data-testid': 'page' }, [
          h('span', { 'data-testid': 'primary' }, textOf(primary.data.value)),
          h('span', { 'data-testid': 'named' }, textOf(named?.data.value)),
          h('span', { 'data-testid': 'indexed' }, textOf(indexed?.data.value)),
        ]);
    },
  });
  const generated: readonly FlammeRoute[] = [
    {
      name: 'species',
      path: '/:id',
      component: Page,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: loaders(),
    },
  ];
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: generated,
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
    mounted: {
      app,
      router: created.router,
      client: flamme.client,
      text: (selector) => container.querySelector(selector)?.textContent ?? null,
      run: <T,>(call: () => T): T => app.runWithContext(call),
      dispose: () => {
        flamme.dispose();
      },
    },
    transport,
  };
}

describe('two documents on one route', () => {
  it('issues one request per declared document during navigation, the unread one included', async () => {
    const { mounted, transport } = await mountPage('primary');

    expect(transport.calls.map((call) => call.name).toSorted()).toEqual(['Hello', 'SpeciesInfo']);
    expect(transport.count('SpeciesInfo')).toBe(1);
    expect(transport.count('Hello')).toBe(1);
    // the page never read the handled document; the navigation loaded it anyway
    expect(mounted.text('[data-testid="named"]')).toBe('cold');

    mounted.dispose();
  });

  it('reads every document from the cache the navigation filled, with no component request', async () => {
    const { mounted, transport } = await mountPage('both');

    expect(mounted.text('[data-testid="primary"]')).toBe('Bulbasaur');
    expect(mounted.text('[data-testid="named"]')).toBe('hello from Hello');
    // index 1 is the same loader as the `hello` handle
    expect(mounted.text('[data-testid="indexed"]')).toBe('hello from Hello');

    await nextTick();
    expect(transport.calls).toHaveLength(2);

    mounted.dispose();
  });

  it('throws FLM4013 for a handle the route does not declare', async () => {
    const { mounted } = await mountPage('primary');

    // The handle does not exist in the generated registry, which is the point of the test, so the
    // call is forced through the type it would have in a project that never declared it.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an absent handle is the case under test
    const unknownHandle = { document: 'missing' } as unknown as Parameters<typeof usePageQuery>[0];
    expect(() => mounted.run(() => usePageQuery(unknownHandle))).toThrowError(/FLM4013/);

    mounted.dispose();
  });

  it('leaves a single-document route without a documents map', async () => {
    const transport = countingTransport();
    const flamme = createFlamme({ fetch: transport.fetch });
    const created = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
      routes: [
        {
          name: 'species',
          path: '/:id',
          component: { render: () => null },
          params: ['id'],
          meta: { flamme: 'page' },
          loaders: [primaryLoader()],
        },
      ],
    });
    const record = created.router.getRoutes().find((entry) => entry.name === 'species');

    expect(record?.meta['documents']).toBeUndefined();
    expect(record?.meta['loaders']).toHaveLength(1);

    flamme.dispose();
  });
});
