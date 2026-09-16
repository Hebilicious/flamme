// @vitest-environment jsdom
/**
 * `useRouteQuery` and the loaders map, mounted the way a page mounts them.
 *
 * The composable needs a component setup and a router, so this suite runs under jsdom and mounts a
 * real app: a real `Client` with a counting transport, the app plugin, `DataLoaderPlugin` before the
 * router and the loader listed in `meta.loaders`. Nothing is stubbed, so what is asserted is the
 * wiring a page gets.
 */
import { createApp, defineComponent, h, nextTick, type App as VueApp } from 'vue';
import {
  RouterView,
  createMemoryHistory,
  createRouter,
  type RouteLocation,
  type Router,
} from 'vue-router';
import {
  createClient,
  type Artifact,
  type CachePolicy,
  type Client,
  type TransportFn,
  type TransportRequest,
} from '@flamme/runtime';
import { FlammePlugin } from '@flamme/vue';
import { describe, expect, it } from 'vitest';

import { DataLoaderPlugin, QueryLoaderError, type RouteQueryLoader } from '../src/loader.js';
import { createRouteLoaders, routeLoadersKey, useRouteLoaders } from '../src/loaders.js';
import { useRouteQuery, type RouteQueryHandle } from '../src/query.js';
import { VARIABLES, helloArtifact, helloPayload, type HelloData } from './fixture.js';

/** One mounted page: its handle, the router, and the requests the transport recorded. */
interface MountedQuery {
  handle(): RouteQueryHandle<HelloData>;
  readonly router: Router;
  readonly client: Client;
  readonly requests: readonly TransportRequest[];
  dispose(): void;
}

/** Options for {@link mountQuery}: what the transport answers, and how the page reads. */
interface MountQueryOptions {
  readonly path: string;
  /** The document the route loader owns; the `Hello` fixture when absent. */
  readonly artifact?: Artifact<'query', HelloData>;
  readonly respond?: TransportFn;
  readonly variables?: (route: RouteLocation) => { readonly id: number };
  readonly policy?: CachePolicy;
  readonly enabled?: (route: RouteLocation) => boolean;
  /** The handle's own `enabled`, as `useRouteQuery`'s options take it. */
  readonly readEnabled?: () => boolean;
  /**
   * `true` to put the loader only in `meta.pageLoaders`: the shape a composed record has, where no
   * navigation guard runs it and the component's `loader()` call is what starts its request.
   */
  readonly unattached?: boolean;
  readonly fetchOnMount?: boolean;
  readonly withPlugin?: boolean;
  readonly provideLoaders?: boolean;
  /** `true` to make the loader background: the handle reports `fetching` until the payload lands. */
  readonly background?: boolean;
}

/**
 * Mounts a one-route app whose page captures its `useRouteQuery` handle, then navigates to `path`.
 *
 * The client, the router, the plugin order and the loader are the documented ones; the only thing
 * this harness adds is a variable to read the handle from.
 */
async function mountQuery(options: MountQueryOptions): Promise<MountedQuery> {
  const requests: TransportRequest[] = [];
  const respond =
    options.respond ??
    ((): Promise<{ data: Record<string, unknown> }> =>
      Promise.resolve({ data: helloPayload('hi') }));
  const client = createClient({
    fetch: (request, signal) => {
      requests.push(request);
      return respond(request, signal);
    },
  });
  const loaders = createRouteLoaders(client);
  const loader = loaders.query({
    artifact: options.artifact ?? helloArtifact(),
    variables: options.variables ?? (() => ({ id: 1 })),
    ...(options.policy === undefined ? {} : { policy: options.policy }),
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    ...(options.background === undefined ? {} : { background: options.background }),
  });

  let captured: RouteQueryHandle<HelloData> | null = null;
  const page = defineComponent({
    name: 'CapturingPage',
    setup() {
      captured = useRouteQuery(loader, {
        ...(options.fetchOnMount === undefined ? {} : { fetchOnMount: options.fetchOnMount }),
        ...(options.readEnabled === undefined ? {} : { enabled: options.readEnabled }),
      });
      return () => h('div', { 'data-testid': 'page' });
    },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/hello/:id',
        component: page,
        meta:
          options.unattached === true
            ? { loaders: [], pageLoaders: [loader] }
            : { loaders: [loader] },
      },
    ],
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(FlammePlugin, { client });
  if (options.provideLoaders ?? true) {
    const key = routeLoadersKey<{ hello: RouteQueryLoader<HelloData> }>();
    app.provide(key, { hello: loader });
  }
  if (options.withPlugin ?? true) {
    app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
  }
  app.use(router);
  app.mount(document.createElement('div'));
  await router.push(options.path);
  await router.isReady();

  return {
    handle(): RouteQueryHandle<HelloData> {
      if (captured === null) {
        throw new Error('the page did not capture a handle');
      }
      return captured;
    },
    router,
    client,
    requests,
    dispose(): void {
      app.unmount();
      client.dispose();
    },
  };
}

/** Runs the microtask queue to completion, so a fire-and-forget send settles. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** The `useRouteQuery` thread of the suite. */
describe('useRouteQuery', () => {
  it('renders the loader’s read with useQuery’s handle and no request of its own', async () => {
    const mounted = await mountQuery({ path: '/hello/1' });
    const handle = mounted.handle();

    expect(mounted.requests).toHaveLength(1);
    expect(handle.data.value).toEqual({ message: 'hi' });
    expect(handle.errors.value).toBeNull();
    expect(handle.fetching.value).toBe(false);
    expect(handle.partial.value).toBe(false);
    expect(handle.stale.value).toBe(false);
    expect(handle.variables.value).toEqual({ id: 1 });
    // no `refetch` spec on the fixture artifact, so there is no pagination surface
    expect(handle.pageInfo!.value).toBeNull();
    expect(handle.hasNextPage!.value).toBe(false);
    expect(handle.loadingNextPage.value).toBe(false);
    expect(handle.loadingPreviousPage!.value).toBe(false);
    expect(handle.store).toBeDefined();
    expect(handle.loaderError.value).toBeNull();

    // the handle's own read joined the loader's: still one wire request after a full flush
    await nextTick();
    expect(mounted.requests).toHaveLength(1);
    void VARIABLES;

    mounted.dispose();
  });

  it('refetches with NetworkOnly through the loader’s document', async () => {
    const mounted = await mountQuery({ path: '/hello/1' });
    expect(mounted.requests).toHaveLength(1);

    // Let the handle's own cache-served initial send settle first: the client deduplicates by
    // `(hash, variables)`, so a refetch that races it joins that read instead of starting one.
    await settle();

    await mounted.handle().refetch();

    expect(mounted.requests).toHaveLength(2);
    mounted.dispose();
  });

  it('follows the route when the param changes on the same route', async () => {
    const mounted = await mountQuery({
      path: '/hello/1',
      variables: (route) => ({ id: Number(route.params['id']) }),
      respond: async (request) => ({ data: helloPayload(`id:${String(request.variables['id'])}`) }),
    });
    expect(mounted.handle().data.value?.message).toBe('id:1');

    await mounted.router.push('/hello/2');
    await nextTick();

    expect(mounted.handle().data.value?.message).toBe('id:2');
    expect(mounted.handle().variables.value).toEqual({ id: 2 });
    expect(mounted.requests).toHaveLength(2);
    mounted.dispose();
  });

  it('merges the loader’s GraphQL error into errors and exposes it as loaderError', async () => {
    const mounted = await mountQuery({
      path: '/hello/1',
      respond: async () => ({ data: null, errors: [{ message: 'No species found' }] }),
    });
    const handle = mounted.handle();

    expect(handle.loaderError.value).toBeInstanceOf(QueryLoaderError);
    expect(handle.loaderError.value?.errors).toEqual([{ message: 'No species found' }]);
    // once, even though the handle's own read reports the same document's failure
    expect(handle.errors.value).toEqual([{ message: 'No species found' }]);
    expect(handle.data.value).toBeNull();
    mounted.dispose();
  });

  it('surfaces a transport failure once, on the handle and on the loader error', async () => {
    const mounted = await mountQuery({
      path: '/hello/1',
      respond: async () => {
        throw new Error('transport exploded');
      },
    });
    const handle = mounted.handle();

    // the loader's own message (the client's transport error) is the only one the page renders
    expect(handle.loaderError.value).toBeInstanceOf(QueryLoaderError);
    expect(handle.errors.value).toHaveLength(1);
    expect(handle.errors.value?.[0]?.message).toBe(handle.loaderError.value?.errors[0]?.message);
    expect(handle.data.value).toBeNull();
    expect(handle.fetching.value).toBe(false);
    mounted.dispose();
  });

  it('honours the loader’s enabled predicate and never sends', async () => {
    const mounted = await mountQuery({ path: '/hello/1', enabled: () => false });

    expect(mounted.requests).toHaveLength(0);
    expect(mounted.handle().data.value).toBeNull();
    mounted.dispose();
  });

  it('starts a loader that lives only in meta.pageLoaders', async () => {
    // the composed-record shape: no guard runs the record's own loader, so the handle's `loader()`
    // call in setup is what starts it (and `useQuery`'s own fetch joins that one request)
    const mounted = await mountQuery({ path: '/hello/1', unattached: true });
    await settle();

    expect(mounted.requests).toHaveLength(1);
    expect(mounted.handle().data.value).toEqual({ message: 'hi' });
    mounted.dispose();
  });

  it('does not send when the handle is disabled and the loader lives only in meta.pageLoaders', async () => {
    // `enabled: () => false` must suppress the request the handle's own `loader()` call would start
    const mounted = await mountQuery({
      path: '/hello/1',
      unattached: true,
      readEnabled: () => false,
    });
    await settle();

    expect(mounted.requests).toHaveLength(0);
    expect(mounted.handle().data.value).toBeNull();
    expect(mounted.handle().loaderError.value).toBeNull();
    mounted.dispose();
  });

  it('honours fetchOnMount: false, leaving the loader’s request as the only one', async () => {
    const mounted = await mountQuery({ path: '/hello/1', fetchOnMount: false });

    expect(mounted.requests).toHaveLength(1);
    expect(mounted.handle().data.value).toEqual({ message: 'hi' });
    mounted.dispose();
  });

  it('carries the cursor surface for a cursor-paginated document', async () => {
    const mounted = await mountQuery({ path: '/hello/1' });
    const handle = mounted.handle();
    for (const member of CURSOR_SURFACE) {
      expect(Object.hasOwn(handle, member)).toBe(true);
    }
    mounted.dispose();
  });

  it('omits the cursor surface for an offset-paginated document', async () => {
    // `useQuery` builds its cursor surface only for a cursor document, and the route handle has to
    // copy that decision instead of always carrying the keys (`review-f5d`): an unchanged spread
    // would hand every offset page a `loadPreviousPage` that cannot exist.
    const mounted = await mountQuery({ path: '/hello/1', artifact: offsetHelloArtifact() });
    const handle = mounted.handle();
    for (const member of CURSOR_SURFACE) {
      expect(Object.hasOwn(handle, member)).toBe(false);
    }
    expect(Object.hasOwn(handle, 'loadNextPage')).toBe(true);
    mounted.dispose();
  });

  it('fails readably when DataLoaderPlugin is missing', async () => {
    const client = createClient({ fetch: async () => ({ data: helloPayload('hi') }) });
    const loaders = createRouteLoaders(client);
    const loader = loaders.query({ artifact: helloArtifact(), variables: VARIABLES });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/hello/:id', component: { render: () => null } }],
    });
    const app = createApp({ render: () => null });
    app.use(FlammePlugin, { client });
    app.use(router);

    expect(() => app.runWithContext(() => useRouteQuery(loader))).toThrow(/DataLoaderPlugin/);

    client.dispose();
  });

  it('reports fetching and no data while a background loader’s read is on the wire', async () => {
    let answer: ((value: { readonly data: Record<string, unknown> }) => void) | undefined;
    const mounted = await mountQuery({
      path: '/hello/1',
      background: true,
      respond: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const handle = mounted.handle();

    // the navigation committed with the request still unanswered
    expect(mounted.router.currentRoute.value.path).toBe('/hello/1');
    expect(mounted.requests).toHaveLength(1);
    expect(handle.data.value).toBeNull();
    expect(handle.fetching.value).toBe(true);

    answer?.({ data: helloPayload('hi') });
    await settle();

    expect(handle.data.value).toEqual({ message: 'hi' });
    expect(handle.fetching.value).toBe(false);
    mounted.dispose();
  });
});

/** The provided loaders map. */
describe('useRouteLoaders', () => {
  it('returns the map an app provided', async () => {
    const client = createClient({ fetch: async () => ({ data: helloPayload('hi') }) });
    const loaders = createRouteLoaders(client);
    const loader = loaders.query({ artifact: helloArtifact(), variables: VARIABLES });
    const key = routeLoadersKey<{ hello: RouteQueryLoader<HelloData> }>();
    const app: VueApp = createApp({ render: () => null });
    app.provide(key, { hello: loader });

    expect(app.runWithContext(() => useRouteLoaders(key).hello)).toBe(loader);

    client.dispose();
  });

  it('throws a readable error when nothing was provided', () => {
    const app: VueApp = createApp({ render: () => null });
    const key = routeLoadersKey<{ hello: RouteQueryLoader<HelloData> }>();

    expect(() => app.runWithContext(() => useRouteLoaders(key))).toThrow(
      /No route loaders were provided/,
    );
  });
});

/** The members `useQuery` exposes for a cursor-paginated document only (§6.8). */
const CURSOR_SURFACE = [
  'connection',
  'pageInfo',
  'hasNextPage',
  'hasPreviousPage',
  'loadingPreviousPage',
  'loadPreviousPage',
] as const;

/** The `Hello` document, paginated by offset: no cursors, no `pageInfo`, no previous arrow. */
function offsetHelloArtifact(): Artifact<'query', HelloData> {
  const artifact = helloArtifact();
  return {
    ...artifact,
    refetch: {
      path: ['message'],
      method: 'offset',
      mode: 'SinglePage',
      pageSize: 1,
      embedded: false,
      targetType: 'Query',
      paginated: false,
      direction: 'forward',
    },
  };
}
