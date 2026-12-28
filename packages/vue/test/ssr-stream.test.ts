/**
 * Streaming SSR `@defer` tests for `@flamme-graphql/vue/ssr`:
 * - `renderToWebStream` + `streamDeferredHtml` initial shell flush, CSP nonce, `</script>` XSS escaping
 * - `renderToNodeStream` + `Readable.from(streamDeferredChunks(...))` early disconnect cancellation
 * - Multi-client streaming + `attachDeferredStream` post-mount draining
 */
import { createSSRApp, defineComponent, h } from 'vue';
import { renderToNodeStream, renderToWebStream } from 'vue/server-renderer';
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type SerializedSsrBootstrap,
  type SerializedStreamPatch,
  type TransportFn,
} from '@flamme-graphql/runtime';
import { createFlamme, Deferred, useQuery } from '../src/index.js';
import {
  attachDeferredStream,
  escapeJsonForScript,
  readDeferredBootstrap,
  renderBootstrapScript,
  renderPatchScriptChunk,
  streamDeferredChunks,
  streamDeferredHtml,
  type ClientDeferredStreamQueue,
} from '../src/ssr.js';
import { chainSelection, gate, pageArtifact } from './fixtures/ssr-stream-fixture.js';

function isSingleBootstrap(value: unknown): value is SerializedSsrBootstrap {
  if (typeof value !== 'object' || value === null || !('snapshot' in value)) {
    return false;
  }
  const snapshot: unknown = Reflect.get(value, 'snapshot');
  const pending: unknown = Reflect.get(value, 'pendingDeferred');
  return (
    typeof snapshot === 'object' &&
    snapshot !== null &&
    Reflect.get(snapshot, 'v') === 2 &&
    Array.isArray(pending)
  );
}

function isStreamPatch(value: unknown): value is SerializedStreamPatch {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    Reflect.get(value, 'v') === 2 &&
    Array.isArray(Reflect.get(value, 'deferred')) &&
    typeof Reflect.get(value, 'hasNext') === 'boolean'
  );
}

function createStreamingApp(flamme: ReturnType<typeof createFlamme>) {
  const Page = defineComponent({
    name: 'StreamingSsrPage',
    setup() {
      const query = useQuery(pageArtifact, {}, { fetchOnMount: false });
      return () =>
        h('main', [
          h('h1', query.data.value?.species?.name ?? ''),
          h(
            Deferred,
            { result: query, label: 'chain' },
            {
              default: () => h('ul', { id: 'chain' }, 'ready'),
              fallback: () => h('span', { id: 'fallback' }, 'loading-chain'),
            },
          ),
        ]);
    },
  });
  const app = createSSRApp(Page);
  app.use(flamme.plugin);
  return app;
}

describe('@flamme-graphql/vue/ssr streaming @defer', () => {
  it('streamDeferredHtml flushes renderToWebStream shell before slow @defer resolves with CSP nonce and XSS escaping', async () => {
    const firstPayload = gate();
    const deferGate = gate();
    const xssPayload = '</script><script>alert("xss")</script>\u2028\u2029&';

    const fetch: TransportFn = async () => ({
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      hasNext: true,
      patches: (async function* () {
        await deferGate.promise;
        yield {
          path: ['species'],
          label: 'chain',
          data: {
            __typename: 'Species',
            evolution_chain: [{ __typename: 'Species', id: 2, name: xssPayload }],
          },
          hasNext: false,
        };
      })(),
    });

    const client = createClient({ fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    client.cache.registerFragment('EvolutionChain', chainSelection);
    const flamme = createFlamme({ client });
    const ssrStream = client.createSsrStream();

    const queryPromise = client.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    ssrStream.captureInitial();

    const htmlStream = streamDeferredHtml({
      shell: renderToWebStream(createStreamingApp(flamme)),
      stream: ssrStream,
      nonce: 'csp-nonce-"123"',
      onCancel: () => flamme.dispose(),
    });

    const reader = htmlStream.getReader();
    const decoder = new TextDecoder();
    const readUntil = async (marker: string, acc = ''): Promise<string> => {
      if (acc.includes(marker)) {
        return acc;
      }
      const next = await reader.read();
      expect(next.done).toBe(false);
      return readUntil(marker, acc + decoder.decode(next.value, { stream: true }));
    };
    const readRest = async (acc = ''): Promise<string> => {
      const next = await reader.read();
      if (next.done) {
        return acc;
      }
      return readRest(acc + decoder.decode(next.value, { stream: true }));
    };

    const initialHtml = await readUntil('.bootstrap=');
    expect(initialHtml).toContain('<h1>Bulbasaur</h1>');
    expect(initialHtml).toContain('loading-chain');
    expect(initialHtml).toContain('<script nonce="csp-nonce-&quot;123&quot;">');
    expect(initialHtml).not.toContain('alert("xss")');

    deferGate.resolve();
    const tailHtml = await readRest();
    await queryPromise;

    expect(tailHtml).toContain('<script nonce="csp-nonce-&quot;123&quot;">');
    expect(tailHtml).not.toContain('</script><script>alert');
    expect(tailHtml).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert');
    expect(tailHtml).toContain('\\u2028\\u2029\\u0026');
    expect(tailHtml).toContain('</body></html>');
    flamme.dispose();
  });

  it('streamDeferredChunks works with renderToNodeStream and aborts upstream transport on early destroy', async () => {
    const firstPayload = gate();
    const deferGate = gate();
    let transportSignal: AbortSignal | undefined;
    let disposed = false;

    const fetch: TransportFn = async (_req, signal) => {
      transportSignal = signal;
      return {
        data: { species: { __typename: 'Species', id: 1, name: 'Charmander' } },
        hasNext: true,
        patches: (async function* () {
          await deferGate.promise;
          yield {
            path: ['species'],
            label: 'chain',
            data: {
              __typename: 'Species',
              evolution_chain: [{ __typename: 'Species', id: 5, name: 'Charmeleon' }],
            },
            hasNext: false,
          };
        })(),
      };
    };

    const client = createClient({ fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    client.cache.registerFragment('EvolutionChain', chainSelection);
    const flamme = createFlamme({ client });
    const ssrStream = client.createSsrStream();

    const queryPromise = client.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    ssrStream.captureInitial();

    const chunkIterator = streamDeferredChunks({
      shell: renderToNodeStream(createStreamingApp(flamme)),
      stream: ssrStream,
      nonce: 'node-nonce-1',
      onCancel: () => {
        if (!disposed) {
          disposed = true;
          flamme.dispose();
        }
      },
    })[Symbol.asyncIterator]();

    const readUntilBootstrap = async (acc = ''): Promise<string> => {
      if (acc.includes('.bootstrap=')) {
        return acc;
      }
      const next = await chunkIterator.next();
      expect(next.done).toBe(false);
      return readUntilBootstrap(acc + String(next.value ?? ''));
    };
    const initial = await readUntilBootstrap();

    expect(initial).toContain('<h1>Charmander</h1>');
    expect(initial).toContain('<script nonce="node-nonce-1">');
    expect(transportSignal?.aborted).toBe(false);

    await chunkIterator.return(undefined);
    expect(disposed).toBe(true);
    expect(transportSignal?.aborted).toBe(true);

    deferGate.resolve();
    await queryPromise.catch(() => undefined);
  });

  it('routes multi-client patches and exposes bootstrap/escaping helpers cleanly', () => {
    expect(escapeJsonForScript('</script>&\u2028\u2029')).toBe(
      '"\\u003c/script\\u003e\\u0026\\u2028\\u2029"',
    );

    const shopClient = createClient({
      name: 'shop',
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const cmsClient = createClient({
      name: 'cms',
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });

    const target: Record<string, unknown> = {};
    const queue: ClientDeferredStreamQueue = {
      bootstrap: {
        shop: { snapshot: shopClient.serialize(), pendingDeferred: [] },
        cms: { snapshot: cmsClient.serialize(), pendingDeferred: [] },
      },
      queue: [
        {
          v: 2,
          client: 'shop',
          records: { 'Species:1': { __typename: 'Species', id: 1, name: 'ShopMon' } },
          deferred: [],
          hasNext: false,
        },
      ],
      sink: null,
      push(patch) {
        if (this.sink !== null) {
          this.sink(patch);
        } else {
          this.queue.push(patch);
        }
      },
    };
    target['__CUSTOM_STREAM__'] = queue;

    const bootstrap = readDeferredBootstrap({ target, globalKey: '__CUSTOM_STREAM__' });
    expect(bootstrap).toBeDefined();

    const detach = attachDeferredStream(
      { shop: shopClient, cms: cmsClient },
      { target, globalKey: '__CUSTOM_STREAM__' },
    );
    expect(shopClient.cache.serialize().records['Species:1']?.['name']).toBe('ShopMon');
    expect(cmsClient.cache.serialize().records['Species:1']).toBeUndefined();

    queue.push({
      v: 2,
      client: 'cms',
      records: { 'Species:9': { __typename: 'Species', id: 9, name: 'CmsMon' } },
      deferred: [],
      hasNext: false,
    });
    expect(cmsClient.cache.serialize().records['Species:9']?.['name']).toBe('CmsMon');

    const bootScript = renderBootstrapScript(
      { snapshot: shopClient.serialize(), pendingDeferred: [] },
      { nonce: 'n1' },
    );
    const patchScript = renderPatchScriptChunk(
      { v: 2, deferred: [], hasNext: false },
      { nonce: 'n1' },
    );
    expect(bootScript).toContain('<script nonce="n1">');
    expect(patchScript).toContain('<script nonce="n1">');

    detach();
    detach();
    shopClient.dispose();
    cmsClient.dispose();
  });

  it('streamDeferredHtml cancel() wakes a parked read immediately without deadlocking', async () => {
    const firstPayload = gate();
    const parkedDefer = gate();
    let transportSignal: AbortSignal | undefined;
    let cancelled = 0;

    const client = createClient({
      fetch: async (_req, signal) => {
        transportSignal = signal;
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Squirtle' } },
          hasNext: true,
          patches: (async function* () {
            await parkedDefer.promise;
            yield {
              path: ['species'],
              label: 'chain',
              data: {
                __typename: 'Species',
                evolution_chain: [{ __typename: 'Species', id: 8, name: 'Wartortle' }],
              },
              hasNext: false,
            };
          })(),
        };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('EvolutionChain', chainSelection);
    const flamme = createFlamme({ client });
    const ssrStream = client.createSsrStream();
    const queryPromise = client.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    ssrStream.captureInitial();

    const htmlStream = streamDeferredHtml({
      shell: renderToWebStream(createStreamingApp(flamme)),
      stream: ssrStream,
      onCancel: () => {
        cancelled += 1;
        flamme.dispose();
      },
    });
    const reader = htmlStream.getReader();
    const decoder = new TextDecoder();
    const readUntilBootstrap = async (acc = ''): Promise<string> => {
      if (acc.includes('.bootstrap=')) {
        return acc;
      }
      const next = await reader.read();
      expect(next.done).toBe(false);
      return readUntilBootstrap(acc + decoder.decode(next.value, { stream: true }));
    };
    await readUntilBootstrap();

    const parkedRead = reader.read();
    await reader.cancel();
    const afterCancel = await parkedRead;
    expect(afterCancel.done).toBe(true);
    expect(cancelled).toBe(1);
    expect(transportSignal?.aborted).toBe(true);

    parkedDefer.resolve();
    await queryPromise.catch(() => undefined);
  });

  it('streamDeferredHtml cancel() wakes a parked shell reader immediately without deadlocking', async () => {
    let shellCancelled = false;
    let onCancelCount = 0;
    const encoder = new TextEncoder();
    const parkedShell = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('<div>initial</div>'));
      },
      cancel() {
        shellCancelled = true;
      },
    });

    const htmlStream = streamDeferredHtml({
      shell: parkedShell,
      onCancel: () => {
        onCancelCount += 1;
      },
    });
    const reader = htmlStream.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(first.done).toBe(false);
    const second = await reader.read();
    expect(second.done).toBe(false);
    expect(decoder.decode(second.value)).toContain('<div>initial</div>');

    const parkedRead = reader.read();
    await reader.cancel();
    const afterCancel = await parkedRead;
    expect(afterCancel.done).toBe(true);
    expect(shellCancelled).toBe(true);
    expect(onCancelCount).toBe(1);
  });

  it('streamDeferredHtml cancel() wakes a parked AsyncIterable shell even when return() throws synchronously', async () => {
    const parked = gate();
    let returnCalls = 0;
    let onCancelCount = 0;
    let yielded = false;
    const parkedAsyncShell: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (!yielded) {
              yielded = true;
              return Promise.resolve({ value: '<div>async-initial</div>', done: false });
            }
            parked.resolve();
            return new Promise<IteratorResult<string>>(() => undefined);
          },
          return() {
            returnCalls += 1;
            throw new Error('sync return failure');
          },
        };
      },
    };

    const htmlStream = streamDeferredHtml({
      shell: parkedAsyncShell,
      onCancel: () => {
        onCancelCount += 1;
      },
    });
    const reader = htmlStream.getReader();
    const decoder = new TextDecoder();
    await reader.read();
    const second = await reader.read();
    expect(decoder.decode(second.value)).toContain('<div>async-initial</div>');

    const parkedRead = reader.read();
    await parked.promise;
    await reader.cancel();
    const afterCancel = await parkedRead;
    expect(afterCancel.done).toBe(true);
    expect(returnCalls).toBeGreaterThanOrEqual(1);
    expect(onCancelCount).toBe(1);
  });

  it('invokes onFinally once on normal completion, abort, cancel, and error', async () => {
    const eventsNormal: string[] = [];
    await new Response(
      streamDeferredHtml({
        shell: (async function* () {
          yield '<div>done</div>';
        })(),
        onCancel: () => {
          eventsNormal.push('cancel');
        },
        onFinally: () => {
          eventsNormal.push('finally');
        },
      }),
    ).text();
    expect(eventsNormal).toEqual(['finally']);

    const abortController = new AbortController();
    const eventsAbort: string[] = [];
    const parked = gate();
    const abortStream = streamDeferredHtml({
      shell: (async function* () {
        yield '<div>start</div>';
        parked.resolve();
        await new Promise<never>(() => undefined);
      })(),
      signal: abortController.signal,
      onCancel: () => {
        eventsAbort.push('cancel');
      },
      onFinally: () => {
        eventsAbort.push('finally');
      },
    });
    const abortReader = abortStream.getReader();
    await abortReader.read();
    await abortReader.read();
    await parked.promise;
    abortController.abort();
    await abortReader.read();
    expect(eventsAbort).toEqual(['cancel', 'finally']);

    const eventsPreStartCancel: string[] = [];
    let preStartShellCancelled = false;
    const preStartStream = streamDeferredHtml({
      shell: new ReadableStream<Uint8Array>({
        cancel() {
          preStartShellCancelled = true;
        },
      }),
      onCancel: () => {
        eventsPreStartCancel.push('cancel');
      },
      onFinally: () => {
        eventsPreStartCancel.push('finally');
      },
    });
    await preStartStream.cancel();
    expect(preStartShellCancelled).toBe(true);
    expect(eventsPreStartCancel).toEqual(['cancel', 'finally']);

    const eventsError: string[] = [];
    const failingStream = streamDeferredHtml({
      shell: (async function* () {
        yield '<div>before-fail</div>';
        throw new Error('shell boom');
      })(),
      onCancel: () => {
        eventsError.push('cancel');
      },
      onFinally: () => {
        eventsError.push('finally');
      },
    });
    await expect(new Response(failingStream).text()).rejects.toThrow('shell boom');
    expect(eventsError).toEqual(['cancel', 'finally']);
  });

  it('streams @stream list chunks incrementally during SSR and hydrates remaining items in Vue without refetching', async () => {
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
      hash: 'streamed-catalog-hash',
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
    const serverFlamme = createFlamme({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await chunkGate.promise;
          yield {
            path: ['products', 1],
            label: 'items',
            items: [
              { __typename: 'Product', id: 2, name: 'Desk' },
              { __typename: 'Product', id: 3, name: 'Chair' },
            ],
            hasNext: false,
          };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    const ssrStream = serverFlamme.client.createSsrStream();
    const serverQuery = serverFlamme.client.query(streamArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;

    const App = defineComponent({
      setup() {
        const { data, deferred } = useQuery(streamArtifact);
        return () =>
          h('section', [
            h(
              'ul',
              (data.value?.products ?? []).map((item) => h('li', { key: item.id }, item.name)),
            ),
            h('span', deferred.value['items'] === 'ready' ? 'done' : 'streaming'),
          ]);
      },
    });
    const serverApp = createSSRApp(App);
    serverApp.use(serverFlamme.plugin);

    const htmlStream = streamDeferredHtml({
      shell: renderToWebStream(serverApp),
      stream: ssrStream,
      nonce: 'stream-nonce',
    });
    const reader = htmlStream.getReader();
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
    const initialHtml = await readUntilMarker('.bootstrap=');
    expect(initialHtml).toContain('<li>Lamp</li>');
    expect(initialHtml).toContain('<span>streaming</span>');
    expect(initialHtml).not.toContain('Desk');

    chunkGate.resolve();
    const tailHtml = await readUntilMarker(null);
    await serverQuery;
    expect(tailHtml).toContain('<script nonce="stream-nonce">');
    expect(tailHtml).toContain('Desk');
    expect(tailHtml).toContain('Chair');

    const bootMatch = /\.bootstrap=(\{[\s\S]*?\});<\/script>/u.exec(initialHtml);
    const patchMatch = /\.push\((\{[\s\S]*?\})\);<\/script>/u.exec(tailHtml);
    expect(bootMatch).not.toBeNull();
    expect(patchMatch).not.toBeNull();
    const parsedBootstrap: unknown = JSON.parse(bootMatch?.[1] ?? 'null');
    const parsedPatch: unknown = JSON.parse(patchMatch?.[1] ?? 'null');
    expect(isSingleBootstrap(parsedBootstrap)).toBe(true);
    expect(isStreamPatch(parsedPatch)).toBe(true);
    if (!isSingleBootstrap(parsedBootstrap) || !isStreamPatch(parsedPatch)) {
      return;
    }
    const queue: ClientDeferredStreamQueue = {
      bootstrap: parsedBootstrap,
      queue: [],
      sink: null,
      push(patch) {
        if (this.sink !== null) {
          this.sink(patch);
        } else {
          this.queue.push(patch);
        }
      },
    };
    queue.push(parsedPatch);
    const sandbox: Record<string, unknown> = { __FLAMME_STREAM__: queue };

    const bootstrap = readDeferredBootstrap({ target: sandbox });
    const singleBootstrap = isSingleBootstrap(bootstrap) ? bootstrap : undefined;
    expect(singleBootstrap).toBeDefined();
    let browserFetches = 0;
    const browserFlamme = createFlamme({
      fetch: async () => {
        browserFetches += 1;
        return { data: {} };
      },
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
      ...(singleBootstrap === undefined ? {} : { hydrate: singleBootstrap.snapshot }),
    });
    if (singleBootstrap !== undefined) {
      browserFlamme.client.hydratePendingDeferred(singleBootstrap.pendingDeferred);
    }

    const detach = attachDeferredStream(browserFlamme.client, { target: sandbox });
    const hydrated = browserFlamme.client.readQuery(streamArtifact, {});
    expect(browserFetches).toBe(0);
    expect(hydrated.data?.products).toEqual([
      { id: 1, name: 'Lamp' },
      { id: 2, name: 'Desk' },
      { id: 3, name: 'Chair' },
    ]);
    expect(hydrated.deferred).toEqual({ items: 'ready' });
    expect(hydrated.hasNext).toBe(false);

    detach();
    browserFlamme.dispose();
    serverFlamme.dispose();
  });
});
