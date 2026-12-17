/**
 * End-to-end integration against the **real** client and the **real** vue-router navigation guard,
 * through the package's public entry (`src/index.ts`).
 *
 * This is the evidence for the install ordering, the abort bridge, the live cache view (a cache
 * write reaching the loader's `data` with no new request) and the stable reactive identity.
 */
import { createClient, type QueryResult } from '@flamme-graphql/runtime';
import { createApp, effect, nextTick, type App } from 'vue';
import {
  createMemoryHistory,
  createRouter,
  type RouteComponent,
  type RouteRecordRaw,
  type Router,
} from 'vue-router';
import { describe, expect, it } from 'vitest';

import { DataLoaderPlugin, prefetch, queryLoader, type QueryLoader } from '../src/index.js';
import {
  ROOT,
  VARIABLES,
  helloArtifact,
  helloPayload,
  helloSelection,
  type HelloData,
} from './fixture.js';
import { waitFor } from './harness.js';

/** A lazy page module exporting the loaders the navigation guard collects. */
function lazyPage(exports: Record<string, unknown>): RouteComponent {
  const load = (): Promise<Record<string, unknown>> => Promise.resolve(exports);
  return load;
}

function helloRoute(path: string, loader: QueryLoader<HelloData>): RouteRecordRaw {
  return { path, component: lazyPage({ useHello: loader }) };
}

/** The documented install order: the loader plugin is registered before the router. */
function createPublicHarness(routes: RouteRecordRaw[]): { app: App; router: Router } {
  const router = createRouter({ history: createMemoryHistory(), routes });
  router.onError(() => {});
  const app = createApp({ render: () => null });
  app.use(DataLoaderPlugin, { router });
  app.use(router);
  return { app, router };
}

function dataOf(
  app: App,
  loader: QueryLoader<HelloData>,
): { readonly value: HelloData | null | undefined } {
  return app.runWithContext(() => loader()).data;
}

describe('router integration — install order', () => {
  it('loads during navigation once the plugin is installed in the documented order', async () => {
    let requests = 0;
    const client = createClient({
      fetch: async () => {
        requests += 1;
        return { data: helloPayload('navigation') };
      },
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createPublicHarness([helloRoute('/hello/:id', loader)]);

    await router.push('/hello/1');

    expect(requests).toBe(1);
    expect(dataOf(app, loader).value?.message).toBe('navigation');
  });

  it('does not load a navigation that ran before the plugin was installed', async () => {
    let requests = 0;
    const client = createClient({
      fetch: async () => {
        requests += 1;
        return { data: helloPayload('navigation') };
      },
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [helloRoute('/hello/:id', loader)],
    });
    const app = createApp({ render: () => null });
    app.use(router);

    await router.push('/hello/1');
    expect(requests).toBe(0);

    app.use(DataLoaderPlugin, { router });
    await router.push('/hello/2');
    expect(requests).toBe(1);
  });
});

describe('router integration — account switch', () => {
  it('reloads the read of the page on screen after clearData(), for the next user', async () => {
    let requests = 0;
    const client = createClient({
      fetch: async () => {
        requests += 1;
        return { data: helloPayload(`user-${requests}`) };
      },
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createPublicHarness([helloRoute('/hello/:id', loader)]);
    await router.push('/hello/1');
    expect(dataOf(app, loader).value?.message).toBe('user-1');

    client.cache.clearData();
    await waitFor(() => dataOf(app, loader).value?.message === 'user-2');

    expect(requests).toBe(2);
  });
});

describe('router integration — navigation abort', () => {
  it('aborts the in-flight client request when the navigation is cancelled', async () => {
    const slowSignals: AbortSignal[] = [];
    const client = createClient({
      fetch: (request, signal) => {
        if (request.operationName === 'Fast') {
          return Promise.resolve({ data: helloPayload('fast') });
        }
        slowSignals.push(signal);
        return new Promise((_resolve, reject) => {
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
    });
    const slow = queryLoader({
      client,
      artifact: helloArtifact('Slow', 'slow-hash'),
      variables: VARIABLES,
    });
    const fast = queryLoader({
      client,
      artifact: helloArtifact('Fast', 'fast-hash'),
      variables: VARIABLES,
    });
    const { app, router } = createPublicHarness([
      helloRoute('/slow', slow),
      helloRoute('/fast', fast),
    ]);

    const first = router.push('/slow').catch(() => undefined);
    await waitFor(() => slowSignals.length === 1);
    expect(slowSignals[0]?.aborted).toBe(false);

    await router.push('/fast');
    await first;

    expect(slowSignals[0]?.aborted).toBe(true);
    expect(dataOf(app, fast).value?.message).toBe('fast');
  });
});

describe('router integration — the cache is the source of truth', () => {
  it('reflects a cache write in the same reactive object without a new request', async () => {
    let requests = 0;
    const client = createClient({
      fetch: async () => {
        requests += 1;
        return { data: helloPayload('loaded') };
      },
    });
    const loader = queryLoader({ client, artifact: helloArtifact(), variables: VARIABLES });
    const { app, router } = createPublicHarness([helloRoute('/hello/:id', loader)]);
    await router.push('/hello/1');

    const data = dataOf(app, loader);
    const first = data.value;
    expect(first?.message).toBe('loaded');
    const seen: string[] = [];
    const stop = effect(() => {
      seen.push(data.value?.message ?? 'none');
    });

    client.cache.write({
      selection: helloSelection,
      parent: ROOT,
      data: helloPayload('mutated'),
      variables: VARIABLES,
    });
    client.flushNow();
    await nextTick();

    expect(data.value).toBe(first);
    expect(data.value?.message).toBe('mutated');
    expect(seen.at(-1)).toBe('mutated');
    expect(requests).toBe(1);
    stop();
  });

  it('lets a prefetch and a component read share the client in-flight table', async () => {
    let requests = 0;
    let release: (() => void) | undefined;
    const client = createClient({
      fetch: async () => {
        requests += 1;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { data: helloPayload('shared') };
      },
    });
    const artifact = helloArtifact();

    const prefetched = prefetch(client, artifact, VARIABLES);
    await waitFor(() => requests === 1);
    const queried: Promise<QueryResult<HelloData>> = client.query<HelloData>(artifact, {
      variables: VARIABLES,
    });
    await Promise.resolve();
    expect(requests).toBe(1);

    release?.();
    const [a, b] = await Promise.all([prefetched, queried]);
    expect(a.data?.message).toBe('shared');
    expect(b.data?.message).toBe('shared');
  });
});
