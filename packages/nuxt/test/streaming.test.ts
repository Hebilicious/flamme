/**
 * End-to-end Nuxt 5 streaming SSR `@defer` tests (`src/runtime/setup.ts`, `src/runtime/streaming.ts`,
 * `src/runtime/nitro-plugin.ts`):
 *
 * - Keeps per-request client alive past `app:rendered` when `@defer` targets remain pending
 * - Upgrades Nitro `render:response` HTML body into a streaming `ReadableStream<Uint8Array>` with
 *   CSP `nonce` and `</script>` escaping before `</body></html>`
 * - Auto-attaches `attachDeferredStream` on browser `app:mounted` with 0 duplicate GraphQL requests
 * - Aborts upstream transport cleanly on client disconnect (`reader.cancel()`, Node `res.close`,
 *   and Web `event.req.signal` / `event.web.request.signal`)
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

import flammeNitroStreamingPlugin from '../src/runtime/nitro-plugin.js';
import { installFlamme, onResponseEnd, type NuxtAppLike } from '../src/runtime/setup.js';
import {
  applyNitroStreamingResponse,
  nonceOf,
  readNuxtDeferredStream,
  type NitroRenderResponseLike,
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

function multipartRawFetch(
  deferGate: Promise<void>,
  secondName: string,
  onSignal?: (signal: AbortSignal | undefined) => void,
): RawFetch {
  return (_url, options) => {
    onSignal?.(options.signal);
    const encoder = new TextEncoder();
    const boundary = '---';
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const part1 =
          `\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n` +
          JSON.stringify({
            data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
            hasNext: true,
          });
        controller.enqueue(encoder.encode(part1));
        await deferGate;
        if (options.signal?.aborted) {
          controller.close();
          return;
        }
        const part2 =
          `\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n` +
          JSON.stringify({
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
          }) +
          `\r\n--${boundary}--\r\n`;
        controller.enqueue(encoder.encode(part2));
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

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[DEFAULT_STREAM_GLOBAL_KEY];
});

describe('Nuxt 5 streaming SSR @defer integration', () => {
  it('defers disposal past app:rendered, streams nonce-tagged patches via Nitro, and auto-hydrates on app:mounted with 0 browser requests', async () => {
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

    await serverApp.call('app:rendered');

    expect(serverApp.payload['flamme']).toBeDefined();
    expect(serverApp.payload['flamme:deferred']).toBeDefined();
    expect(transportSignal?.aborted).toBe(false);
    expect(() => serverFlamme.client.readQuery(pageArtifact, {})).not.toThrow();
    expect(readNuxtDeferredStream(ssrEvent)?.nonce).toBe('nuxt-nonce-77');

    const nitroHooks: ((
      response: NitroRenderResponseLike,
      context: { readonly event: unknown },
    ) => void)[] = [];
    flammeNitroStreamingPlugin({
      hooks: {
        hook(_name, listener) {
          nitroHooks.push(listener);
        },
      },
    });
    expect(nitroHooks).toHaveLength(1);

    const response: NitroRenderResponseLike = {
      body: '<!doctype html><html><body><div id="app">Bulbasaur</div></body></html>',
      headers: { 'content-length': '68', 'content-type': 'text/html' },
    };
    nitroHooks[0]?.(response, { event: ssrEvent });

    expect(response.headers?.['content-length']).toBeUndefined();
    expect(response.body).toBeInstanceOf(ReadableStream);
    if (!(response.body instanceof ReadableStream)) {
      throw new Error('expected ReadableStream body');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    const initialHtml = decoder.decode(firstChunk.value);
    expect(initialHtml).toBe('<!doctype html><html><body><div id="app">Bulbasaur</div>');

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
    const installedQueue = (globalThis as Record<string, unknown>)[DEFAULT_STREAM_GLOBAL_KEY];
    expect(installedQueue).toBeDefined();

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

    expect(browserFlamme.client.readQuery(pageArtifact, {}).deferred).toEqual({
      chain: 'pending',
    });

    await browserApp.call('app:mounted');

    expect(browserCalls).toBe(0);
    expect(browserFlamme.client.readQuery(pageArtifact, {}).deferred).toEqual({
      chain: 'ready',
    });
    expect(browserFlamme.client.readQuery(pageArtifact, {}).hasNext).toBe(false);
    expect(browserFlamme.client.cache.serialize().records['Species:2']?.['name']).toBe(xssName);

    browserFlamme.dispose();
  });

  it('aborts upstream @defer transport on Web Request.signal disconnect and ReadableStream cancel', async () => {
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

    const response: NitroRenderResponseLike = {
      body: '<html><body><div>shell</div></body></html>',
      headers: { 'Content-Length': '42' },
    };
    applyNitroStreamingResponse(response, ssrEvent);
    expect(response.headers?.['Content-Length']).toBeUndefined();
    if (!(response.body instanceof ReadableStream)) {
      throw new Error('expected ReadableStream body');
    }

    const reader = response.body.getReader();
    await reader.read();
    expect(transportSignal?.aborted).toBe(false);

    await reader.cancel();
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

  it('leaves non-deferred Nitro responses untouched', () => {
    const response: NitroRenderResponseLike = {
      body: '<html><body>static</body></html>',
      headers: { 'content-length': '32' },
    };
    applyNitroStreamingResponse(response, { context: {} });
    expect(response.body).toBe('<html><body>static</body></html>');
    expect(response.headers?.['content-length']).toBe('32');
  });
});
