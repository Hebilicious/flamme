/**
 * Pure Vue 3.6 Vapor (`createVaporSSRApp` on a real `<script setup vapor>` SFC) test for
 * `@flamme-graphql/vue/ssr` Strategy A post-hydration patch buffer:
 *
 * - 0 Vue Vapor hydration warnings when early patches arrive before `app.mount()`
 * - 0 duplicate client GraphQL requests even with default `useQuery(doc)` (`fetchOnMount: true`)
 * - Full post-mount Vapor reactivity for early buffered patches and subsequent live patches
 */
import { createVaporSSRApp, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClient, type SerializedStreamPatch } from '@flamme-graphql/runtime';
import { createFlamme } from '../src/index.js';
import { attachDeferredStream, type ClientDeferredStreamQueue } from '../src/ssr.js';
import VaporSsrStreamPage from './fixtures/VaporSsrStreamPage.vue';
import { chainSelection, gate, pageArtifact } from './fixtures/ssr-stream-fixture.js';

afterEach(() => {
  vi.restoreAllMocks();
});

async function setupVaporStreamingSession(
  speciesName: string,
  evolution: { readonly id: number; readonly name: string },
  preBufferPatch: boolean,
) {
  const firstPayload = gate();
  const deferGate = gate();
  const serverClient = createClient({
    fetch: async () => ({
      data: { species: { __typename: 'Species', id: 1, name: speciesName } },
      hasNext: true,
      patches: (async function* () {
        await deferGate.promise;
        yield {
          path: ['species'],
          label: 'chain',
          data: {
            __typename: 'Species',
            evolution_chain: [{ __typename: 'Species', ...evolution }],
          },
          hasNext: false,
        };
      })(),
    }),
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
  });
  serverClient.cache.registerFragment('EvolutionChain', chainSelection);

  const ssrStream = serverClient.createSsrStream();
  const serverQuery = serverClient.query(pageArtifact, {
    variables: {},
    onFirstPayload: () => firstPayload.resolve(),
  });
  await firstPayload.promise;
  const bootstrap = ssrStream.captureInitial();

  const patches: SerializedStreamPatch[] = [];
  const draining = (async () => {
    for await (const patch of ssrStream.patches) {
      patches.push(patch);
    }
  })();
  deferGate.resolve();
  await Promise.all([serverQuery, draining]);

  const streamHost: Record<string, unknown> = {};
  const queue: ClientDeferredStreamQueue = {
    bootstrap,
    queue: preBufferPatch ? [patches[0]!] : [],
    sink: null,
    push(patch) {
      if (this.sink !== null) {
        this.sink(patch);
      } else {
        this.queue.push(patch);
      }
    },
  };
  streamHost['__FLAMME_STREAM__'] = queue;

  let clientGraphqlCalls = 0;
  const browserClient = createClient({
    fetch: async () => {
      clientGraphqlCalls += 1;
      return { data: {} };
    },
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
  });
  browserClient.cache.registerFragment('EvolutionChain', chainSelection);
  browserClient.hydrate(bootstrap.snapshot);
  browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);
  const flamme = createFlamme({ client: browserClient });

  const host = document.createElement('div');
  host.innerHTML = `<main><h1>${speciesName}</h1><div class="boundary">fallback:loading-chain</div></main>`;
  document.body.append(host);

  let settleQuery: (() => Promise<void>) | undefined;
  const app = createVaporSSRApp(VaporSsrStreamPage, {
    onReady: (settled: () => Promise<void>) => {
      settleQuery = settled;
    },
  });
  app.use(flamme.plugin);
  app.mount(host);
  const immediateDetach = preBufferPatch
    ? attachDeferredStream(browserClient, { target: streamHost })
    : null;

  return {
    patches,
    streamHost,
    queue,
    browserClient,
    host,
    getClientCalls: () => clientGraphqlCalls,
    settle: async () => {
      await settleQuery?.();
      await nextTick();
    },
    cleanup: () => {
      immediateDetach?.();
      app.unmount();
      host.remove();
      flamme.dispose();
      serverClient.dispose();
    },
  };
}

describe('Vue 3.6 Vapor streaming SSR @defer hydration', () => {
  it('hydrates with 0 Vapor warnings, 0 duplicate GraphQL requests, and preserves post-mount Vapor reactivity', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = await setupVaporStreamingSession(
      'Bulbasaur',
      { id: 2, name: 'Ivysaur' },
      false,
    );
    expect(session.patches).toHaveLength(1);
    await session.settle();

    expect(warn).not.toHaveBeenCalled();
    expect(session.getClientCalls()).toBe(0);
    expect(session.host.querySelector('h1')?.textContent).toBe('Bulbasaur');
    expect(session.host.querySelector('.boundary')?.textContent).toBe('fallback:loading-chain');

    const detach = attachDeferredStream(session.browserClient, { target: session.streamHost });
    session.queue.push(session.patches[0]!);
    await nextTick();

    expect(session.host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur');
    expect(session.getClientCalls()).toBe(0);
    expect(warn).not.toHaveBeenCalled();

    session.browserClient.cache.write({
      selection: chainSelection,
      parent: 'Species:1',
      data: {
        __typename: 'Species',
        evolution_chain: [
          { __typename: 'Species', id: 2, name: 'Ivysaur' },
          { __typename: 'Species', id: 3, name: 'Venusaur' },
        ],
      },
      variables: {},
    });
    session.browserClient.flushNow();
    await nextTick();
    expect(session.host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur,Venusaur');
    expect(session.getClientCalls()).toBe(0);

    detach();
    session.cleanup();
  });

  it('catches up cleanly when attachDeferredStream runs synchronously right after app.mount()', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = await setupVaporStreamingSession(
      'Squirtle',
      { id: 8, name: 'Wartortle' },
      true,
    );
    await session.settle();

    expect(warn).not.toHaveBeenCalled();
    expect(session.getClientCalls()).toBe(0);
    expect(session.host.querySelector('h1')?.textContent).toBe('Squirtle');
    expect(session.host.querySelector('.boundary')?.textContent).toBe('ready:Wartortle');

    session.cleanup();
  });
});
