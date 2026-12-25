/**
 * PROTOTYPE (FLM-189) — Server streaming (`renderToWebStream` & `renderToNodeStream`),
 * CSP nonce + `</script>` escaping, `AbortSignal` disconnect cancellation, Nuxt 5 `app:rendered`
 * disposal findings, and Strategy A vs Strategy B payload benchmark.
 *
 * Run via:
 *   pnpm exec vitest run --config prototypes/flm-189-streaming-ssr-defer/vitest.config.ts
 */
import { createSSRApp, defineComponent, h } from 'vue';
import { renderToNodeStream, renderToWebStream } from 'vue/server-renderer';
import { describe, expect, it } from 'vitest';

import { createClient, type TransportFn } from '@flamme-graphql/runtime';
import { createFlamme, Deferred, useQuery } from '@flamme-graphql/vue';

import {
  createDeferredGate,
  createStreamingNodeResponse,
  createStreamingWebResponse,
  protoChainSelection,
  protoPageArtifact,
  renderOutOfOrderSwapChunk,
  renderPatchScriptChunk,
  wireNuxtDisposalPrototype,
  type StreamedPatchChunk,
} from './stream-protocol.js';

function createSsrApp(flamme: ReturnType<typeof createFlamme>) {
  const Page = defineComponent({
    name: 'ProtoStreamingPage',
    setup() {
      const query = useQuery(protoPageArtifact, {}, { fetchOnMount: false });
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

describe('FLM-189 streaming SSR prototype (Node)', () => {
  it('renderToWebStream flushes initial HTML before slow @defer resolves, with CSP nonce and </script> escaping', async () => {
    const deferGate = createDeferredGate<void>();
    const transportAbort = new AbortController();
    const xssPayload = '</script><script>alert("xss")</script>\u2028\u2029';

    const client = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('EvolutionChain', protoChainSelection);
    client.cache.write({
      selection: protoPageArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      variables: {},
    });
    const flamme = createFlamme({ client });
    const app = createSsrApp(flamme);

    const patches: AsyncIterable<StreamedPatchChunk> = {
      async *[Symbol.asyncIterator]() {
        await deferGate.promise;
        yield {
          kind: 'patch',
          label: 'chain',
          path: ['species'],
          data: {
            evolution_chain: [{ __typename: 'Species', id: 2, name: xssPayload }],
          },
          hasNext: false,
        };
      },
    };

    const webStream = createStreamingWebResponse({
      shellStream: renderToWebStream(app),
      bootstrap: {
        snapshot: client.serialize(),
        pendingDeferred: [{ recordId: 'Species:1', label: 'chain', path: ['species'] }],
      },
      patches,
      nonce: 'csp-nonce-abc123',
      signal: transportAbort.signal,
      onCancel: () => {
        transportAbort.abort();
        flamme.dispose();
      },
    });

    const reader = webStream.getReader();
    const decoder = new TextDecoder();
    const readUntil = async (marker: string, acc = ''): Promise<string> => {
      if (acc.includes(marker)) {
        return acc;
      }
      const next = await reader.read();
      expect(next.done).toBe(false);
      return readUntil(marker, acc + decoder.decode(next.value, { stream: true }));
    };
    const readToEnd = async (acc = ''): Promise<string> => {
      const next = await reader.read();
      if (next.done) {
        return acc;
      }
      return readToEnd(acc + decoder.decode(next.value, { stream: true }));
    };
    const initialHtml = await readUntil('window.__FLAMME_STREAM_PROTO__.bootstrap=');

    expect(initialHtml).toContain('<h1>Bulbasaur</h1>');
    expect(initialHtml).toContain('loading-chain');
    expect(initialHtml).toContain('<script nonce="csp-nonce-abc123">');
    expect(initialHtml).not.toContain('alert("xss")');

    deferGate.resolve();
    const tailHtml = await readToEnd();

    expect(tailHtml).toContain(
      '<script nonce="csp-nonce-abc123">window.__FLAMME_STREAM_PROTO__.push(',
    );
    expect(tailHtml).not.toContain('</script><script>alert');
    expect(tailHtml).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert');
    expect(tailHtml).toContain('\\u2028\\u2029');
    expect(tailHtml).toContain('</body></html>');
  });

  it('renderToNodeStream flushes initial HTML before slow @defer resolves and aborts cleanly on client disconnect', async () => {
    const deferGate = createDeferredGate<void>();
    const transportAbort = new AbortController();
    let disposed = false;

    const client = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('EvolutionChain', protoChainSelection);
    client.cache.write({
      selection: protoPageArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Charmander' } },
      variables: {},
    });
    const flamme = createFlamme({ client });
    const app = createSsrApp(flamme);

    const patches: AsyncIterable<StreamedPatchChunk> = {
      async *[Symbol.asyncIterator]() {
        await deferGate.promise;
        yield {
          kind: 'patch',
          label: 'chain',
          path: ['species'],
          data: { evolution_chain: [{ __typename: 'Species', id: 5, name: 'Charmeleon' }] },
          hasNext: false,
        };
      },
    };

    const nodeStream = createStreamingNodeResponse({
      shellStream: renderToNodeStream(app),
      bootstrap: {
        snapshot: client.serialize(),
        pendingDeferred: [{ recordId: 'Species:1', label: 'chain', path: ['species'] }],
      },
      patches,
      nonce: 'node-nonce-99',
      signal: transportAbort.signal,
      onCancel: () => {
        transportAbort.abort();
        if (!disposed) {
          disposed = true;
          flamme.dispose();
        }
      },
    });

    let flushedInitial = '';
    await new Promise<void>((resolve, reject) => {
      nodeStream.on('data', (chunk: Buffer | string) => {
        flushedInitial += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        if (flushedInitial.includes('window.__FLAMME_STREAM_PROTO__.bootstrap=')) {
          resolve();
        }
      });
      nodeStream.on('error', reject);
    });

    expect(flushedInitial).toContain('<h1>Charmander</h1>');
    expect(flushedInitial).toContain('<script nonce="node-nonce-99">');
    expect(transportAbort.signal.aborted).toBe(false);

    nodeStream.destroy();
    expect(transportAbort.signal.aborted).toBe(true);
    expect(disposed).toBe(true);
    deferGate.resolve();
  });

  it('reproduces Nuxt 5 app:rendered premature disposal and proves deferred disposal keeps @defer alive until stream end or disconnect', async () => {
    const abortedSignals: boolean[] = [];
    const runScenario = async (mode: 'current-early-dispose' | 'streaming-deferred-dispose') => {
      const deferGate = createDeferredGate<void>();
      const initialDelivered = createDeferredGate<void>();
      let transportSignal: AbortSignal | undefined;
      let serialized = 0;

      const fetch: TransportFn = async (_req, signal) => {
        transportSignal = signal;
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Squirtle' } },
          hasNext: true,
          patches: (async function* () {
            initialDelivered.resolve();
            await deferGate.promise;
            yield {
              path: ['species'],
              label: 'chain',
              data: { evolution_chain: [{ __typename: 'Species', id: 8, name: 'Wartortle' }] },
              hasNext: false,
            };
          })(),
        };
      };

      const client = createClient({ fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
      client.cache.registerFragment('EvolutionChain', protoChainSelection);
      const store = client.observe({ artifact: protoPageArtifact, variables: {} });
      const off = store.subscribe(() => undefined);
      const requestPromise = store.send({ variables: {} });

      await initialDelivered.promise;

      const lifecycle = wireNuxtDisposalPrototype({
        mode,
        hasPendingDeferred: () => client.serializePendingDeferred().length > 0,
        serializeInitialPayload: () => {
          serialized += 1;
        },
        disposeClient: () => {
          off();
          client.dispose();
        },
      });

      lifecycle.fireAppRendered();
      const abortedAtAppRendered = transportSignal?.aborted ?? false;
      abortedSignals.push(abortedAtAppRendered);

      deferGate.resolve();
      await requestPromise.catch(() => undefined);
      lifecycle.fireStreamComplete();

      return { serialized, abortedAtAppRendered, disposedAtEnd: lifecycle.isDisposed() };
    };

    const current = await runScenario('current-early-dispose');
    expect(current.serialized).toBe(1);
    expect(current.abortedAtAppRendered).toBe(true);
    expect(current.disposedAtEnd).toBe(true);

    const fixed = await runScenario('streaming-deferred-dispose');
    expect(fixed.serialized).toBe(1);
    expect(fixed.abortedAtAppRendered).toBe(false);
    expect(fixed.disposedAtEnd).toBe(true);
  });

  it('compares wire payload overhead between Strategy A (patch buffer) and Strategy B (out-of-order HTML swap)', () => {
    const patchChunk = renderPatchScriptChunk(
      {
        kind: 'patch',
        label: 'chain',
        path: ['species'],
        data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
        hasNext: false,
      },
      'nonce-1',
    );
    const swapChunk = renderOutOfOrderSwapChunk(
      'chain',
      '<ul id="chain"><li>Ivysaur</li></ul>',
      'nonce-1',
    );

    expect(patchChunk.length).toBeLessThan(swapChunk.length);
  });
});
