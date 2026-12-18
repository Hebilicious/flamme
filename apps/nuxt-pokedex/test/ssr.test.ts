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

import { DataLoaderPlugin, QueryLoaderError } from '@flamme-graphql/router';
import { usePageQuery } from '@flamme-graphql/router/auto';
import type { SerializedCache, TransportFn } from '@flamme-graphql/runtime';
import { createFlamme, type FlammeApp } from '@flamme-graphql/vue';
import { parse } from 'devalue';
import { createApp, defineComponent, h, type Component } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cacheKeys, defaultKeys, schemaHash } from '../.flamme/index';
import * as generationChildPage from '../.flamme/pages/generation__gen_';
import * as generationPage from '../.flamme/pages/generation';
import * as speciesPage from '../.flamme/pages/species__id_';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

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
  const ready = await fetch(`${origin}/api/trainer/1`).then(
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
function page(name: string, reads: Map<string, unknown>): Component {
  return defineComponent({
    name,
    setup() {
      const { data } = usePageQuery();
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
        path: '/species/:id',
        component: async () => ({
          default: page('species', reads),
          useFlammePage: speciesPage.useFlammePage,
        }),
      },
      {
        path: '/generation',
        component: async () => ({
          default: page('generation', reads),
          useFlammePage: generationPage.useFlammePage,
        }),
        children: [
          {
            path: ':gen',
            component: async () => ({
              default: page('generation-gen', reads),
              useFlammePage: generationChildPage.useFlammePage,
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
    const species = await html('/species/25');
    expect(textOf(species, 'species-name')).toBe('Pikachu');
    expect(textOf(species, 'dex-size')).toBe('1025 species');
    expect(textOf(species, 'flavor')).toContain('cheek sacs');
    expect(textOf(species, 'fetching')).toBe('fetching=false');
  });

  it('carries the cache in Nuxt’s payload, and a hydrated client answers the loader with 0 requests', async () => {
    const snapshot = snapshotOf(await html('/species/25'));
    expect(JSON.stringify(snapshot.records)).toContain('Pikachu');

    const browser = await hydrate(snapshot, '/species/25');
    expect(browser.calls).toEqual([]);
    expect(
      browser.flamme.client.readQuery(speciesPage.flammePage.read!.artifact, { id: 25 }).data,
    ).toMatchObject({
      species: { name: 'Pikachu' },
    });
    browser.dispose();
  });

  it('renders a page whose Flamme loader and defineBasicLoader loader run on one navigation', async () => {
    const mixed = await html('/mixed/4');
    expect(textOf(mixed, 'mixed-name')).toBe('Charmander');
    expect(textOf(mixed, 'trainer-note')).toBe('Trainer note for species 4.');
  });

  it('renders a parent page and its child from one composed read, and navigates to a sibling with one request', async () => {
    const generation = await html('/generation/1');
    expect(textOf(generation, 'types')).toBe('18 types across 1025 species');
    expect(textOf(generation, 'generation-count')).toBe('151 species');

    const browser = await hydrate(snapshotOf(generation), '/generation/1');
    expect(browser.calls).toEqual([]);

    await browser.router.push('/generation/2');
    expect(browser.calls.map((call) => [call.operationName, call.variables])).toEqual([
      [expect.stringMatching(/^Routegeneration__gen__vue_/u), { gen: 2 }],
    ]);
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
    const plain = await respond('/species/25?status=401');
    expect(plain.status).toBe(401);
    expect(plain.body).not.toContain('FLM4006');
    const streamed = await respond('/generation/1?status=401');
    expect(streamed.status).toBe(401);
    expect(streamed.body).not.toContain('FLM4006');
  });

  it('answers a page whose read failed with the status the page sets', async () => {
    const missing = await respond('/species/abc');
    expect(missing.status).toBe(404);
    expect(textOf(missing.body, 'species-error')).toContain('$id');
  });

  it('disposes every request’s client: rendered, redirected, failed, streamed and abandoned', async () => {
    const before = await clients();
    const answers = [
      await respond('/species/25'),
      await respond('/species/25?redirect'),
      await respond('/species/25?status=401'),
      await respond('/generation/1'),
      await respond('/generation/1?redirect'),
      await respond('/generation/1?status=401'),
    ];
    expect(answers[1]?.location).toBe('/species/4');
    expect(answers[4]?.location).toBe('/species/4');

    const abandoned = new AbortController();
    const stream = await fetch(`${origin}/generation/3`, { signal: abandoned.signal });
    abandoned.abort();
    await stream.body?.cancel().catch(() => undefined);

    const after = await clients();
    expect(after.created - before.created).toBeGreaterThanOrEqual(answers.length);
    expect(await settledClients()).toBe(0);
  });
});
