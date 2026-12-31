/**
 * End-to-end Nuxt 5 streaming SSR `@defer` tests (`src/runtime/setup.ts`, `src/runtime/streaming.ts`,
 * `src/runtime/nitro-middleware.ts`):
 *
 * - Keeps per-request client alive past `app:rendered` when `@defer` targets remain pending
 * - Wraps real Web `Response` objects through H3 v2 / Nitro 3 middleware (`flammeStreamingMiddleware`),
 *   stripping `content-length` and streaming CSP-nonce-aware `<script>` chunks before `</body>`
 * - Auto-attaches `attachDeferredStream` on browser `app:mounted` with 0 duplicate `CacheOrNetwork`
 *   GraphQL requests through `DocumentStore.send`
 * - Cancels parked reads immediately without deadlocking on `reader.cancel()` and aborts upstream
 *   transports on Node `res.close` and Web `event.req.signal` / `event.web.request.signal`
 */
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';

import {
  ClientDisposedError,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
} from '@flamme-graphql/runtime';
import { DEFAULT_STREAM_GLOBAL_KEY } from '@flamme-graphql/vue/ssr';
import { createApp } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vitest';

import flammeStreamingMiddleware from '../src/runtime/nitro-middleware.js';
import { installFlamme, onResponseEnd, type NuxtAppLike } from '../src/runtime/setup.js';
import {
  nonceOf,
  readNuxtDeferredStream,
  wrapNuxtStreamingResponse,
} from '../src/runtime/streaming.js';
import type { RawFetch } from '../src/runtime/transport.js';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
};

const CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

const chainSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

const pageArtifact: Artifact<
  'query',
  { species?: ({ id: number; name: string } & Record<string, unknown>) | null }
> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'nuxt-ssr-stream-page',
  raw: 'query SpeciesPage { species { id name ...EvolutionChain @defer(label: "chain") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  deferred: [CHAIN_DEFER],
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            evolution_chain: {
              type: 'Species',
              modifiers: '[Species!]!',
              keyRaw: 'evolution_chain',
              visible: false,
              defer: CHAIN_DEFER,
              ...(chainSelection.fields?.['evolution_chain']?.selection === undefined
                ? {}
                : { selection: chainSelection.fields['evolution_chain'].selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: CHAIN_DEFER } },
        },
      },
    },
  },
};

const SINGLE = [{ name: undefined, keys: { Species: ['id'] }, defaultKeys: ['id'] }] as const;

interface FakeNuxtApp extends NuxtAppLike {
  readonly hooks: Map<string, ((argument: string) => unknown)[]>;
  call(name: string, argument?: string): Promise<void>;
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

function gate(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function multipartSequenceRawFetch(
  initialPayload: unknown,
  followupPayload: unknown,
  followupGate: Promise<void>,
  onSignal?: (signal: AbortSignal | undefined) => void,
): RawFetch {
  return (_url, options) => {
    onSignal?.(options.signal);
    const encoder = new TextEncoder();
    const boundary = '---';
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(
          encoder.encode(
            `\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n${JSON.stringify(initialPayload)}`,
          ),
        );
        await followupGate;
        if (options.signal?.aborted) {
          controller.close();
          return;
        }
        controller.enqueue(
          encoder.encode(
            `\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n${JSON.stringify(followupPayload)}\r\n--${boundary}--\r\n`,
          ),
        );
        controller.close();
      },
    });
    return Promise.resolve({
      status: 200,
      headers: new Headers({ 'content-type': `multipart/mixed; boundary="${boundary}"` }),
      _data: body,
    });
  };
}

function multipartRawFetch(
  deferGate: Promise<void>,
  secondName: string,
  onSignal?: (signal: AbortSignal | undefined) => void,
): RawFetch {
  return multipartSequenceRawFetch(
    {
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      hasNext: true,
    },
    {
      incremental: [
        {
          label: 'chain',
          path: ['species'],
          data: {
            __typename: 'Species',
            evolution_chain: [{ __typename: 'Species', id: 2, name: secondName }],
          },
        },
      ],
      hasNext: false,
    },
    deferGate,
    onSignal,
  );
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[DEFAULT_STREAM_GLOBAL_KEY];
});

describe('Nuxt 5 streaming SSR @defer integration', () => {
  it('defers disposal past app:rendered, streams nonce-tagged patches via Web Response middleware, and hydrates browser store with 0 duplicate requests', async () => {
    const firstPayload = gate();
    const deferGate = gate();
    let transportSignal: AbortSignal | undefined;
    const xssName = '</script><script>alert("xss")</script>';

    const ssrEvent = {
      context: { nonce: 'nuxt-nonce-77' },
      node: { res: new EventEmitter() },
    };
    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      onRequestEnd: (end) => onResponseEnd(ssrEvent, end),
      fetch: multipartRawFetch(deferGate.promise, xssName, (signal) => {
        transportSignal = signal;
      }),
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    serverFlamme.client.cache.registerFragment('EvolutionChain', chainSelection);

    const serverQuery = serverFlamme.client.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;

    const wrapped = await flammeStreamingMiddleware(ssrEvent, async () => {
      await serverApp.call('app:rendered');
      expect(serverApp.payload['flamme']).toBeDefined();
      expect(serverApp.payload['flamme:deferred']).toBeDefined();
      expect(transportSignal?.aborted).toBe(false);
      expect(() => serverFlamme.client.readQuery(pageArtifact, {})).not.toThrow();
      expect(readNuxtDeferredStream(ssrEvent)?.nonce).toBe('nuxt-nonce-77');
      const html = '<!doctype html><html><body><div id="app">Bulbasaur</div></body></html>';
      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-length': String(html.length),
          'x-custom': 'kept',
        },
      });
    });

    expect(wrapped).toBeInstanceOf(Response);
    if (!(wrapped instanceof Response)) {
      throw new Error('expected Web Response from middleware');
    }
    expect(wrapped.status).toBe(200);
    expect(wrapped.headers.get('content-length')).toBeNull();
    expect(wrapped.headers.get('x-custom')).toBe('kept');
    expect(wrapped.body).not.toBeNull();

    const reader = wrapped.body!.getReader();
    const decoder = new TextDecoder();
    const readUntil = async (marker: string, acc = ''): Promise<string> => {
      if (acc.includes(marker)) {
        return acc;
      }
      const next = await reader.read();
      expect(next.done).toBe(false);
      return readUntil(marker, acc + decoder.decode(next.value, { stream: true }));
    };
    const initialHtml = await readUntil('<div id="app">Bulbasaur</div>');
    expect(initialHtml).not.toContain('</body>');

    deferGate.resolve();
    let tail = '';
    const readRest = async (): Promise<void> => {
      const next = await reader.read();
      if (next.done) {
        return;
      }
      tail += decoder.decode(next.value, { stream: true });
      await readRest();
    };
    await readRest();
    await serverQuery;

    expect(tail).toContain('<script nonce="nuxt-nonce-77">');
    expect(tail).not.toContain('</script><script>alert');
    expect(tail).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert');
    expect(tail.endsWith('</body></html>')).toBe(true);
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);

    const scriptMatch = /<script nonce="nuxt-nonce-77">(.+?)<\/script>/.exec(tail);
    expect(scriptMatch).not.toBeNull();
    runInNewContext(scriptMatch![1]!, { window: globalThis });
    expect((globalThis as Record<string, unknown>)[DEFAULT_STREAM_GLOBAL_KEY]).toBeDefined();

    let browserCalls = 0;
    const browserApp = nuxtApp(serverApp.payload);
    const browserFlamme = installFlamme(browserApp, {
      server: false,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      fetch: () => {
        browserCalls += 1;
        return Promise.reject(new Error('unexpected browser fetch'));
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    browserFlamme.client.cache.registerFragment('EvolutionChain', chainSelection);

    const store = browserFlamme.client.observe({ artifact: pageArtifact, variables: {} });
    const off = store.subscribe(() => undefined);
    await store.send({ variables: {} });
    expect(browserCalls).toBe(0);
    expect(store.state.deferred).toEqual({ chain: 'pending' });
    expect(store.state.hasNext).toBe(true);

    await browserApp.call('app:mounted');

    expect(browserCalls).toBe(0);
    expect(store.state.deferred).toEqual({ chain: 'ready' });
    expect(store.state.hasNext).toBe(false);
    expect(browserFlamme.client.cache.serialize().records['Species:2']?.['name']).toBe(xssName);

    off();
    browserFlamme.dispose();
  });

  it('cancel() wakes a parked read immediately without deadlocking and aborts upstream transport', async () => {
    const firstPayload = gate();
    const parked = gate();
    const webAbort = new AbortController();
    let transportSignal: AbortSignal | undefined;

    const ssrEvent = {
      context: { cspNonce: 'edge-nonce' },
      req: { signal: webAbort.signal },
    };
    expect(nonceOf(ssrEvent)).toBe('edge-nonce');

    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      onRequestEnd: (end) => onResponseEnd(ssrEvent, end),
      fetch: multipartRawFetch(parked.promise, 'Ivysaur', (signal) => {
        transportSignal = signal;
      }),
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });
    serverFlamme.client.cache.registerFragment('EvolutionChain', chainSelection);

    const queryPromise = serverFlamme.client.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    await serverApp.call('app:rendered');

    const wrapped = wrapNuxtStreamingResponse(
      new Response('<html><body><div>shell</div></body></html>', {
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '42' },
      }),
      ssrEvent,
    );
    if (!(wrapped instanceof Response) || wrapped.body === null) {
      throw new Error('expected streaming Response');
    }
    expect(wrapped.headers.get('content-length')).toBeNull();

    const reader = wrapped.body.getReader();
    const decoder = new TextDecoder();
    const readShell = async (acc = ''): Promise<string> => {
      if (acc.includes('<div>shell</div>')) {
        return acc;
      }
      const next = await reader.read();
      expect(next.done).toBe(false);
      return readShell(acc + decoder.decode(next.value, { stream: true }));
    };
    await readShell();
    expect(transportSignal?.aborted).toBe(false);

    const parkedRead = reader.read();
    await reader.cancel();
    const afterCancel = await parkedRead;
    expect(afterCancel.done).toBe(true);
    expect(transportSignal?.aborted).toBe(true);
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);

    parked.resolve();
    await queryPromise.catch(() => undefined);
  });

  it('onResponseEnd listens to Web Request.signal (req.signal and web.request.signal) and deduplicates with Node res', () => {
    const reqAbort = new AbortController();
    const res = new EventEmitter();
    let fires = 0;
    onResponseEnd({ node: { res }, req: { signal: reqAbort.signal } }, () => {
      fires += 1;
    });
    reqAbort.abort();
    res.emit('close');
    expect(fires).toBe(1);

    const webAbort = new AbortController();
    let webFires = 0;
    onResponseEnd({ web: { request: { signal: webAbort.signal } } }, () => {
      webFires += 1;
    });
    webAbort.abort();
    expect(webFires).toBe(1);

    const preAborted = new AbortController();
    preAborted.abort();
    let immediate = 0;
    onResponseEnd({ req: { signal: preAborted.signal } }, () => {
      immediate += 1;
    });
    expect(immediate).toBe(1);
  });

  it('leaves non-deferred responses untouched', async () => {
    const original = new Response('<html><body>static</body></html>', {
      headers: { 'content-length': '32' },
    });
    const result = await flammeStreamingMiddleware({ context: {} }, () => original);
    expect(result).toBe(original);
    expect(original.headers.get('content-length')).toBe('32');
  });

  it('defers Node non-deferred disposal past middleware return until event.node.res finish', async () => {
    const res = new EventEmitter();
    const ssrEvent = { context: {}, node: { res } };
    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      onRequestEnd: (end) => onResponseEnd(ssrEvent, end),
      fetch: () => {
        const response = new Response(
          JSON.stringify({
            data: { species: { __typename: 'Species', id: 1, name: 'Squirtle' } },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    let siblingSpecies: string | undefined;
    serverApp.hook('app:rendered', () => {
      siblingSpecies = serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name;
    });

    const original = new Response('<html><body>Squirtle</body></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '34' },
    });
    const result = await flammeStreamingMiddleware(ssrEvent, async () => {
      await serverFlamme.client.query(pageArtifact, { variables: {} });
      await serverApp.call('app:rendered');
      return original;
    });

    expect(result).toBe(original);
    expect(siblingSpecies).toBe('Squirtle');
    expect(serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name).toBe('Squirtle');

    res.emit('finish');
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);
  });

  it('keeps the client readable across sibling app:rendered hooks and disposes on pure Web/H3 middleware completion without node.res', async () => {
    const webAbort = new AbortController();
    const ssrEvent = { context: {}, req: { signal: webAbort.signal } };
    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      onRequestEnd: (end) => onResponseEnd(ssrEvent, end),
      fetch: () => {
        const response = new Response(
          JSON.stringify({
            data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    let siblingSpecies: string | undefined;
    serverApp.hook('app:rendered', () => {
      siblingSpecies = serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name;
    });

    const original = new Response('<html><body>Bulbasaur</body></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '35' },
    });
    const result = await flammeStreamingMiddleware(ssrEvent, async () => {
      await serverFlamme.client.query(pageArtifact, { variables: {} });
      await serverApp.call('app:rendered');
      expect(siblingSpecies).toBe('Bulbasaur');
      expect(serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name).toBe('Bulbasaur');
      return original;
    });

    expect(result).toBe(original);
    expect(original.headers.get('content-length')).toBe('35');
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);
  });

  it('disposes non-deferred experimental.ssrStreaming responses on pure Web/H3 when the HTML stream finishes', async () => {
    const ssrEvent = { context: {}, req: { signal: new AbortController().signal } };
    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      onRequestEnd: (end) => onResponseEnd(ssrEvent, end),
      fetch: () => {
        const response = new Response(
          JSON.stringify({
            data: { species: { __typename: 'Species', id: 1, name: 'Charmander' } },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
        return Promise.resolve({ status: 200, headers: response.headers, _data: response.body });
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    let siblingSpecies: string | undefined;
    serverApp.hook('app:rendered', () => {
      siblingSpecies = serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name;
    });

    await serverFlamme.client.query(pageArtifact, { variables: {} });
    const renderGate = gate();
    const encoder = new TextEncoder();
    const wrapped = await flammeStreamingMiddleware(ssrEvent, () => {
      const shellStream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode('<html><body><div>Charmander</div>'));
          await renderGate.promise;
          await serverApp.call('app:rendered');
          controller.enqueue(encoder.encode('</body></html>'));
          controller.close();
        },
      });
      return new Response(shellStream, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });

    expect(wrapped).toBeInstanceOf(Response);
    if (!(wrapped instanceof Response)) {
      throw new Error('expected Web Response from middleware');
    }
    expect(siblingSpecies).toBeUndefined();
    expect(serverFlamme.client.readQuery(pageArtifact, {}).data?.species?.name).toBe('Charmander');

    const textPromise = wrapped.text();
    renderGate.resolve();
    const html = await textPromise;
    expect(html).toBe('<html><body><div>Charmander</div></body></html>');
    expect(siblingSpecies).toBe('Charmander');
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);
  });

  it('disposes all per-request clients on pure Web/H3 when next() throws or re-renders an inline error page', async () => {
    const failedEvent = { context: {}, req: { signal: new AbortController().signal } };
    const failedApp = nuxtApp();
    const failedFlamme = installFlamme(failedApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent: failedEvent,
      onRequestEnd: (end) => onResponseEnd(failedEvent, end),
      fetch: () => Promise.reject(new Error('unused')),
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    await expect(
      flammeStreamingMiddleware(failedEvent, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(() => failedFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);

    const inlineErrorEvent = { context: {}, req: { signal: new AbortController().signal } };
    const firstApp = nuxtApp();
    const firstFlamme = installFlamme(firstApp, {
      server: true,
      clients: SINGLE,
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent: inlineErrorEvent,
      onRequestEnd: (end) => onResponseEnd(inlineErrorEvent, end),
      fetch: () => Promise.reject(new Error('unused')),
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    const errorResponse = await flammeStreamingMiddleware(inlineErrorEvent, async () => {
      const errorApp = nuxtApp();
      const errorFlamme = installFlamme(errorApp, {
        server: true,
        clients: SINGLE,
        payloadKey: 'flamme',
        config: { endpoint: '/graphql' },
        headers: {},
        ssrEvent: inlineErrorEvent,
        onRequestEnd: (end) => onResponseEnd(inlineErrorEvent, end),
        fetch: () => Promise.reject(new Error('unused')),
        router: createRouter({ history: createMemoryHistory(), routes: [] }),
      });
      await errorApp.call('app:rendered');
      expect(() => errorFlamme.client.readQuery(pageArtifact, {})).not.toThrow();
      return new Response('<html><body>401</body></html>', {
        status: 401,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });

    expect(errorResponse).toBeInstanceOf(Response);
    expect(() => firstFlamme.client.readQuery(pageArtifact, {})).toThrow(ClientDisposedError);
  });

  it('streams @stream list chunks through Nuxt middleware and hydrates remaining items with 0 browser refetches', async () => {
    const itemsSpec = {
      label: 'items',
      path: ['products'],
      kind: 'list' as const,
      initialCount: 1,
    };
    const streamArtifact: Artifact<
      'query',
      { readonly products: readonly { readonly id: number; readonly name: string }[] }
    > = {
      name: 'StreamedCatalog',
      kind: 'query',
      hash: 'nuxt-streamed-catalog-hash',
      raw: 'query StreamedCatalog { products @stream(initialCount: 1, label: "items") { id name } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: [itemsSpec],
      selection: {
        fields: {
          products: {
            type: 'Product',
            modifiers: '[Product!]!',
            keyRaw: 'products',
            visible: true,
            defer: itemsSpec,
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
    };

    const firstPayload = gate();
    const chunkGate = gate();
    const ssrEvent = { context: { nonce: 'nuxt-stream-nonce' } };
    const serverApp = nuxtApp();
    const serverFlamme = installFlamme(serverApp, {
      server: true,
      clients: [{ name: undefined, keys: { Product: ['id'] }, defaultKeys: ['id'] }],
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      ssrEvent,
      fetch: multipartSequenceRawFetch(
        {
          data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
          hasNext: true,
        },
        {
          incremental: [
            {
              label: 'items',
              path: ['products', 1],
              items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
            },
          ],
          hasNext: false,
        },
        chunkGate.promise,
      ),
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    const queryPromise = serverFlamme.client.query(streamArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    await serverApp.call('app:rendered');

    const wrapped = await flammeStreamingMiddleware(
      ssrEvent,
      () =>
        new Response('<html><body><div id="app">Lamp</div></body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '49' },
        }),
    );
    if (!(wrapped instanceof Response) || wrapped.body === null) {
      throw new Error('expected streaming Response');
    }
    const reader = wrapped.body.getReader();
    const decoder = new TextDecoder();
    const readUntilMarker = async (marker: string | null, acc = ''): Promise<string> => {
      if (marker !== null && acc.includes(marker)) {
        return acc;
      }
      const next = await reader.read();
      if (next.done) {
        return acc + decoder.decode();
      }
      return readUntilMarker(marker, acc + decoder.decode(next.value, { stream: true }));
    };
    const initial = await readUntilMarker('<div id="app">Lamp</div>');
    expect(initial).not.toContain('Desk');

    chunkGate.resolve();
    const tail = await readUntilMarker(null);
    await queryPromise;
    expect(tail).toContain('<script nonce="nuxt-stream-nonce">');
    expect(tail).toContain('Desk');

    const scripts = [...tail.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gu)].map(
      (match) => match[1] ?? '',
    );
    for (const script of scripts) {
      runInNewContext(script, { window: globalThis });
    }

    let browserCalls = 0;
    const browserApp = nuxtApp(serverApp.payload);
    const browserFlamme = installFlamme(browserApp, {
      server: false,
      clients: [{ name: undefined, keys: { Product: ['id'] }, defaultKeys: ['id'] }],
      payloadKey: 'flamme',
      config: { endpoint: '/graphql' },
      headers: {},
      fetch: () => {
        browserCalls += 1;
        return Promise.reject(new Error('unexpected browser fetch'));
      },
      router: createRouter({ history: createMemoryHistory(), routes: [] }),
    });

    expect(browserFlamme.client.readQuery(streamArtifact, {}).data?.products).toEqual([
      { id: 1, name: 'Lamp' },
    ]);
    expect(browserFlamme.client.readQuery(streamArtifact, {}).deferred).toEqual({
      items: 'pending',
    });

    await browserApp.call('app:mounted');
    expect(browserCalls).toBe(0);
    expect(browserFlamme.client.readQuery(streamArtifact, {}).data?.products).toEqual([
      { id: 1, name: 'Lamp' },
      { id: 2, name: 'Desk' },
    ]);
    expect(browserFlamme.client.readQuery(streamArtifact, {}).deferred).toEqual({
      items: 'ready',
    });
    browserFlamme.dispose();
  });
});
