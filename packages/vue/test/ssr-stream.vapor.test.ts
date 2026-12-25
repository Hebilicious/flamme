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

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type SerializedStreamPatch,
  type SubscriptionSelection,
} from '@flamme-graphql/runtime';
import { createFlamme } from '../src/index.js';
import { attachDeferredStream, type ClientDeferredStreamQueue } from '../src/ssr.js';
import VaporSsrStreamPage from './fixtures/VaporSsrStreamPage.vue';

afterEach(() => {
  vi.restoreAllMocks();
});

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
  hash: 'vapor-ssr-page-hash',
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

function gate(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('Vue 3.6 Vapor streaming SSR @defer hydration', () => {
  it('hydrates with 0 Vapor warnings, 0 duplicate GraphQL requests, and preserves post-mount Vapor reactivity', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const firstPayload = gate();
    const deferGate = gate();

    const serverClient = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
        hasNext: true,
        patches: (async function* () {
          await deferGate.promise;
          yield {
            path: ['species'],
            label: 'chain',
            data: {
              __typename: 'Species',
              evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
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

    const serverPatches: SerializedStreamPatch[] = [];
    const draining = (async () => {
      for await (const patch of ssrStream.patches) {
        serverPatches.push(patch);
      }
    })();
    deferGate.resolve();
    await Promise.all([serverQuery, draining]);
    expect(serverPatches).toHaveLength(1);

    const streamHost: Record<string, unknown> = {};
    const queue: ClientDeferredStreamQueue = {
      bootstrap,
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
    streamHost['__FLAMME_STREAM__'] = queue;
    queue.push(serverPatches[0]!);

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
    host.innerHTML =
      '<main><h1>Bulbasaur</h1><div class="boundary">fallback:loading-chain</div></main>';
    document.body.append(host);

    let settleQuery: (() => Promise<void>) | undefined;
    const app = createVaporSSRApp(VaporSsrStreamPage, {
      onReady: (settled: () => Promise<void>) => {
        settleQuery = settled;
      },
    });
    app.use(flamme.plugin);
    app.mount(host);
    await settleQuery?.();
    await nextTick();

    expect(warn).not.toHaveBeenCalled();
    expect(clientGraphqlCalls).toBe(0);
    expect(host.querySelector('h1')?.textContent).toBe('Bulbasaur');
    expect(host.querySelector('.boundary')?.textContent).toBe('fallback:loading-chain');

    const detach = attachDeferredStream(browserClient, { target: streamHost });
    await nextTick();

    expect(host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur');
    expect(clientGraphqlCalls).toBe(0);
    expect(warn).not.toHaveBeenCalled();

    queue.push({
      v: 2,
      records: {
        'Species:3': { __typename: 'Species', id: 3, name: 'Venusaur' },
      },
      links: {
        'Species:1': { evolution_chain: ['Species:2', 'Species:3'] },
      },
      deferred: [
        {
          recordId: 'Species:1',
          label: 'chain',
          path: ['species'],
          status: 'ready',
        },
      ],
      hasNext: false,
    });
    await nextTick();
    expect(host.querySelector('.boundary')?.textContent).toBe('ready:Ivysaur,Venusaur');
    expect(clientGraphqlCalls).toBe(0);

    detach();
    app.unmount();
    host.remove();
    flamme.dispose();
    serverClient.dispose();
  });

  it('catches up cleanly when attachDeferredStream runs synchronously right after app.mount()', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const firstPayload = gate();
    const deferGate = gate();

    const serverClient = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1, name: 'Squirtle' } },
        hasNext: true,
        patches: (async function* () {
          await deferGate.promise;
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
      queue: [patches[0]!],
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
    host.innerHTML =
      '<main><h1>Squirtle</h1><div class="boundary">fallback:loading-chain</div></main>';
    document.body.append(host);

    let settleQuery: (() => Promise<void>) | undefined;
    const app = createVaporSSRApp(VaporSsrStreamPage, {
      onReady: (settled: () => Promise<void>) => {
        settleQuery = settled;
      },
    });
    app.use(flamme.plugin);
    app.mount(host);
    const detach = attachDeferredStream(browserClient, { target: streamHost });
    await settleQuery?.();
    await nextTick();

    expect(warn).not.toHaveBeenCalled();
    expect(clientGraphqlCalls).toBe(0);
    expect(host.querySelector('h1')?.textContent).toBe('Squirtle');
    expect(host.querySelector('.boundary')?.textContent).toBe('ready:Wartortle');

    detach();
    app.unmount();
    host.remove();
    flamme.dispose();
    serverClient.dispose();
  });
});
