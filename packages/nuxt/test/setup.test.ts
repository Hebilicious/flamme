/**
 * What the runtime plugin does with a Nuxt app (`src/runtime/setup.ts`): one container per app, the
 * payload written when the server render ends and hydrated in the browser, the container disposed
 * with its request, and `NuxtLink`'s prefetch answered with the target page's reads.
 */
import type { Artifact } from '@flamme-graphql/runtime';
import { EventEmitter } from 'node:events';

import { ClientDisposedError } from '@flamme-graphql/runtime';
import { DataLoaderPlugin, QueryLoaderError, queryLoader } from '@flamme-graphql/router';
import { createApp } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';

import {
  endpointsOf,
  forwardsHeadersTo,
  installFlamme,
  onResponseEnd,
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
});
