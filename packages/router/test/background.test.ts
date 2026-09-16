// @vitest-environment jsdom
/**
 * Background documents: a route whose read does not hold the navigation.
 *
 * The guard commits the navigation as soon as the loader has *started* the request, the page renders
 * its own pending state through `usePageQuery()`, and the payload lands in the cache when it
 * arrives. The real client, the real in-flight table and a transport the test releases by hand are
 * what make the numbers below numbers of wire requests.
 *
 * The claims:
 *
 * 1. a cold navigation of a background route resolves before the transport answers, while the page's
 *    handle reports `fetching` and no data, and paints the payload once it lands;
 * 2. the control: an awaited route is still held by the same transport;
 * 3. a failed background read lands on the page's own handle (`errors`), not on the navigation;
 * 4. SSR still awaits: with `DataLoaderPlugin`'s `isSSR`, the navigation does not resolve until the
 *    payload has arrived and the loader's own refs carry it;
 * 5. the background read is one request, deduped and joinable exactly as an awaited one: the page's
 *    own read joins it (one request, not two), and a second navigation to a route `prefetchRoute`
 *    warmed costs none.
 */
import type { Artifact, Client, TransportFn } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, describe, expect, it } from 'vitest';

import { usePageQuery } from '../src/auto.js';
import {
  createComposedPageLoader,
  createPageLoader,
  defineFlammeRoutes,
  type FlammeRoute,
} from '../src/define.js';
import type { RouteQueryLoader } from '../src/loader.js';
import { prefetchRoute } from '../src/prefetch-route.js';
import type { RouteQueryHandle } from '../src/query.js';
import {
  helloArtifact,
  noticeArtifact,
  type HelloData,
  type HelloInput,
  type NoticeData,
} from './fixture.js';
import { waitFor } from './harness.js';

const HELLO = helloArtifact();

/** One recorded wire request, with the variables it carried. */
interface WireCall {
  readonly name: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/**
 * A transport that holds every answer until the test releases it.
 *
 * The answer a release delivers is the transport's own promise outcome: `release()` resolves with
 * the fixture payload, `fail()` rejects, which is the transport failure the runtime classifies.
 */
interface Held {
  readonly fetch: TransportFn;
  readonly calls: WireCall[];
  /** How many requests the transport is holding right now. */
  held(): number;
  /** Answers every held request with the fixture payload. */
  release(): Promise<void>;
  /** Rejects every held request with `error`. */
  fail(error: unknown): Promise<void>;
}

function heldTransport(): Held {
  const calls: WireCall[] = [];
  let pending: { readonly settle: () => void; readonly reject: (error: unknown) => void }[] = [];
  const fetch: TransportFn = (request) => {
    calls.push({ name: request.operationName, variables: request.variables });
    const id = String(request.variables['id']);
    return new Promise((resolve, reject) => {
      pending.push({
        settle: () => {
          // the composed fixture selects both root fields; every other document selects one
          resolve({
            data:
              request.operationName === 'RoutePage'
                ? { message: `Hello ${id}`, notice: `Notice ${id}` }
                : { message: `Hello ${id}` },
          });
        },
        reject,
      });
    });
  };
  const drain = (): typeof pending => {
    const current = pending;
    pending = [];
    return current;
  };
  return {
    fetch,
    calls,
    held: () => pending.length,
    async release() {
      for (const entry of drain()) {
        entry.settle();
      }
      await nextTick();
    },
    async fail(error) {
      for (const entry of drain()) {
        entry.reject(error);
      }
      await nextTick();
    },
  };
}

/**
 * A catch-all that matches the router's initial `'/'` navigation.
 *
 * The fixture's only real route is `/:id`, so without this record vue-router warns that nothing
 * matched the path it resolves at install time. It carries no loader, so it costs no request and
 * none of the counts below change.
 */
function catchAllRecord(): FlammeRoute {
  return {
    name: 'catch-all',
    path: '/:pathMatch(.*)*',
    component: defineComponent({ name: 'CatchAll', render: () => null }),
    params: [],
    meta: { flamme: 'layout' },
    loaders: [],
  };
}

/** The one page route of the fixture, with a background or awaited loader. */
function routeTable(background: boolean): readonly FlammeRoute[] {
  return [
    {
      name: '[id]',
      path: '/:id',
      component: defineComponent({ name: 'Page', render: () => null }),
      params: ['id'],
      meta: { flamme: 'page' },
      loaders: [
        {
          load: (client): RouteQueryLoader<HelloData> =>
            createPageLoader(
              client,
              HELLO,
              [{ variable: 'id', param: 'id', coercion: 'int' }],
              undefined,
              background,
            ),
        },
      ],
    },
    catchAllRecord(),
  ];
}

/** What one mounted app exposes to a test. */
interface Mounted {
  readonly app: App;
  readonly router: Router;
  readonly client: Client;
  /** The handle the page component's `usePageQuery()` returned. */
  handle(): RouteQueryHandle<HelloData>;
  /** The loader the mounted record carries, for its own refs. */
  loader(): RouteQueryLoader<HelloData>;
  /** The text the page renders: its pending state, its errors, or its data. */
  text(): string;
  dispose(): void;
}

/** The loader of the mounted `[id]` record. */
function loaderOf(router: Router): RouteQueryLoader<HelloData> {
  const record = router.getRoutes().find((entry) => entry.name === '[id]');
  const loaders: unknown = record?.meta['loaders'];
  const first = Array.isArray(loaders) ? loaders[0] : undefined;
  if (typeof first !== 'function') {
    throw new Error('the mounted router lost the page loader');
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record's loader was built from HELLO
  return first as RouteQueryLoader<HelloData>;
}

/** Every mounted app of one test, torn down after it. */
const mountedApps: Mounted[] = [];

afterEach(() => {
  for (const app of mountedApps.splice(0)) {
    app.dispose();
  }
});

/** Mounts the fixture route table and returns before the first navigation. */
async function mountHeld(
  transport: Held,
  options: {
    readonly background?: boolean;
    readonly isSSR?: boolean;
    readonly table?: readonly FlammeRoute[];
  } = {},
): Promise<Mounted> {
  const flamme = createFlamme({ fetch: transport.fetch });
  let captured: RouteQueryHandle<HelloData> | undefined;
  const Page = defineComponent({
    name: 'Page',
    setup() {
      // the fixture artifact is what the record's loader runs, so the handle's data is `HelloData`
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the registry type is the app's own generated union, which this hand-built fixture does not declare
      captured = usePageQuery() as unknown as RouteQueryHandle<HelloData>;
      return undefined;
    },
    render: () => null,
  });
  const NonPage = defineComponent({ name: 'NonPage', render: () => null });
  const table = (options.table ?? routeTable(options.background ?? true)).map((route) =>
    Object.assign({}, route, {
      // The catch-all that answers the router's initial `'/'` navigation is a layout and declares no
      // query: `Page` would report FLM4010 there, which is right for a page and wrong for it.
      component: route.meta.flamme === 'page' ? Page : NonPage,
    }),
  );
  const router = createRouter({
    history: createMemoryHistory(),
    routes: defineFlammeRoutes(table, flamme.client),
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, {
    router,
    errors: [],
    ...(options.isSSR === true ? { isSSR: true } : {}),
  });
  app.use(router);
  app.mount(document.createElement('div'));
  // the router's initial navigation resolves `'/'`, which this single-route fixture does not match;
  // waiting for it keeps the dev-only R0004 warning out of the run
  await router.isReady();
  const mounted: Mounted = {
    app,
    router,
    client: flamme.client,
    handle: () => {
      if (captured === undefined) {
        throw new Error('the page component never ran: no navigation has settled yet');
      }
      return captured;
    },
    loader: () => loaderOf(router),
    text: () => {
      const handle = captured;
      if (handle === undefined) {
        return '';
      }
      if (handle.errors.value !== null) {
        return `error: ${handle.errors.value.map((error) => error.message).join(', ')}`;
      }
      if (handle.fetching.value) {
        return 'loading';
      }
      return handle.data.value?.message ?? 'empty';
    },
    dispose: () => {
      app.unmount();
      flamme.dispose();
    },
  };
  mountedApps.push(mounted);
  return mounted;
}

/** Lets pending timers and microtasks run. */
async function settle(ms = 20): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('a background route', () => {
  it('resolves the navigation before the transport answers, then paints the payload', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport);
    let resolved = false;
    const navigation = app.router.push('/1').then(() => {
      resolved = true;
      return undefined;
    });

    await navigation;

    // the guard committed without the response: one request is on the wire and still unanswered
    expect(resolved).toBe(true);
    expect(transport.calls).toHaveLength(1);
    expect(transport.held()).toBe(1);
    expect(app.router.currentRoute.value.path).toBe('/1');
    // the page renders its own pending state, from a handle that has not answered yet
    expect(app.handle().fetching.value).toBe(true);
    expect(app.handle().data.value).toBeNull();
    expect(app.text()).toBe('loading');

    await transport.release();
    await waitFor(() => app.handle().data.value !== null);

    expect(app.handle().fetching.value).toBe(false);
    expect(app.handle().data.value?.message).toBe('Hello 1');
    expect(app.text()).toBe('Hello 1');
    // the payload landed from the one request the guard had already started
    expect(transport.calls).toHaveLength(1);
    expect(transport.held()).toBe(0);
  });

  it('holds an awaited route on the same transport', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport, { background: false });
    let resolved = false;
    const navigation = app.router.push('/1').then(() => {
      resolved = true;
      return undefined;
    });

    await settle();
    // the control: without the option the navigation is still held by the read
    expect(resolved).toBe(false);
    expect(transport.held()).toBe(1);

    await transport.release();
    await navigation;
    expect(resolved).toBe(true);
    expect(app.router.currentRoute.value.path).toBe('/1');
  });

  it('lands a failed background read on the page handle', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport);
    await app.router.push('/1');

    // the navigation committed, so the failure cannot cancel it: it belongs to the read
    expect(app.handle().fetching.value).toBe(true);
    await transport.fail(new Error('the endpoint refused the read'));

    await waitFor(() => app.handle().errors.value !== null);

    expect(app.handle().fetching.value).toBe(false);
    expect(app.handle().data.value).toBeNull();
    // the read's own errors carry the transport failure; the navigation was never cancelled
    const errors = app.handle().errors.value ?? [];
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('Hello');
    // the runtime's own classification of a rejected transport, which is what `hint` names
    expect(Reflect.get(errors[0] ?? {}, 'code')).toBe('FLM3001');
    expect(app.text()).toContain('Hello');
    expect(app.router.currentRoute.value.path).toBe('/1');
  });

  it('still awaits the read on the server', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport, { isSSR: true });
    let resolved = false;
    const navigation = app.router.push('/1').then(() => {
      resolved = true;
      return undefined;
    });

    await settle();
    // a server render cannot paint a pending state, so the guard still waits for the payload
    expect(resolved).toBe(false);
    expect(transport.held()).toBe(1);

    await transport.release();
    await navigation;
    expect(resolved).toBe(true);
    // and the loader's own read committed the data, which is what the server render reads
    const state = app.app.runWithContext(() => app.loader()());
    expect(state.data.value?.message).toBe('Hello 1');
  });

  it('costs one request cold and none once prefetchRoute warmed the route', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport);

    await app.router.push('/2');
    // the page's own read joined the loader's request: the navigation is one request, not two
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]?.variables).toEqual({ id: 2 });
    await transport.release();
    await waitFor(() => app.handle().data.value !== null);
    expect(transport.calls).toHaveLength(1);

    // /3 is warmed before the navigation, so the navigation is a cache read
    const warm = prefetchRoute(app.client, app.router, app.router.resolve('/3'));
    await waitFor(() => transport.calls.length === 2);
    await transport.release();
    await warm;
    expect(transport.calls).toHaveLength(2);

    await app.router.push('/3');
    await settle();
    expect(transport.calls).toHaveLength(2);
    expect(app.handle().data.value?.message).toBe('Hello 3');
  });
});

describe('a background composed route', () => {
  /**
   * The composed document of the fixture: one operation over both participant documents, so the
   * composed request and each participant's own document request are three different requests and
   * the counts below are unambiguous.
   */
  const COMPOSED: Artifact<'query', NoticeData, HelloInput> = {
    name: 'RoutePage',
    kind: 'query',
    hash: 'route-page-composed-hash',
    raw: 'query RoutePage($id: Int!) { message(id: $id) notice(id: $id) }',
    rootType: 'Query',
    selection: {
      fields: {
        message: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'message(id: $id)',
          visible: true,
          loading: { kind: 'value' },
        },
        notice: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'notice(id: $id)',
          visible: true,
          loading: { kind: 'value' },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int' }, types: {}, defaults: { id: 1 }, runtimeScalars: {} },
  };
  const NOTICE = noticeArtifact();

  /** One record that composes: the guard runs the composed loader, the page reads `Notice`. */
  function composedTable(background: boolean): readonly FlammeRoute[] {
    return [
      {
        name: '[id]',
        path: '/:id',
        component: defineComponent({ name: 'Page', render: () => null }),
        params: ['id'],
        meta: { flamme: 'page' },
        loaders: [
          {
            load: (client): RouteQueryLoader<NoticeData> =>
              createComposedPageLoader(
                client,
                COMPOSED,
                [{ variable: 'id', param: 'id', coercion: 'int' }],
                ['Notice'],
                background,
              ),
          },
        ],
        unattachedLoaders: [
          {
            load: (client): RouteQueryLoader<NoticeData> =>
              createPageLoader(client, NOTICE, [{ variable: 'id', param: 'id', coercion: 'int' }]),
          },
        ],
        composedChain: ['Notice'],
      },
      catchAllRecord(),
    ];
  }

  it('reports the composed read as fetching while the page has no store request of its own', async () => {
    const transport = heldTransport();
    const app = await mountHeld(transport, { table: composedTable(true) });
    await app.router.push('/1');

    // the record's own document read is paused while the composed request is open, so the composed
    // loader is the only thing that knows the page's fields are still on their way
    expect(transport.calls).toEqual([{ name: 'RoutePage', variables: { id: 1 } }]);
    expect(app.handle().fetching.value).toBe(true);
    expect(app.handle().data.value).toBeNull();
    expect(app.text()).toBe('loading');

    // the composed payload lands: the pause drops and the page reads the record the composed write
    // already filled, with no second request (the composed document is a superset of its own)
    await transport.release();
    await waitFor(() => app.handle().data.value !== null);
    expect(transport.calls).toEqual([{ name: 'RoutePage', variables: { id: 1 } }]);
    expect(app.handle().fetching.value).toBe(false);
    expect(app.router.currentRoute.value.path).toBe('/1');
  });
});
