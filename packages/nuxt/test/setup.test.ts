/**
 * What the runtime plugin does with a Nuxt app (`src/runtime/setup.ts`): one container per app, the
 * payload written when the server render ends and hydrated in the browser, the container disposed
 * with its request, and `NuxtLink`'s prefetch answered with the target page's reads.
 */
import type { Artifact, ClientPlugin, SubscribeFn } from '@flamme-graphql/runtime';
import { EventEmitter } from 'node:events';

import { createLocalFirst } from '@flamme-graphql/local';
import { ClientDisposedError } from '@flamme-graphql/runtime';
import { DataLoaderPlugin, QueryLoaderError, queryLoader } from '@flamme-graphql/router';
import { createApp } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi } from 'vitest';

import {
  endpointsOf,
  forwardsHeadersTo,
  installFlamme,
  onResponseEnd,
  prepareFlammeClientConfigs,
  type FlammeClientConfigContext,
  type NuxtAppLike,
} from '../src/runtime/setup.js';
import type { RawFetch } from '../src/runtime/transport.js';

/** `query Site { site }`, shaped like a generated artifact. */
const SITE: Artifact<'query', { readonly site: string | null }> = {
  name: 'Site',
  kind: 'query',
  hash: 'site',
  raw: 'query Site { site }',
  rootType: 'Query',
  selection: {
    fields: {
      site: {
        type: 'String',
        modifiers: 'String',
        keyRaw: 'site',
        visible: true,
        loading: { kind: 'value' },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

/** A Nuxt app stand-in: a real Vue app, a payload and a hook table. */
interface FakeNuxtApp extends NuxtAppLike {
  readonly hooks: Map<string, ((argument: string) => unknown)[]>;
  call(name: string, argument?: string): Promise<void>;
}

function bannerErrorFetch(): ReturnType<RawFetch> {
  const response = new Response(
    JSON.stringify({
      data: { site: 'Flamme' },
      errors: [{ message: 'Optional banner failed', path: ['site'] }],
    }),
    { headers: { 'content-type': 'application/json' } },
  );
  return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
}

function nuxtApp(payload: Record<string, unknown> = {}): FakeNuxtApp {
  const hooks = new Map<string, ((argument: string) => unknown)[]>();
  return {
    vueApp: createApp({ render: () => null }),
    payload,
    hooks,
    hook(name: string, listener: (argument: string) => unknown) {
      hooks.set(name, [...(hooks.get(name) ?? []), listener]);
    },
    async call(name: string, argument = '') {
      await Promise.all((hooks.get(name) ?? []).map((listener) => listener(argument)));
    },
  };
}

/** A `$fetch.raw` stand-in answering `{ data: { site } }` and recording where it was sent. */
function rawFetch(site = 'Flamme'): {
  readonly fetch: RawFetch;
  readonly urls: string[];
  readonly headers: Record<string, string>[];
} {
  const urls: string[] = [];
  const headers: Record<string, string>[] = [];
  const fetch: RawFetch = (url, options) => {
    urls.push(url);
    headers.push({ ...options.headers });
    const response = new Response(JSON.stringify({ data: { site } }), {
      headers: { 'content-type': 'application/json' },
    });
    const raw = { status: 200, headers: response.headers, _data: response.body };
    return Promise.resolve(raw);
  };
  return { fetch, urls, headers };
}

/** One entry of the payload the server wrote, as a plain record. */
function payloadEntry(app: NuxtAppLike, name: string): unknown {
  const snapshots: unknown = app.payload['flamme'];
  return typeof snapshots === 'object' && snapshots !== null
    ? Reflect.get(snapshots, name)
    : undefined;
}

/** Extracts numeric `variables.id` from a JSON GraphQL request body, defaulting to `1`. */
function idFromBody(body: string | FormData): number {
  if (typeof body !== 'string') {
    return 1;
  }
  const parsed: unknown = JSON.parse(body);
  const vars: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'variables') : undefined;
  const raw: unknown =
    typeof vars === 'object' && vars !== null ? Reflect.get(vars, 'id') : undefined;
  return typeof raw === 'number' ? raw : 1;
}

const mediaFetch: RawFetch = (_url, options) => {
  const body = typeof options.body === 'string' ? options.body : '';
  const data = body.includes('MediaA')
    ? { media: { __typename: 'SpeciesMedia', thumb: 't.png' } }
    : { media: { __typename: 'SpeciesMedia', full: 'f.png' } };
  const response = new Response(JSON.stringify({ data }), {
    headers: { 'content-type': 'application/json' },
  });
  return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
};

const SINGLE = [{ name: undefined, keys: {}, defaultKeys: ['id'] }] as const;

describe('installing Flamme into a Nuxt app', () => {
  it('serializes the cache into the payload when a server render ends, then disposes the client', async () => {
    const app = nuxtApp();
    const { fetch, headers } = rawFetch();
    const flamme = installFlamme(app, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: { cookie: 'session=1', authorization: undefined },
      fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    await flamme.client.query(SITE, {});
    expect(headers[0]?.['cookie']).toBe('session=1');
    expect(Object.keys(headers[0] ?? {})).not.toContain('authorization');

    await app.call('app:rendered');
    expect(payloadEntry(app, '')).toMatchObject({ records: { _ROOT_: { site: 'Flamme' } } });
    expect(() => flamme.client.readQuery(SITE, {})).toThrow(ClientDisposedError);
  });

  it('keeps the client alive through an error, so the error page renders and serializes with it', async () => {
    const app = nuxtApp();
    const ends: (() => void)[] = [];
    const flamme = installFlamme(app, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: undefined,
      headers: {},
      fetch: rawFetch().fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
      onRequestEnd: (end) => {
        ends.push(end);
      },
    });
    await app.call('app:error');
    await flamme.client.query(SITE, {});
    await app.call('app:rendered');
    expect(payloadEntry(app, '')).toMatchObject({ records: { _ROOT_: { site: 'Flamme' } } });
    expect(() => flamme.client.readQuery(SITE, {})).toThrow(ClientDisposedError);
    for (const end of ends) {
      end();
    }
  });

  it('disposes the client at the end of a request that rendered nothing, once', async () => {
    const app = nuxtApp();
    const ends: (() => void)[] = [];
    const flamme = installFlamme(app, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: undefined,
      headers: {},
      fetch: rawFetch().fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
      onRequestEnd: (end) => {
        ends.push(end);
      },
    });
    expect(ends).toHaveLength(1);
    ends[0]?.();
    ends[0]?.();
    expect(() => flamme.client.readQuery(SITE, {})).toThrow(ClientDisposedError);
    await app.call('app:rendered');
    expect(app.payload['flamme']).toBeUndefined();
  });

  it('forwards the request’s headers only to the app’s own origin and the origins it names', async () => {
    const sent = async (endpoint: string, trusted: readonly string[] = []) => {
      const { fetch, headers } = rawFetch();
      const flamme = installFlamme(nuxtApp(), {
        server: true,
        clients: SINGLE,
        payloadKey: 'flamme',
        config: { endpoint },
        headers: { cookie: 'session=1' },
        requestOrigin: 'https://app.example',
        forwardHeadersTo: trusted,
        fetch,
        router: createRouter({ history: createMemoryHistory(), routes: [] }),
      });
      await flamme.client.query(SITE, {});
      return headers[0]?.['cookie'];
    };
    await expect(sent('/graphql')).resolves.toBe('session=1');
    await expect(sent('https://app.example/graphql')).resolves.toBe('session=1');
    await expect(sent('https://api.other.example/graphql')).resolves.toBeUndefined();
    await expect(sent('//api.other.example/graphql')).resolves.toBeUndefined();
    await expect(
      sent('https://api.other.example/graphql', ['https://api.other.example']),
    ).resolves.toBe('session=1');
  });

  it('hydrates the payload in the browser before anything reads, so the first read sends nothing', async () => {
    const server = nuxtApp();
    const serverFlamme = installFlamme(server, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: {},
      headers: {},
      fetch: rawFetch('From the server').fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    await serverFlamme.client.query(SITE, {});
    await server.call('app:rendered');

    const browser = nuxtApp({ flamme: server.payload['flamme'] });
    const transport = rawFetch('From the browser');
    const flamme = installFlamme(browser, {
      server: false,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: {},
      headers: { cookie: 'ignored' },
      fetch: transport.fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    expect(flamme.client.readQuery(SITE, {}).data).toEqual({ site: 'From the server' });
    await expect(flamme.client.query(SITE, {})).resolves.toMatchObject({
      data: { site: 'From the server' },
    });
    expect(transport.urls).toEqual([]);
    expect(browser.hooks.has('app:rendered')).toBe(false);
  });

  it('gives each client of a multi-client app its own endpoint and its own payload entry', async () => {
    const app = nuxtApp({ flamme: { cms: 'not a snapshot' } });
    const { fetch, urls } = rawFetch();
    const flamme = installFlamme(app, {
      server: false,
      clients: [
        { name: 'shop', keys: {}, defaultKeys: ['id'] },
        { name: 'cms', keys: {}, defaultKeys: ['id'] },
      ],
      payloadKey: 'flamme',
      config: { endpoint: '/graphql', endpoints: { shop: '/graphql/shop', cms: 1 } },
      headers: {},
      fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    await flamme.resolver('shop').query(SITE, {});
    await flamme.resolver('cms').query(SITE, {});
    expect(urls).toEqual(['/graphql/shop', '/graphql']);
  });

  it('serializes every client of a multi-client app on the server', async () => {
    const app = nuxtApp();
    const flamme = installFlamme(app, {
      server: true,
      clients: [
        { name: 'shop', keys: {}, defaultKeys: ['id'] },
        { name: 'cms', keys: {}, defaultKeys: ['id'] },
      ],
      payloadKey: 'flamme',
      config: {},
      headers: {},
      fetch: rawFetch().fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    await flamme.resolver('cms').query(SITE, {});
    await app.call('app:rendered');
    expect(Object.keys(Object(app.payload['flamme']))).toEqual(['shop', 'cms']);
  });

  it('answers NuxtLink’s prefetch with the target page’s reads, unless the app turned it off', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:any(.*)*', component: {} }],
    });
    const app = nuxtApp();
    installFlamme(app, {
      server: false,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: {},
      headers: {},
      fetch: rawFetch().fetch,
      router,
    });
    expect(app.hooks.get('link:prefetch')).toHaveLength(1);
    await app.call('link:prefetch', '/anywhere');

    const quiet = nuxtApp();
    installFlamme(quiet, {
      server: false,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: {},
      headers: {},
      fetch: rawFetch().fetch,
      router,
      prefetchLinks: false,
    });
    expect(quiet.hooks.has('link:prefetch')).toBe(false);
  });
});

describe('the end of a server request', () => {
  it('fires once the Node response finishes or closes, and never without one', () => {
    const response = new EventEmitter();
    let ended = 0;
    onResponseEnd({ node: { res: response } }, () => {
      ended += 1;
    });
    response.emit('close');
    expect(ended).toBe(1);
    onResponseEnd(undefined, () => {
      ended += 1;
    });
    onResponseEnd({ node: {} }, () => {
      ended += 1;
    });
    expect(ended).toBe(1);
  });

  it('resolves every endpoint before comparing, so a path that leaves the origin is foreign', () => {
    const own = 'https://app.example';
    for (const endpoint of ['/graphql', '/api/graphql?x=1', 'graphql', './graphql', '/']) {
      expect([endpoint, forwardsHeadersTo(endpoint, own)]).toEqual([endpoint, true]);
    }
    expect(forwardsHeadersTo('/graphql', undefined)).toBe(true);
    for (const endpoint of ['/\\evil.com', '/\t/evil.com', '\\\\evil.com', '//evil.com/graphql']) {
      expect([endpoint, forwardsHeadersTo(endpoint, own)]).toEqual([endpoint, false]);
    }
    expect(forwardsHeadersTo('/%5Cevil.com', own)).toBe(true);
    expect(new URL('/%5Cevil.com', own).origin).toBe(own);
  });

  it('treats an unparsable endpoint or trusted origin as foreign', () => {
    expect(forwardsHeadersTo('http://[bad', 'https://app.example')).toBe(false);
    expect(forwardsHeadersTo('https://api.example/graphql', undefined, ['not a url'])).toBe(false);
  });
});

describe('the runtime config the module wrote', () => {
  it('defaults the endpoint and keeps only string endpoints', () => {
    expect(endpointsOf(undefined)).toEqual({ endpoint: '/graphql', endpoints: {} });
    expect(endpointsOf({ endpoint: '/api', endpoints: { shop: '/shop', bad: 2 } })).toEqual({
      endpoint: '/api',
      endpoints: { shop: '/shop' },
    });
  });

  it('never registers Vue DevTools on SSR and respects the devtools option on the client', () => {
    const events: string[] = [];
    const carrier = globalThis as Record<string, unknown>;
    const previousHook = carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'];
    const previousWindow = carrier['window'];
    carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = {
      emit(event: string) {
        events.push(event);
      },
    };
    carrier['window'] = {};
    try {
      const serverApp = nuxtApp();
      const serverRouter = createRouter({ history: createMemoryHistory(), routes: [] });
      const serverFlamme = installFlamme(serverApp, {
        server: true,
        clients: [{ name: undefined, keys: {}, defaultKeys: ['id'] }],
        payloadKey: 'flamme',
        config: { endpoint: '/graphql' },
        headers: {},
        fetch: rawFetch().fetch,
        router: serverRouter,
        devtools: true,
      });
      expect(events).toEqual([]);
      serverFlamme.dispose();

      const disabledApp = nuxtApp();
      const disabledRouter = createRouter({ history: createMemoryHistory(), routes: [] });
      const disabledFlamme = installFlamme(disabledApp, {
        server: false,
        clients: [{ name: undefined, keys: {}, defaultKeys: ['id'] }],
        payloadKey: 'flamme',
        config: { endpoint: '/graphql' },
        headers: {},
        fetch: rawFetch().fetch,
        router: disabledRouter,
        devtools: false,
      });
      expect(events).toEqual([]);
      disabledFlamme.dispose();

      const clientApp = nuxtApp();
      const clientRouter = createRouter({ history: createMemoryHistory(), routes: [] });
      const clientFlamme = installFlamme(clientApp, {
        server: false,
        clients: [{ name: undefined, keys: {}, defaultKeys: ['id'] }],
        payloadKey: 'flamme',
        config: { endpoint: '/graphql' },
        headers: {},
        fetch: rawFetch().fetch,
        router: clientRouter,
        devtools: true,
      });
      expect(events).toEqual(['devtools-plugin:setup']);
      clientFlamme.dispose();
    } finally {
      if (previousHook === undefined) {
        delete carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'];
      } else {
        carrier['__VUE_DEVTOOLS_GLOBAL_HOOK__'] = previousHook;
      }
      if (previousWindow === undefined) {
        delete carrier['window'];
      } else {
        carrier['window'] = previousWindow;
      }
    }
  });

  it('serializes and hydrates nonfatal route errors alongside the cache snapshot', async () => {
    const serverApp = nuxtApp();
    const serverRouter = createRouter({ history: createMemoryHistory(), routes: [] });
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      fetch: bannerErrorFetch,
      router: serverRouter,
    });
    const serverLoader = queryLoader({ client: serverFlamme.client, artifact: SITE });
    serverRouter.addRoute({
      path: '/site',
      component: { render: () => null },
      meta: { loaders: [serverLoader] },
    });
    serverApp.vueApp.use(DataLoaderPlugin, { router: serverRouter, errors: [QueryLoaderError] });
    serverApp.vueApp.use(serverRouter);
    await serverRouter.push('/site');
    await serverRouter.isReady();
    await serverApp.call('app:rendered');

    expect(serverApp.payload['flamme:errors']).toBeDefined();

    const browserApp = nuxtApp(serverApp.payload);
    const browserRouter = createRouter({ history: createMemoryHistory(), routes: [] });
    const browserFlamme = installFlamme(browserApp, {
      server: false,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      fetch: () => Promise.reject(new Error('browser should hydrate without network')),
      router: browserRouter,
    });
    const browserLoader = queryLoader({ client: browserFlamme.client, artifact: SITE });
    browserRouter.addRoute({
      path: '/site',
      component: { render: () => null },
      meta: { loaders: [browserLoader] },
    });
    browserApp.vueApp.use(DataLoaderPlugin, { router: browserRouter, errors: [QueryLoaderError] });
    browserApp.vueApp.use(browserRouter);
    await browserRouter.push('/site');
    await browserRouter.isReady();

    expect(browserFlamme.client.readQuery(SITE, {}).data).toEqual({ site: 'Flamme' });
    browserFlamme.dispose();
  });

  it('forwards local only in the browser and preserves fresher SSR payload data while restoring cached queries and queued offline mutations', async () => {
    const ITEM: Artifact<
      'query',
      { readonly item: { readonly id: number; readonly name: string } | null }
    > = {
      name: 'Item',
      kind: 'query',
      hash: 'item',
      raw: 'query Item($id: Int!) { item(id: $id) { id name } }',
      rootType: 'Query',
      selection: {
        fields: {
          item: {
            type: 'Item',
            modifiers: 'Item',
            keyRaw: 'item(id: $id)',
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
    const RENAME_ITEM: Artifact<
      'mutation',
      { readonly renameItem: { readonly id: number; readonly name: string } | null }
    > = {
      name: 'RenameItem',
      kind: 'mutation',
      hash: 'rename-item',
      raw: 'mutation RenameItem($id: Int!, $name: String!) { renameItem(id: $id, name: $name) { id name } }',
      rootType: 'Mutation',
      selection: {
        fields: {
          renameItem: {
            type: 'Item',
            modifiers: 'Item',
            keyRaw: 'renameItem(id: $id, name: $name)',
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

    const storage = new Map<string, string>();
    let adapterTouches = 0;
    const adapter = {
      get: async (key: string) => {
        adapterTouches += 1;
        return storage.get(key) ?? null;
      },
      set: async (key: string, value: string) => {
        adapterTouches += 1;
        storage.set(key, value);
      },
      remove: async (key: string) => {
        adapterTouches += 1;
        storage.delete(key);
      },
    };
    const CLIENTS = [{ name: undefined, keys: { Item: ['id'] }, defaultKeys: ['id'] }] as const;

    const ssrApp = nuxtApp();
    const ssrFlamme = installFlamme(ssrApp, {
      server: true,
      clients: CLIENTS,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      local: () => createLocalFirst({ adapter, events: null, locks: null, channel: null }),
      fetch: (_url, options) => {
        const id = idFromBody(options.body);
        const response = new Response(
          JSON.stringify({
            data: { item: { __typename: 'Item', id, name: 'Fresh SSR Item 1' } },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    expect(ssrFlamme.local).toBeNull();
    await ssrFlamme.client.query(ITEM, { variables: { id: 1 } });
    await ssrApp.call('app:rendered');
    expect(adapterTouches).toBe(0);

    let online = false;
    const onlineSource = (): boolean => online;
    const firstBrowser = installFlamme(nuxtApp(), {
      server: false,
      clients: CLIENTS,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      local: () =>
        createLocalFirst({
          adapter,
          online: onlineSource,
          events: null,
          locks: null,
          channel: null,
        }),
      fetch: (_url, options) => {
        const id = idFromBody(options.body);
        const name = id === 1 ? 'Stale Local Item 1' : 'Cached Local Item 2';
        const response = new Response(
          JSON.stringify({ data: { item: { __typename: 'Item', id, name } } }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    expect(firstBrowser.local).not.toBeNull();
    await firstBrowser.ready;
    await firstBrowser.client.query(ITEM, { variables: { id: 1 } });
    await firstBrowser.client.query(ITEM, { variables: { id: 2 } });
    const queuedOutcome = await firstBrowser.local!.mutate(RENAME_ITEM, {
      variables: { id: 2, name: 'Offline Renamed Item 2' },
      optimistic: {
        renameItem: { __typename: 'Item', id: 2, name: 'Offline Renamed Item 2' },
      },
    });
    expect(queuedOutcome.status).toBe('queued');
    await firstBrowser.local!.persist();
    firstBrowser.dispose();

    const replayedBodies: (string | FormData)[] = [];
    const hydratedBrowser = installFlamme(nuxtApp({ flamme: ssrApp.payload['flamme'] }), {
      server: false,
      clients: CLIENTS,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      local: () =>
        createLocalFirst({
          adapter,
          online: onlineSource,
          events: null,
          locks: null,
          channel: null,
        }),
      fetch: (_url, options) => {
        replayedBodies.push(options.body);
        const response = new Response(
          JSON.stringify({
            data: { renameItem: { __typename: 'Item', id: 2, name: 'Confirmed Item 2' } },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    expect(hydratedBrowser.client.readQuery(ITEM, { id: 1 }).data).toEqual({
      item: { id: 1, name: 'Fresh SSR Item 1' },
    });
    await hydratedBrowser.ready;
    expect(hydratedBrowser.client.readQuery(ITEM, { id: 1 }).data).toEqual({
      item: { id: 1, name: 'Fresh SSR Item 1' },
    });
    expect(hydratedBrowser.client.readQuery(ITEM, { id: 2 }).data).toEqual({
      item: { id: 2, name: 'Offline Renamed Item 2' },
    });
    expect(hydratedBrowser.local?.status.pending).toBe(1);
    expect(replayedBodies).toEqual([]);

    online = true;
    await hydratedBrowser.local!.flush();
    expect(replayedBodies).toHaveLength(1);
    expect(hydratedBrowser.local?.status.pending).toBe(0);
    expect(hydratedBrowser.client.readQuery(ITEM, { id: 2 }).data).toEqual({
      item: { id: 2, name: 'Confirmed Item 2' },
    });
    hydratedBrowser.dispose();
  });

  it('wires mergeTypes from build clients into createFlamme so opted-in embedded types merge without warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const MEDIA_A: Artifact<'query', { readonly media: { readonly thumb: string } }> = {
        name: 'MediaA',
        kind: 'query',
        hash: 'media-a',
        raw: 'query MediaA { media { __typename thumb } }',
        rootType: 'Query',
        selection: {
          fields: {
            media: {
              type: 'SpeciesMedia',
              modifiers: 'SpeciesMedia!',
              keyRaw: 'media',
              visible: true,
              selection: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                  thumb: { type: 'String', modifiers: 'String!', keyRaw: 'thumb', visible: true },
                },
              },
            },
          },
        },
        stripVariables: [],
        pluginData: {},
      };
      const MEDIA_B: Artifact<'query', { readonly media: { readonly full: string } }> = {
        name: 'MediaB',
        kind: 'query',
        hash: 'media-b',
        raw: 'query MediaB { media { __typename full } }',
        rootType: 'Query',
        selection: {
          fields: {
            media: {
              type: 'SpeciesMedia',
              modifiers: 'SpeciesMedia!',
              keyRaw: 'media',
              visible: true,
              selection: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                  full: { type: 'String', modifiers: 'String!', keyRaw: 'full', visible: true },
                },
              },
            },
          },
        },
        stripVariables: [],
        pluginData: {},
      };

      const flamme = installFlamme(nuxtApp(), {
        server: false,
        clients: [{ name: undefined, keys: {}, mergeTypes: ['SpeciesMedia'], defaultKeys: ['id'] }],
        payloadKey: 'flamme',
        config: { endpoint: '/graphql' },
        headers: {},
        fetch: mediaFetch,
        router: createRouter({ history: createMemoryHistory(), routes: [] }),
      });

      await flamme.client.query(MEDIA_A, {});
      await flamme.client.query(MEDIA_B, {});

      expect(flamme.client.readQuery(MEDIA_A, {}).data).toEqual({ media: { thumb: 't.png' } });
      expect(flamme.client.readQuery(MEDIA_B, {}).data).toEqual({ media: { full: 'f.png' } });
      expect(warn).not.toHaveBeenCalled();
      flamme.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('uses split ssrEndpoint/ssrEndpoints on the server while keeping browser requests on endpoint/endpoints', async () => {
    const serverFetch = rawFetch('Server');
    const serverFlamme = installFlamme(nuxtApp(), {
      server: true,
      clients: [
        { name: 'shop', keys: {}, defaultKeys: ['id'] },
        { name: 'cms', keys: {}, defaultKeys: ['id'] },
      ],
      payloadKey: 'flamme',
      config: {
        endpoint: 'https://public.example/graphql',
        endpoints: { shop: 'https://public.example/shop', cms: 'https://public.example/cms' },
      },
      serverConfig: {
        ssrEndpoint: 'http://internal:4000/graphql',
        ssrEndpoints: { shop: 'http://internal-shop:4001/graphql' },
      },
      headers: { cookie: 'session=secret' },
      requestOrigin: 'https://public.example',
      forwardHeadersTo: ['http://internal-shop:4001'],
      fetch: serverFetch.fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    await serverFlamme.clients['shop']!.query(SITE, {});
    await serverFlamme.clients['cms']!.query(SITE, {});
    expect(serverFetch.urls).toEqual([
      'http://internal-shop:4001/graphql',
      'http://internal:4000/graphql',
    ]);
    expect(serverFetch.headers[0]?.['cookie']).toBe('session=secret');
    expect(serverFetch.headers[1]?.['cookie']).toBeUndefined();
    serverFlamme.dispose();

    const browserFetch = rawFetch('Browser');
    const browserFlamme = installFlamme(nuxtApp(), {
      server: false,
      clients: [
        { name: 'shop', keys: {}, defaultKeys: ['id'] },
        { name: 'cms', keys: {}, defaultKeys: ['id'] },
      ],
      payloadKey: 'flamme',
      config: {
        endpoint: 'https://public.example/graphql',
        endpoints: { shop: 'https://public.example/shop', cms: 'https://public.example/cms' },
        ssrEndpoint: 'http://internal:4000/graphql',
      },
      headers: {},
      fetch: browserFetch.fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    await browserFlamme.clients['shop']!.query(SITE, {});
    await browserFlamme.clients['cms']!.query(SITE, {});
    expect(browserFetch.urls).toEqual([
      'https://public.example/shop',
      'https://public.example/cms',
    ]);
    browserFlamme.dispose();
  });

  it('applies async flamme:config hook for dynamic headers, subscribe transport, plugins, and origin-safe endpoint overrides', async () => {
    const app = nuxtApp();
    const hookCalls: string[] = [];
    const pluginEvents: string[] = [];
    const subscribedOps: string[] = [];
    const customPlugin: ClientPlugin = {
      name: 'audit',
      beforeNetwork: (ctx) => {
        pluginEvents.push(`before:${ctx.artifact.name}`);
      },
      end: (ctx) => {
        pluginEvents.push(`end:${ctx.artifact.name}`);
      },
    };
    const subscribe: SubscribeFn = (req, subscriber) => {
      subscribedOps.push(req.operationName);
      subscriber.next({ data: { ping: 'pong' } });
      return () => undefined;
    };

    const hookableApp: NuxtAppLike = {
      ...app,
      async callHook(_name: 'flamme:config', ctx: FlammeClientConfigContext) {
        await Promise.resolve();
        hookCalls.push(`${String(ctx.name)}:${String(ctx.server)}:${ctx.endpoint}`);
        ctx.endpoint = 'https://external.example/graphql';
        ctx.headers = async (req) => ({
          authorization: `Bearer dynamic-${req.operationName}`,
        });
        ctx.subscribe = subscribe;
        ctx.plugins.push(customPlugin);
      },
    };

    const configureClient = await prepareFlammeClientConfigs(hookableApp, {
      server: true,
      clients: SINGLE,
      config: { endpoint: '/graphql' },
      serverConfig: { ssrEndpoint: 'http://internal:4000/graphql' },
    });

    const mockFetch = rawFetch('Hooked');
    const flamme = installFlamme(hookableApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      serverConfig: { ssrEndpoint: 'http://internal:4000/graphql' },
      configureClient,
      headers: { cookie: 'session=1' },
      requestOrigin: 'https://app.example',
      fetch: mockFetch.fetch,
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    await flamme.client.query(SITE, {});
    expect(hookCalls).toEqual(['undefined:true:http://internal:4000/graphql']);
    expect(mockFetch.urls).toEqual(['https://external.example/graphql']);
    expect(mockFetch.headers[0]?.['cookie']).toBeUndefined();
    expect(mockFetch.headers[0]?.['authorization']).toBe('Bearer dynamic-Site');
    expect(pluginEvents).toEqual(['before:Site', 'end:Site']);

    const PING_SUB: Artifact<'subscription', { readonly ping: string }> = {
      name: 'Ping',
      kind: 'subscription',
      hash: 'ping',
      raw: 'subscription Ping { ping }',
      rootType: 'Subscription',
      selection: {
        fields: {
          ping: { type: 'String', modifiers: 'String!', keyRaw: 'ping', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    const seen: (string | undefined)[] = [];
    let markDelivered!: () => void;
    const delivered = new Promise<void>((resolve) => {
      markDelivered = resolve;
    });
    const close = flamme.client.subscribe(
      PING_SUB,
      {},
      {
        next: () => undefined,
        payload: (res) => {
          seen.push(res.data?.ping);
          markDelivered();
        },
      },
    );
    await delivered;
    expect(subscribedOps).toEqual(['Ping']);
    expect(seen).toEqual(['pong']);
    close();
    flamme.dispose();
  });
});
