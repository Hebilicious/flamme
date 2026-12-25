/**
 * PROTOTYPE (FLM-189) — Vue 3.6 Vapor (`createVaporSSRApp` on a real `<script setup vapor>` SFC)
 * client hydration comparison:
 *
 * - Strategy A (post-hydration patch buffer): 0 Vue Vapor hydration warnings, 0 duplicate client
 *   GraphQL requests, works for both early-buffered and late-arriving streamed `@defer` chunks,
 *   and preserves full Vapor reactivity after hydration.
 * - Strategy B (out-of-order HTML DOM swap): mutating boundary DOM outside Vue Vapor destroys the
 *   Vapor boundary's reactive node linkage on subsequent cache updates.
 *
 * Run via:
 *   pnpm exec vitest run --config prototypes/flm-189-streaming-ssr-defer/vitest.config.ts
 */
import { createVaporSSRApp, nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClient } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';

import VaporStreamingPage from './VaporStreamingPage.vue';
import {
  attachPatchBufferAfterMount,
  createClientPatchBuffer,
  protoChainSelection,
  protoPageArtifact,
  type StreamedPatchChunk,
} from './stream-protocol.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function buildInitialShellSnapshot() {
  const serverClient = createClient({
    fetch: async () => ({ data: {} }),
    keys: { Species: ['id'] },
    defaultKeys: ['id'],
  });
  serverClient.cache.registerFragment('EvolutionChain', protoChainSelection);
  serverClient.cache.write({
    selection: protoPageArtifact.selection,
    data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
    variables: {},
  });
  const snapshot = serverClient.serialize();
  serverClient.dispose();
  return snapshot;
}

describe('FLM-189 Vue 3.6 Vapor hydration strategy evaluation', () => {
  it('Strategy A (post-hydration patch buffer): 0 Vapor hydration warnings, 0 duplicate GraphQL requests, early + late chunks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const snapshot = buildInitialShellSnapshot();
    const buffer = createClientPatchBuffer();
    buffer.bootstrap = {
      snapshot,
      pendingDeferred: [{ recordId: 'Species:1', label: 'chain', path: ['species'] }],
    };

    const earlyChunk: StreamedPatchChunk = {
      kind: 'patch',
      label: 'chain',
      path: ['species'],
      data: {
        evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
      },
      hasNext: false,
    };
    buffer.push(earlyChunk);

    let clientGraphqlCalls = 0;
    const browserClient = createClient({
      fetch: async () => {
        clientGraphqlCalls += 1;
        return { data: {} };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', protoChainSelection);
    browserClient.hydrate(buffer.bootstrap.snapshot);
    browserClient.hydratePendingDeferred(buffer.bootstrap.pendingDeferred);

    const flamme = createFlamme({ client: browserClient });

    const host = document.createElement('div');
    host.innerHTML =
      '<main><h1>Bulbasaur</h1><div class="boundary" data-flm-boundary="chain">fallback:loading-chain</div></main>';
    document.body.append(host);

    let capturedStore: Parameters<typeof attachPatchBufferAfterMount>[2] | undefined;
    const app = createVaporSSRApp(VaporStreamingPage, {
      onReady: (store: Parameters<typeof attachPatchBufferAfterMount>[2]) => {
        capturedStore = store;
      },
    });
    app.use(flamme.plugin);
    app.mount(host);

    expect(warn).not.toHaveBeenCalled();
    expect(clientGraphqlCalls).toBe(0);
    expect(host.querySelector('h1')?.textContent).toBe('Bulbasaur');
    expect(host.querySelector('.boundary')?.textContent).toBe('fallback:loading-chain');

    const detach = attachPatchBufferAfterMount(
      buffer,
      browserClient,
      capturedStore!,
      protoPageArtifact,
      {},
    );
    await nextTick();

    expect(host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur');
    expect(clientGraphqlCalls).toBe(0);
    expect(warn).not.toHaveBeenCalled();

    buffer.push({
      kind: 'patch',
      label: 'chain',
      path: ['species'],
      data: {
        evolution_chain: [
          { __typename: 'Species', id: 2, name: 'Ivysaur' },
          { __typename: 'Species', id: 3, name: 'Venusaur' },
        ],
      },
      hasNext: false,
    });
    await nextTick();
    expect(host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur,Venusaur');
    expect(clientGraphqlCalls).toBe(0);

    detach();
    app.unmount();
    host.remove();
    flamme.dispose();
  });

  it('Strategy B (out-of-order HTML DOM swap): pre-mount swap triggers Vue Vapor hydration mismatch and post-mount swap detaches boundary reactivity', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const snapshot = buildInitialShellSnapshot();
    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', protoChainSelection);
    browserClient.hydrate(snapshot);
    const flamme = createFlamme({ client: browserClient });

    const preSwapHost = document.createElement('div');
    preSwapHost.innerHTML =
      '<main><h1>Bulbasaur</h1><section class="swapped-by-script">swapped-before-hydrate</section></main>';
    document.body.append(preSwapHost);

    const preApp = createVaporSSRApp(VaporStreamingPage);
    preApp.use(flamme.plugin);
    preApp.mount(preSwapHost);

    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).toContain('Hydration');

    preApp.unmount();
    preSwapHost.remove();

    warn.mockClear();
    const postClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    postClient.cache.registerFragment('EvolutionChain', protoChainSelection);
    postClient.hydrate(snapshot);
    const postFlamme = createFlamme({ client: postClient });

    const postSwapHost = document.createElement('div');
    postSwapHost.innerHTML =
      '<main><h1>Bulbasaur</h1><div class="boundary" data-flm-boundary="chain">fallback:loading-chain</div></main>';
    document.body.append(postSwapHost);

    let capturedStore: Parameters<typeof attachPatchBufferAfterMount>[2] | undefined;
    const postApp = createVaporSSRApp(VaporStreamingPage, {
      onReady: (store: Parameters<typeof attachPatchBufferAfterMount>[2]) => {
        capturedStore = store;
      },
    });
    postApp.use(postFlamme.plugin);
    postApp.mount(postSwapHost);
    await capturedStore?.send({ setup: true });
    await nextTick();

    const swapped = document.createElement('section');
    swapped.className = 'swapped-by-script';
    swapped.textContent = 'swapped-static-html';
    postSwapHost.querySelector('[data-flm-boundary="chain"]')!.replaceWith(swapped);

    postClient.cache.write({
      selection: protoPageArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Mega Bulbasaur' } },
      variables: {},
    });
    postClient.cache.subscriptions.flush();
    await nextTick();

    expect(postSwapHost.querySelector('h1')?.textContent).toBe('Mega Bulbasaur');
    expect(postSwapHost.querySelector('.swapped-by-script')?.textContent).toBe(
      'swapped-static-html',
    );
    expect(postSwapHost.querySelector('.boundary')).toBeNull();

    postApp.unmount();
    postSwapHost.remove();
    postFlamme.dispose();
  });
});
