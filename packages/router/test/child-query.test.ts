// @vitest-environment jsdom
/**
 * A component-owned query: a standalone document a component reads with `useQuery(Artifact,
 * variables)`.
 *
 * A route's own document is its record's document; a region that genuinely needs its own request
 * declares a standalone `.gql` document beside the component (no `+page` prefix) and reads it with
 * `useQuery`. That document is its own artifact, it is exported from the `$flamme` barrel like any
 * other (the compiler half of the claim is `@flamme/vite`'s `child-query.test.ts`), it issues its
 * **own** request, and it never participates in the route's composed request or its loader.
 *
 * The two claims measured here: mounting the component issues one request for the child's document
 * and nothing else (the route's document is untouched), and a second mount whose payload is already
 * in the cache issues no request at all and answers from the cache.
 */
import type { TransportFn, TransportRequest } from '@flamme/runtime';
import { createFlamme, useQuery } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { RouterView, createMemoryHistory, type Router } from 'vue-router';
import { describe, expect, it } from 'vitest';

import { createFlammeRouter, usePageQuery } from '../src/auto.js';
import { createPageLoader, type FlammeRoute } from '../src/define.js';
import { helloArtifact, noticeArtifact, speciesInfoArtifact, speciesPayload } from './fixture.js';
import { waitFor } from './harness.js';

/** The route's own document: what `+page.gql` declares. */
const ROUTE = speciesInfoArtifact();
/** The component-owned document: a standalone `.gql` beside the component. */
const CHILD = noticeArtifact();

/** One request the transport answered. */
interface Recorded {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** A transport that answers each document with a payload only it produces, and records the calls. */
function recordingTransport(
  calls: Recorded[],
): TransportFn {
  return (request: TransportRequest) => {
    calls.push({ name: request.operationName, variables: request.variables });
    if (request.operationName === 'SpeciesInfo') {
      return Promise.resolve({ data: speciesPayload(1, 'Bulbasaur') });
    }
    return Promise.resolve({ data: { notice: 'child document' } });
  };
}

/** The `species.name` one route handle's data carries, or `cold` for any other shape. */
function speciesNameOf(data: unknown): string {
  if (typeof data !== 'object' || data === null) {
    return 'cold';
  }
  const species: unknown = Reflect.get(data, 'species');
  if (typeof species !== 'object' || species === null) {
    return 'cold';
  }
  const name: unknown = Reflect.get(species, 'name');
  return typeof name === 'string' ? name : 'cold';
}

/** The page component: its record's own query, and a component-owned query beside it. */
const Page = defineComponent({
  name: 'ChildQueryPage',
  setup() {
    const own = usePageQuery();
    const child = useQuery(CHILD, () => ({ id: 1 }));
    return () =>
      h('div', [
        h('span', { 'data-testid': 'route' }, speciesNameOf(own.data.value)),
        h('span', { 'data-testid': 'child' }, child.data.value?.notice ?? 'cold'),
        h('span', { 'data-testid': 'child-fetching' }, String(child.fetching.value)),
        h(RouterView),
      ]);
  },
});

/** The route table: one record with its own document, exactly as the generator emits it. */
function table(): readonly FlammeRoute[] {
  return [
    {
      name: '[id]',
      path: '/:id',
      component: Page,
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [
        {
          load: (client) =>
            createPageLoader(client, ROUTE, [
              { variable: 'id', param: 'id', coercion: 'int', required: true },
            ]),
        },
      ],
    },
  ];
}

/** One mounted app: its router, the container and the requests the transport answered. */
interface Mounted {
  readonly app: App;
  readonly router: Router;
  readonly container: HTMLElement;
  text(selector: string): string | null;
  dispose(): void;
}

/**
 * Mounts the fixture app and navigates to `/1`, which runs the route's own loader.
 *
 * `existing` is the client of a previous mount: the cache is what the second mount's reads answer
 * from, so a test that measures "no request" has to share it.
 */
async function mountApp(
  calls: Recorded[],
  existing?: ReturnType<typeof createFlamme>,
): Promise<Mounted> {
  const flamme = existing ?? createFlamme({ fetch: recordingTransport(calls) });
  const created = await createFlammeRouter({
    client: flamme.client,
    history: createMemoryHistory(),
    routes: table(),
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
  // the component's own read is a store send, which is asynchronous: wait for its request
  await waitFor(() => calls.some((call) => call.name === CHILD.name));
  return {
    app,
    router: created.router,
    container,
    text: (selector) => container.querySelector(selector)?.textContent ?? null,
    dispose: () => {
      app.unmount();
      if (existing === undefined) {
        flamme.dispose();
      }
    },
  };
}

describe('a component-owned query', () => {
  it('issues its own request, and the route’s document is untouched', async () => {
    const calls: Recorded[] = [];
    const mounted = await mountApp(calls);

    // the navigation ran the route record's loader, and the component's `useQuery` ran its own:
    // two documents, two operations, neither carrying the other's fields
    expect(calls.map((call) => call.name).toSorted()).toEqual(
      [ROUTE.name, CHILD.name].toSorted(),
    );
    expect(calls.find((call) => call.name === CHILD.name)?.variables).toEqual({ id: 1 });
    expect(mounted.text('[data-testid="route"]')).toBe('Bulbasaur');
    expect(mounted.text('[data-testid="child"]')).toBe('child document');

    mounted.dispose();
  });

  it('answers from the cache when the payload is already there', async () => {
    const calls: Recorded[] = [];
    const flamme = createFlamme({ fetch: recordingTransport(calls) });
    const first = await mountApp(calls, flamme);
    expect(calls.map((call) => call.name).toSorted()).toEqual(
      [ROUTE.name, CHILD.name].toSorted(),
    );

    // A second mount sharing the client and its cache: the child's payload is already there, so its
    // read answers without a request, and the route's own document is not re-fetched either. The
    // first app stays mounted: the plugin disposes the client when its app unmounts, so an unmount
    // here would dispose the cache the second mount reads.
    const before = calls.length;
    const second = await mountApp(calls, flamme);

    expect(calls).toHaveLength(before);
    expect(second.text('[data-testid="child"]')).toBe('child document');
    expect(second.text('[data-testid="child-fetching"]')).toBe('false');
    second.dispose();
    first.dispose();
  });

  it('keeps the child document out of the route record’s loaders', async () => {
    // the route table is what the generator emits: a standalone document is a loader of no record,
    // so the route's own (and composed) request never carries it. The plan-level half of this claim
    // is `@flamme/vite`'s `child-query.test.ts`, over a real compile.
    const calls: Recorded[] = [];
    const mounted = await mountApp(calls);

    expect(table().flatMap((record) => record.loaders ?? [])).toHaveLength(1);
    expect(calls.map((call) => call.name)).toContain(CHILD.name);
    // the route's handle carries the route's document, not the child's
    const routeRecord = mounted.router.getRoutes().find((record) => record.name === '[id]');
    expect(routeRecord?.name).toBe('[id]');
    expect(mounted.text('[data-testid="route"]')).toBe('Bulbasaur');
    expect(helloArtifact().name).toBe('Hello');

    mounted.dispose();
  });
});
