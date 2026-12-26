/**
 * The fixture, built (`nuxi build`) and served (`.output/server/index.mjs`), read the way a browser
 * reads it.
 *
 * The claims, against the real server render:
 *
 * 1. a Flamme page loader's data is in the HTML, and the layout's component-owned query too;
 * 2. the cache those loaders filled is in Nuxt's payload (`__NUXT_DATA__`, devalue);
 * 3. a client hydrated from that payload answers the same page loader with **0 requests**: the
 *    generated page module, the app's `DataLoaderPlugin` and a router navigating to the same URL;
 * 4. a page that exports a Flamme loader and a `defineBasicLoader` loader renders both;
 * 5. a parent page and its child render from one navigation, and a client navigation to another
 *    child sends **one** composed request to the real endpoint.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { DataLoaderPlugin, QueryLoaderError } from '@flamme-graphql/router';
import { attachDeferredStream } from '@flamme-graphql/vue/ssr';
import type {
  SerializedCache,
  SerializedDeferredOccurrence,
  TransportFn,
} from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';
import { parse } from 'devalue';
import { createApp, defineComponent, h, type Component } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import DocStreamedCategoryPage from '../.flamme/artifacts/StreamedCategoryPage';
import { cacheKeys, defaultKeys, schemaHash } from '../.flamme/index';
import * as categoryChildPage from '../.flamme/pages/category__category_';
import * as categoryPage from '../.flamme/pages/category';
import * as productPage from '../.flamme/pages/product__id_';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSerializedCache(value: unknown): value is SerializedCache {
  return (
    isRecord(value) &&
    typeof value['v'] === 'number' &&
    isRecord(value['records']) &&
    isRecord(value['links'])
  );
}

function isPendingDeferredList(value: unknown): value is readonly SerializedDeferredOccurrence[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry['recordId'] === 'string' &&
        typeof entry['label'] === 'string' &&
        Array.isArray(entry['path']),
    )
  );
}

/** A free port for the server this suite starts. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const address = probe.address();
      probe.close(() => {
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });
}

let server: ChildProcess | undefined;
let origin = '';

beforeAll(async () => {
  const port = await freePort();
  origin = `http://127.0.0.1:${String(port)}`;
  server = spawn(process.execPath, [join(APP_DIR, '.output/server/index.mjs')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' },
    stdio: 'ignore',
  });
  await waitUntilServing(Date.now() + 30_000);
});

/** Polls the server until it answers, or fails the suite at the deadline. */
async function waitUntilServing(deadline: number): Promise<void> {
  const ready = await fetch(`${origin}/api/stock/1`).then(
    (response) => response.ok,
    () => false,
  );
  if (ready) {
    return;
  }
  if (Date.now() > deadline) {
    throw new Error('the built fixture server did not start');
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  await waitUntilServing(deadline);
}

afterAll(() => {
  server?.kill();
});

/** The served HTML of one path. */
async function html(path: string): Promise<string> {
  const response = await fetch(`${origin}${path}`);
  expect(response.status).toBe(200);
  return response.text();
}

/** The text of the element carrying `data-test="<name>"`, or `undefined`. */
function textOf(document: string, name: string): string | undefined {
  const match = new RegExp(`data-test="${name}"[^>]*>([^<]*)<`, 'u').exec(document);
  return match?.[1]?.replaceAll(/\s+/gu, ' ').trim();
}

/** The reducers Nuxt's payload serializer writes, revived as plain values. */
const REVIVERS: Record<string, (value: unknown) => unknown> = {
  ShallowReactive: (value) => value,
  Reactive: (value) => value,
  ShallowRef: (value) => value,
  Ref: (value) => value,
  EmptyRef: () => undefined,
  EmptyShallowRef: () => undefined,
  NuxtError: (value) => value,
};

/** The Flamme snapshot in a page's Nuxt payload. */
function snapshotOf(document: string): SerializedCache {
  const match =
    /<script type="application\/json"[^>]*id="__NUXT_DATA__">([\s\S]*?)<\/script>/u.exec(document);
  expect(match).not.toBeNull();
  const payload: unknown = parse(match?.[1] ?? '', REVIVERS);
  const flamme: unknown =
    typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'flamme') : undefined;
  const snapshot: unknown =
    typeof flamme === 'object' && flamme !== null ? Reflect.get(flamme, '') : undefined;
  expect(snapshot).toMatchObject({ v: 2 });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote it with `client.serialize()`, and `hydrate` validates it before it writes anything
  return snapshot as SerializedCache;
}

/** One recorded wire request. */
interface WireCall {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** The fixture's real endpoint, counted: every request goes to the built server. */
function countingTransport(): { readonly fetch: TransportFn; readonly calls: WireCall[] } {
  const calls: WireCall[] = [];
  const transport: TransportFn = async (request, signal) => {
    calls.push({ operationName: request.operationName, variables: request.variables });
    const response = await fetch(`${origin}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: request.query,
        variables: request.variables,
        operationName: request.operationName,
      }),
      signal,
    });
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null ? body : {};
  };
  return { fetch: transport, calls };
}

/** A page component that reads its own query, and the handles it received. */
function page(
  name: string,
  readPage: () => { readonly data: unknown },
  reads: Map<string, unknown>,
): Component {
  return defineComponent({
    name,
    setup() {
      const { data } = readPage();
      reads.set(name, data);
      return () => h(RouterView);
    },
  });
}

/** What a hydrated browser-side app exposes. */
interface Browser {
  readonly router: Router;
  readonly flamme: FlammeApp;
  readonly reads: Map<string, unknown>;
  readonly calls: WireCall[];
  dispose(): void;
}

/**
 * The browser half, set up as the fixture's own plugins set it up: the client hydrated from the
 * payload, the router installed, then the app's `DataLoaderPlugin`. The page modules are the
 * generated ones the built app's page components export.
 */
async function hydrate(snapshot: SerializedCache, path: string): Promise<Browser> {
  const transport = countingTransport();
  const flamme = createFlamme({
    fetch: transport.fetch,
    keys: cacheKeys,
    defaultKeys,
    schemaHash,
    hydrate: snapshot,
  });
  const reads = new Map<string, unknown>();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/product/:id',
        component: async () => ({
          default: page('product', productPage.usePageQuery, reads),
          useFlammePage: productPage.useFlammePage,
        }),
      },
      {
        path: '/category',
        component: async () => ({
          default: page('category', categoryPage.usePageQuery, reads),
          useFlammePage: categoryPage.useFlammePage,
        }),
        children: [
          {
            path: ':category',
            component: async () => ({
              default: page('category-child', categoryChildPage.usePageQuery, reads),
              useFlammePage: categoryChildPage.useFlammePage,
            }),
          },
        ],
      },
    ],
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(router);
  app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });
  await router.push(path);
  await router.isReady();
  return {
    router,
    flamme,
    reads,
    calls: transport.calls,
    dispose: () => {
      flamme.dispose();
    },
  };
}

describe('the built Nuxt fixture', () => {
  it('server-renders a Flamme page loader’s data and the layout’s own query', async () => {
    const product = await html('/product/5');
    expect(textOf(product, 'product-name')).toBe('Ruler');
    expect(textOf(product, 'catalog-size')).toBe('24 products');
    expect(textOf(product, 'description')).toBe('Ruler from the desk shelf.');
    expect(textOf(product, 'fetching')).toBe('fetching=false');
  });

  it('carries the cache in Nuxt’s payload, and a hydrated client answers the loader with 0 requests', async () => {
    const snapshot = snapshotOf(await html('/product/5'));
    expect(JSON.stringify(snapshot.records)).toContain('Ruler');

    const browser = await hydrate(snapshot, '/product/5');
    expect(browser.calls).toEqual([]);
    expect(
      browser.flamme.client.readQuery(productPage.flammePage.read!.artifact, { id: 5 }).data,
    ).toMatchObject({
      product: { name: 'Ruler' },
    });
    browser.dispose();
  });

  it('renders a page whose Flamme loader and defineBasicLoader loader run on one navigation', async () => {
    const mixed = await html('/mixed/4');
    expect(textOf(mixed, 'mixed-name')).toBe('Stapler');
    expect(textOf(mixed, 'stock-note')).toBe('Stock note for product 4.');
  });

  it('renders a parent page and its child from one composed read, and navigates to a sibling with one request', async () => {
    const category = await html('/category/1');
    expect(textOf(category, 'categories')).toBe('3 categories across 24 products');
    expect(textOf(category, 'category-count')).toBe('9 products');

    const browser = await hydrate(snapshotOf(category), '/category/1');
    expect(browser.calls).toEqual([]);

    await browser.router.push('/category/2');
    expect(browser.calls.map((call) => [call.operationName, call.variables])).toEqual([
      [expect.stringMatching(/^Routecategory__category__vue_/u), { category: 2 }],
    ]);
    browser.dispose();
  });

  it('hydrates fresher SSR payload data while restoring persisted local-first cache entries and queued offline mutations', async () => {
    const ssrSnapshot = snapshotOf(await html('/product/5'));
    const storage = new Map<string, string>();
    const adapter = {
      get: async (key: string) => storage.get(key) ?? null,
      set: async (key: string, value: string) => {
        storage.set(key, value);
      },
      remove: async (key: string) => {
        storage.delete(key);
      },
    };
    const online = false;
    const onlineSource = (): boolean => online;

    const seed = createFlamme({
      fetch: async (request) => {
        const id = typeof request.variables['id'] === 'number' ? request.variables['id'] : 5;
        return {
          data: {
            product: {
              __typename: 'Product',
              id,
              name: id === 5 ? 'Stale Local Ruler' : 'Cached Local Lamp',
              sku: `SKU-${String(id)}`,
              description: id === 5 ? 'Stale local description.' : 'Cached local description.',
            },
          },
        };
      },
      keys: cacheKeys,
      defaultKeys,
      schemaHash,
      local: { adapter, online: onlineSource, events: null, locks: null, channel: null },
    });
    await seed.ready;
    await seed.client.query(productPage.flammePage.read!.artifact, { variables: { id: 5 } });
    await seed.client.query(productPage.flammePage.read!.artifact, { variables: { id: 1 } });
    const offlineNoteMutation = {
      name: 'SaveProductNote',
      kind: 'mutation' as const,
      hash: 'save-product-note',
      raw: 'mutation SaveProductNote($id: Int!) { saveProductNote(id: $id) { id name } }',
      rootType: 'Mutation',
      selection: {
        fields: {
          saveProductNote: {
            type: 'Product',
            modifiers: 'Product',
            keyRaw: 'saveProductNote(id: $id)',
            visible: true,
            selection: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    const queued = await seed.local!.mutate(offlineNoteMutation, {
      variables: { id: 1 },
      optimistic: { saveProductNote: { __typename: 'Product', id: 1, name: 'Queued Lamp Edit' } },
    });
    expect(queued.status).toBe('queued');
    await seed.local!.persist();
    seed.dispose();

    const transport = countingTransport();
    const browser = createFlamme({
      fetch: transport.fetch,
      keys: cacheKeys,
      defaultKeys,
      schemaHash,
      hydrate: ssrSnapshot,
      local: { adapter, online: onlineSource, events: null, locks: null, channel: null },
    });
    await browser.ready;

    const reads = new Map<string, unknown>();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/product/:id',
          component: async () => ({
            default: page('product', productPage.usePageQuery, reads),
            useFlammePage: productPage.useFlammePage,
          }),
        },
      ],
    });
    const app = createApp({ render: () => h(RouterView) });
    app.use(browser.plugin);
    app.use(router);
    app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] });

    await router.push('/product/5');
    await router.isReady();
    expect(transport.calls).toEqual([]);
    expect(
      browser.client.readQuery(productPage.flammePage.read!.artifact, { id: 5 }).data,
    ).toMatchObject({
      product: { name: 'Ruler', description: 'Ruler from the desk shelf.' },
    });

    await router.push('/product/1');
    expect(transport.calls).toEqual([]);
    expect(
      browser.client.readQuery(productPage.flammePage.read!.artifact, { id: 1 }).data,
    ).toMatchObject({
      product: { name: 'Queued Lamp Edit' },
    });
    expect(browser.local?.status.pending).toBe(1);
    browser.dispose();
  });
});

/** The status and the body of one request, without following a redirect. */
async function respond(
  path: string,
  init: RequestInit = {},
): Promise<{ readonly status: number; readonly body: string; readonly location: string | null }> {
  const response = await fetch(`${origin}${path}`, { redirect: 'manual', ...init });
  return {
    status: response.status,
    body: await response.text(),
    location: response.headers.get('location'),
  };
}

/** The server's client ledger: how many clients it created, and how many are still alive. */
async function clients(): Promise<{ readonly created: number; readonly live: number }> {
  const response = await fetch(`${origin}/api/clients`);
  const body: unknown = await response.json();
  const field = (name: string): number => {
    const value: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, name) : 0;
    return typeof value === 'number' ? value : Number.NaN;
  };
  return { created: field('created'), live: field('live') };
}

/** Waits until the server reports no live client, or returns the last count. */
async function settledClients(deadline = Date.now() + 5000): Promise<number> {
  const { live } = await clients();
  if (live === 0 || Date.now() > deadline) {
    return live;
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  return settledClients(deadline);
}

describe('how a server request ends', () => {
  it('keeps the status a plugin’s createError sets, rendered and streamed', async () => {
    const plain = await respond('/product/5?status=401');
    expect(plain.status).toBe(401);
    expect(plain.body).not.toContain('FLM4006');
    const streamed = await respond('/category/1?status=401');
    expect(streamed.status).toBe(401);
    expect(streamed.body).not.toContain('FLM4006');
  });

  it('answers a page whose read failed with the status the page sets', async () => {
    const missing = await respond('/product/abc');
    expect(missing.status).toBe(404);
    expect(textOf(missing.body, 'product-error')).toContain('$id');
  });

  it('disposes every request’s client: rendered, redirected, failed, streamed and abandoned', async () => {
    const before = await clients();
    const answers = [
      await respond('/product/5'),
      await respond('/product/5?redirect'),
      await respond('/product/5?status=401'),
      await respond('/category/1'),
      await respond('/category/1?redirect'),
      await respond('/category/1?status=401'),
    ];
    expect(answers[1]?.location).toBe('/product/4');
    expect(answers[4]?.location).toBe('/product/4');

    const abandoned = new AbortController();
    const stream = await fetch(`${origin}/category/3`, { signal: abandoned.signal });
    abandoned.abort();
    await stream.body?.cancel().catch(() => undefined);

    const after = await clients();
    expect(after.created - before.created).toBeGreaterThanOrEqual(answers.length);
    expect(await settledClients()).toBe(0);
  });
});

/** Controls the fixture's `@defer` gate (`hold` or `release`). */
async function setDeferGate(mode: 'hold' | 'release'): Promise<void> {
  const response = await fetch(`${origin}/api/defer-gate?mode=${mode}`, { method: 'POST' });
  expect(response.status).toBe(200);
}

/** Reads chunks from `reader` until `predicate(accumulated)` holds or the stream closes. */
async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  predicate: (text: string) => boolean,
): Promise<{ readonly text: string; readonly done: boolean }> {
  let text = '';
  while (true) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential stream chunks
    const next = await reader.read();
    if (next.done) {
      text += decoder.decode();
      return { text, done: true };
    }
    text += decoder.decode(next.value, { stream: true });
    if (predicate(text)) {
      return { text, done: false };
    }
  }
}

describe('streaming SSR @defer through the built Nuxt 5 server', () => {
  it('flushes the initial HTML shell before @defer resolves and streams patch chunks before </body> (buffered SSR)', async () => {
    await setDeferGate('hold');
    try {
      const response = await fetch(`${origin}/deferred/5`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBeNull();
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      if (reader === undefined) {
        return;
      }
      const decoder = new TextDecoder();

      const shell = await readUntil(reader, decoder, (chunk) => chunk.includes('__NUXT_DATA__'));
      expect(shell.done).toBe(false);
      expect(textOf(shell.text, 'product-name')).toBe('Ruler');
      expect(textOf(shell.text, 'defer-fallback')).toBe('Loading description...');
      expect(shell.text).not.toContain('Ruler from the desk shelf.');
      expect(shell.text).not.toContain('</body>');
      expect(shell.text).toContain('flamme:deferred');

      await setDeferGate('release');
      const rest = await readUntil(reader, decoder, () => false);
      expect(rest.done).toBe(true);
      const patchIdx = rest.text.indexOf('__FLAMME_STREAM__');
      const bodyCloseIdx = rest.text.lastIndexOf('</body>');
      expect(patchIdx).toBeGreaterThanOrEqual(0);
      expect(bodyCloseIdx).toBeGreaterThan(patchIdx);
      expect(rest.text).toContain('Ruler from the desk shelf.');
      expect(await settledClients()).toBe(0);
    } finally {
      await setDeferGate('release');
    }
  });

  it('streams @defer patch chunks on experimental.ssrStreaming routes before </body>', async () => {
    await setDeferGate('hold');
    try {
      const response = await fetch(`${origin}/deferred/1`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBeNull();
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      if (reader === undefined) {
        return;
      }
      const decoder = new TextDecoder();

      const shell = await readUntil(reader, decoder, (chunk) => chunk.includes('__NUXT_DATA__'));
      expect(shell.done).toBe(false);
      expect(textOf(shell.text, 'product-name')).toBe('Lamp');
      expect(textOf(shell.text, 'defer-fallback')).toBe('Loading description...');
      expect(shell.text).not.toContain('Lamp from the desk shelf.');

      await setDeferGate('release');
      const rest = await readUntil(reader, decoder, () => false);
      expect(rest.done).toBe(true);
      const patchIdx = rest.text.indexOf('__FLAMME_STREAM__');
      const bodyCloseIdx = rest.text.lastIndexOf('</body>');
      expect(patchIdx).toBeGreaterThanOrEqual(0);
      expect(bodyCloseIdx).toBeGreaterThan(patchIdx);
      expect(rest.text).toContain('Lamp from the desk shelf.');
      expect(await settledClients()).toBe(0);
    } finally {
      await setDeferGate('release');
    }
  });

  it('disposes the per-request client when the browser disconnects mid-@defer stream', async () => {
    await setDeferGate('hold');
    try {
      const abort = new AbortController();
      const response = await fetch(`${origin}/deferred/5`, { signal: abort.signal });
      expect(response.status).toBe(200);
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      if (reader === undefined) {
        return;
      }
      const decoder = new TextDecoder();
      const shell = await readUntil(reader, decoder, (chunk) => chunk.includes('Ruler'));
      expect(shell.done).toBe(false);

      abort.abort();
      await reader.cancel().catch(() => undefined);
      expect(await settledClients()).toBe(0);
    } finally {
      await setDeferGate('release');
    }
  });

  it('flushes initialCount @stream items before remaining chunks settle and hydrates remaining items without refetching', async () => {
    await setDeferGate('hold');
    try {
      const response = await fetch(`${origin}/streamed/1`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-length')).toBeNull();
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      if (reader === undefined) {
        return;
      }
      const decoder = new TextDecoder();

      const shell = await readUntil(reader, decoder, (chunk) => chunk.includes('__NUXT_DATA__'));
      expect(shell.done).toBe(false);
      expect(textOf(shell.text, 'stream-item-1')).toBe('Lamp');
      expect(textOf(shell.text, 'stream-pending')).toBe('Loading more items...');
      expect(textOf(shell.text, 'stream-item-5')).toBeUndefined();
      expect(shell.text).not.toContain('</body>');
      expect(shell.text).toContain('flamme:deferred');

      await setDeferGate('release');
      const rest = await readUntil(reader, decoder, () => false);
      expect(rest.done).toBe(true);
      const patchIdx = rest.text.indexOf('__FLAMME_STREAM__');
      const bodyCloseIdx = rest.text.lastIndexOf('</body>');
      expect(patchIdx).toBeGreaterThanOrEqual(0);
      expect(bodyCloseIdx).toBeGreaterThan(patchIdx);
      expect(rest.text).toContain('Ruler');
      expect(await settledClients()).toBe(0);

      const fullHtml = shell.text + rest.text;
      const nuxtDataMatch =
        /<script type="application\/json"[^>]*id="__NUXT_DATA__">([\s\S]*?)<\/script>/u.exec(
          fullHtml,
        );
      expect(nuxtDataMatch).not.toBeNull();
      const payload: unknown = parse(nuxtDataMatch?.[1] ?? '', REVIVERS);
      const flammeMap: unknown =
        typeof payload === 'object' && payload !== null
          ? Reflect.get(payload, 'flamme')
          : undefined;
      const deferredMap: unknown =
        typeof payload === 'object' && payload !== null
          ? Reflect.get(payload, 'flamme:deferred')
          : undefined;
      const rawSnapshot: unknown = isRecord(flammeMap) ? Reflect.get(flammeMap, '') : undefined;
      const rawPending: unknown = isRecord(deferredMap) ? Reflect.get(deferredMap, '') : undefined;
      const snapshot = isSerializedCache(rawSnapshot) ? rawSnapshot : undefined;
      const pendingDeferred = isPendingDeferredList(rawPending) ? rawPending : undefined;
      expect(snapshot).toBeDefined();
      expect(pendingDeferred).toBeDefined();

      const scripts = [...rest.text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gu)].map(
        (match) => match[1] ?? '',
      );
      const sandbox: Record<string, unknown> = {};
      for (const script of scripts) {
        runInNewContext(script, { window: sandbox });
      }

      const transport = countingTransport();
      const browserFlamme = createFlamme({
        fetch: transport.fetch,
        keys: cacheKeys,
        defaultKeys,
        schemaHash,
        ...(snapshot === undefined ? {} : { hydrate: snapshot }),
      });
      browserFlamme.client.hydratePendingDeferred(pendingDeferred);

      const beforeAttach = browserFlamme.client.readQuery(DocStreamedCategoryPage, {
        category: 1,
      });
      expect(beforeAttach.data?.products).toHaveLength(1);
      expect(beforeAttach.deferred).toEqual({ items: 'pending' });

      const detach = attachDeferredStream(browserFlamme.client, { target: sandbox });
      const afterAttach = browserFlamme.client.readQuery(DocStreamedCategoryPage, {
        category: 1,
      });
      expect(transport.calls).toEqual([]);
      expect((afterAttach.data?.products ?? []).length).toBeGreaterThan(1);
      expect(afterAttach.data?.products?.map((item) => item?.name)).toContain('Lamp');
      expect(afterAttach.data?.products?.map((item) => item?.name)).toContain('Ruler');
      expect(afterAttach.deferred).toEqual({ items: 'ready' });
      expect(afterAttach.hasNext).toBe(false);

      detach();
      browserFlamme.dispose();
    } finally {
      await setDeferGate('release');
    }
  });
});
