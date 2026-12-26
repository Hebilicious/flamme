/**
 * Runtime streaming SSR `@defer` protocol tests (`Client.createSsrStream` / `Client.applyStreamPatch`).
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  createClient,
  SnapshotLimitExceededError,
  type Artifact,
  type FieldSpec,
  type FragmentReference,
  type SerializedStreamPatch,
  type SubscriptionSelection,
  type TransportFn,
} from '../src/index.js';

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

const STATS_DEFER = {
  label: 'stats',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'SpeciesStats',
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

const statsSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    hp: { type: 'Int', modifiers: 'Int!', keyRaw: 'hp', visible: true },
  },
};

const chainRefetchCompanion: Artifact<'query'> = {
  name: 'EvolutionChain_Refetch_Query',
  kind: 'query',
  hash: 'chain-refetch-hash',
  raw: 'query EvolutionChain_Refetch_Query($id: ID!) { node(id: $id) { ...EvolutionChain } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  refetchTarget: {
    field: 'node',
    argName: 'id',
    argType: 'ID!',
    keyField: 'id',
    targetType: 'Species',
    inlineFragment: true,
  },
  selection: {
    fields: {
      node: {
        type: 'Node',
        modifiers: 'Node',
        keyRaw: 'node(id: $id)',
        visible: true,
        selection: chainSelection,
      },
    },
  },
};

const chainFragment: Artifact<
  'fragment',
  { evolution_chain?: readonly { id: number; name: string }[] }
> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'chain-frag-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: chainSelection,
  refetchArtifact: chainRefetchCompanion,
};

const pageArtifact: Artifact<
  'query',
  { species?: ({ id: number; name: string } & Record<string, unknown>) | null }
> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'species-page-hash',
  raw: 'query SpeciesPage { species { id name ...EvolutionChain @defer(label: "chain") ...SpeciesStats @defer(label: "stats") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  deferred: [CHAIN_DEFER, STATS_DEFER],
  clientDeferredArtifacts: { EvolutionChain: chainRefetchCompanion },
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
            hp: {
              type: 'Int',
              modifiers: 'Int!',
              keyRaw: 'hp',
              visible: false,
              defer: STATS_DEFER,
            },
          },
          fragments: {
            EvolutionChain: { arguments: {}, defer: CHAIN_DEFER },
            SpeciesStats: { arguments: {}, defer: STATS_DEFER },
          },
        },
      },
    },
  },
};

function gate<T = void>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('streaming SSR @defer runtime protocol', () => {
  it('captures initial shell snapshot, streams out-of-order cache deltas, and hydrates browser with 0 duplicate requests', async () => {
    const firstPayload = gate();
    const statsGate = gate();
    const chainGate = gate();

    const serverFetch: TransportFn = async () => ({
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      hasNext: true,
      patches: (async function* () {
        await statsGate.promise;
        yield {
          path: ['species'],
          label: 'stats',
          data: { __typename: 'Species', hp: 45 },
          hasNext: true,
        };
        await chainGate.promise;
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
    });

    const serverClient = createClient({
      fetch: serverFetch,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    serverClient.cache.registerFragment('EvolutionChain', chainSelection);
    serverClient.cache.registerFragment('SpeciesStats', statsSelection);

    const ssrStream = serverClient.createSsrStream();
    expect(ssrStream.state).toBe('buffering');

    const serverQuery = serverClient.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;

    expect(serverClient.readQuery(pageArtifact, {}).deferred).toEqual({
      chain: 'pending',
      stats: 'pending',
    });
    expect(serverClient.readQuery(pageArtifact, {}).hasNext).toBe(true);

    const bootstrap = ssrStream.captureInitial();
    expect(ssrStream.state).toBe('streaming');
    expect(bootstrap.pendingDeferred).toHaveLength(2);
    expect(bootstrap.snapshot.records['Species:1']).toEqual({
      __typename: 'Species',
      id: 1,
      name: 'Bulbasaur',
    });

    const receivedPatches: SerializedStreamPatch[] = [];
    const draining = (async () => {
      for await (const patch of ssrStream.patches) {
        receivedPatches.push(patch);
      }
    })();

    statsGate.resolve();
    chainGate.resolve();
    await Promise.all([serverQuery, draining]);

    expect(ssrStream.state).toBe('closed');
    expect(receivedPatches).toHaveLength(2);
    expect(receivedPatches[0]?.deferred[0]?.label).toBe('stats');
    expect(receivedPatches[0]?.hasNext).toBe(true);
    expect(receivedPatches[1]?.deferred[0]?.label).toBe('chain');
    expect(receivedPatches[1]?.hasNext).toBe(false);
    expect(receivedPatches[0]?.records?.['Species:1']?.['hp']).toBe(45);
    expect(receivedPatches[1]?.records?.['Species:2']?.['name']).toBe('Ivysaur');

    let browserNetworkCalls = 0;
    const browserClient = createClient({
      fetch: async () => {
        browserNetworkCalls += 1;
        return { data: {} };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', chainSelection);
    browserClient.cache.registerFragment('SpeciesStats', statsSelection);
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    const store = browserClient.observe({ artifact: pageArtifact, variables: {} });
    const states: (typeof store.state)[] = [];
    const off = store.subscribe((next) => {
      states.push(next);
    });
    await store.send({ variables: {} });

    expect(browserNetworkCalls).toBe(0);
    expect(store.state.deferred).toEqual({ chain: 'pending', stats: 'pending' });
    expect(store.state.hasNext).toBe(true);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');

    const optimisticLayer = browserClient.cache.createLayer(true);
    browserClient.cache.write({
      selection: pageArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Optimistic Bulba' } },
      variables: {},
      layer: optimisticLayer,
    });

    for (const patch of receivedPatches) {
      browserClient.applyStreamPatch(patch);
    }

    expect(browserNetworkCalls).toBe(0);
    expect(store.state.deferred).toEqual({ chain: 'ready', stats: 'ready' });
    expect(store.state.hasNext).toBe(false);
    expect(store.state.data?.species?.name).toBe('Optimistic Bulba');

    browserClient.cache.clearLayer(optimisticLayer, { resolve: false });
    browserClient.flushNow();
    expect(store.state.data?.species?.name).toBe('Bulbasaur');

    const chainRef: FragmentReference = {
      parent: 'Species:1',
      variables: {},
    };
    expect(browserClient.readFragment(chainFragment, chainRef).data?.evolution_chain).toEqual([
      { id: 2, name: 'Ivysaur' },
    ]);

    off();
    browserClient.dispose();
    serverClient.dispose();
  });

  it('propagates streamed @defer failure and allows targeted FLM-187 retry recovery on the client', async () => {
    const firstPayload = gate();
    const failGate = gate();

    const serverClient = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
        hasNext: true,
        patches: (async function* () {
          await failGate.promise;
          yield {
            path: ['species'],
            label: 'stats',
            data: { __typename: 'Species', hp: 45 },
            hasNext: true,
          };
          yield {
            path: ['species'],
            label: 'chain',
            failed: true,
            errors: [{ message: 'Evolution service down', path: ['species', 'evolution_chain'] }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    serverClient.cache.registerFragment('EvolutionChain', chainSelection);
    serverClient.cache.registerFragment('SpeciesStats', statsSelection);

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
    failGate.resolve();
    await Promise.all([serverQuery, draining]);

    let retryRequests = 0;
    const browserClient = createClient({
      fetch: async () => {
        retryRequests += 1;
        return {
          data: {
            node: {
              __typename: 'Species',
              id: 1,
              evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
            },
          },
        };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', chainSelection);
    browserClient.cache.registerFragment('SpeciesStats', statsSelection);
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    const store = browserClient.observe({ artifact: pageArtifact, variables: {} });
    const off = store.subscribe(() => undefined);
    await store.send({ variables: {} });
    expect(retryRequests).toBe(0);

    for (const patch of patches) {
      browserClient.applyStreamPatch(patch);
    }

    expect(store.state.deferred).toEqual({ chain: 'failed', stats: 'ready' });
    expect(store.state.hasNext).toBe(false);
    expect(store.state.errors?.[0]?.message).toBe('Evolution service down');
    expect(browserClient.canRetryQueryDeferred(pageArtifact, {}, 'chain')).toBe(true);

    await browserClient.retryQueryDeferred(store, pageArtifact, {}, 'chain');
    expect(retryRequests).toBe(1);
    expect(store.state.deferred['chain']).toBe('ready');
    expect(store.state.errors).toBeNull();

    off();
    browserClient.dispose();
    serverClient.dispose();
  });

  it('closes immediately with 0 patches when all @defer targets settle before captureInitial()', async () => {
    const serverClient = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1, name: 'Pikachu' } },
        hasNext: true,
        patches: (async function* () {
          yield {
            path: ['species'],
            label: 'stats',
            data: { __typename: 'Species', hp: 35 },
            hasNext: true,
          };
          yield {
            path: ['species'],
            label: 'chain',
            data: {
              __typename: 'Species',
              evolution_chain: [{ __typename: 'Species', id: 26, name: 'Raichu' }],
            },
            hasNext: false,
          };
        })(),
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    serverClient.cache.registerFragment('EvolutionChain', chainSelection);
    serverClient.cache.registerFragment('SpeciesStats', statsSelection);

    const ssrStream = serverClient.createSsrStream();
    await serverClient.query(pageArtifact, { variables: {} });

    const bootstrap = ssrStream.captureInitial();
    expect(bootstrap.pendingDeferred).toEqual([]);
    expect(ssrStream.state).toBe('closed');

    const patches: SerializedStreamPatch[] = [];
    for await (const patch of ssrStream.patches) {
      patches.push(patch);
    }
    expect(patches).toEqual([]);
    serverClient.dispose();
  });

  it('aborts cleanly on disconnect signal and rejects oversized stream deltas atomically', async () => {
    const firstPayload = gate();
    const parked = gate();
    const disconnect = new AbortController();
    let transportSignal: AbortSignal | undefined;
    let aborts = 0;

    const serverClient = createClient({
      fetch: async (_req, signal) => {
        transportSignal = signal;
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Eevee' } },
          hasNext: true,
          patches: (async function* () {
            await parked.promise;
            yield {
              path: ['species'],
              label: 'stats',
              data: { __typename: 'Species', hp: 55 },
              hasNext: false,
            };
          })(),
        };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    serverClient.cache.registerFragment('EvolutionChain', chainSelection);
    serverClient.cache.registerFragment('SpeciesStats', statsSelection);

    const ssrStream = serverClient.createSsrStream({
      signal: disconnect.signal,
      onAbort: () => {
        aborts += 1;
        serverClient.dispose();
      },
    });
    const req = serverClient.query(pageArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    ssrStream.captureInitial();

    const iter = ssrStream.patches[Symbol.asyncIterator]();
    const nextPromise = iter.next();
    disconnect.abort();

    expect(await nextPromise).toEqual({ value: undefined, done: true });
    expect(ssrStream.state).toBe('closed');
    expect(aborts).toBe(1);
    expect(transportSignal?.aborted).toBe(true);
    parked.resolve();
    await req.catch(() => undefined);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    expect(() =>
      browserClient.applyStreamPatch(
        {
          v: 2,
          records: { 'Species:1': { __typename: 'Species', id: 1, name: 'x'.repeat(200) } },
          deferred: [],
          hasNext: false,
        },
        { limits: { maxStringLength: 10 } },
      ),
    ).toThrow(SnapshotLimitExceededError);
    expect(browserClient.cache.serialize().records['Species:1']).toBeUndefined();
    browserClient.dispose();
  });

  it('preserves newer committed browser writes when a late server @defer patch arrives, aggregates list-indexed occurrences, and resolves concurrent stream reads', async () => {
    const firstPayload = gate();
    const item0Gate = gate();
    const item1Gate = gate();

    const listDefer = {
      label: 'itemStats',
      path: ['team'],
      kind: 'fragment' as const,
      fragment: 'SpeciesStats',
    };
    const teamArtifact: Artifact<'query', { team?: readonly { id: number; name: string }[] }> = {
      name: 'TeamPage',
      kind: 'query',
      hash: 'team-page-hash',
      raw: 'query TeamPage { team { id name ...SpeciesStats @defer(label: "itemStats") } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: [listDefer],
      selection: {
        fields: {
          __typename: TYPENAME,
          team: {
            type: 'Species',
            modifiers: '[Species!]!',
            keyRaw: 'team',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                hp: {
                  type: 'Int',
                  modifiers: 'Int!',
                  keyRaw: 'hp',
                  visible: false,
                  defer: listDefer,
                },
              },
              fragments: { SpeciesStats: { arguments: {}, defer: listDefer } },
            },
          },
        },
      },
    };

    const serverClient = createClient({
      fetch: async () => ({
        data: {
          team: [
            { __typename: 'Species', id: 1, name: 'Bulbasaur' },
            { __typename: 'Species', id: 2, name: 'Charmander' },
          ],
        },
        hasNext: true,
        patches: (async function* () {
          await item0Gate.promise;
          yield {
            path: ['team', 0],
            label: 'itemStats',
            data: { __typename: 'Species', hp: 45 },
            hasNext: true,
          };
          await item1Gate.promise;
          yield {
            path: ['team', 1],
            label: 'itemStats',
            data: { __typename: 'Species', hp: 39 },
            hasNext: false,
          };
        })(),
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    serverClient.cache.registerFragment('SpeciesStats', statsSelection);

    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(teamArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    expect(serverClient.readQuery(teamArtifact, {}).deferred).toEqual({ itemStats: 'pending' });

    const bootstrap = ssrStream.captureInitial();
    expect(bootstrap.pendingDeferred).toHaveLength(2);

    const iter = ssrStream.patches[Symbol.asyncIterator]();
    const read1 = iter.next();
    const read2 = iter.next();
    item0Gate.resolve();
    item1Gate.resolve();
    const [firstResult, secondResult] = await Promise.all([read1, read2]);
    await serverQuery;

    if (firstResult.done === true || secondResult.done === true) {
      throw new Error('expected two streamed patches');
    }
    expect(firstResult.value.records?.['Species:1']).toEqual({ hp: 45 });

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('SpeciesStats', statsSelection);
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    expect(browserClient.readQuery(teamArtifact, {}).deferred).toEqual({ itemStats: 'pending' });

    browserClient.cache.write({
      selection: teamArtifact.selection,
      data: {
        team: [
          { __typename: 'Species', id: 1, name: 'User Renamed' },
          { __typename: 'Species', id: 2, name: 'Charmander' },
        ],
      },
      variables: {},
    });

    browserClient.applyStreamPatch({
      ...firstResult.value,
      records: {
        'Species:1': { __typename: 'Species', id: 1, name: 'Stale SSR Name', hp: 45 },
      },
    });
    expect(browserClient.readQuery(teamArtifact, {}).deferred).toEqual({ itemStats: 'pending' });
    expect(browserClient.cache.serialize().records['Species:1']?.['name']).toBe('User Renamed');
    expect(browserClient.cache.serialize().records['Species:1']?.['hp']).toBe(45);

    browserClient.applyStreamPatch(secondResult.value);
    expect(browserClient.readQuery(teamArtifact, {}).deferred).toEqual({ itemStats: 'ready' });
    expect(browserClient.readQuery(teamArtifact, {}).hasNext).toBe(false);

    browserClient.dispose();
    serverClient.dispose();
  });

  it('exposes immediate fields when a compiler scalarKeys selection contains an active inline @defer field', () => {
    const inlineDefer = {
      label: 'details',
      path: ['product'],
      kind: 'fragment' as const,
    };
    const productArtifact: Artifact<
      'query',
      { product: { id: number; name: string; description?: string } | null }
    > = {
      name: 'DeferredProduct',
      kind: 'query',
      hash: 'deferred-product-hash',
      raw: 'query DeferredProduct { product { id name ... @defer(label: "details") { description } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      partial: false,
      deferred: [inlineDefer],
      selection: {
        fields: {
          product: {
            type: 'Product',
            modifiers: 'Product',
            keyRaw: 'product',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                description: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'description',
                  visible: true,
                  defer: inlineDefer,
                },
              },
              scalarKeys: ['__typename', 'id', 'name', 'description'],
            },
          },
        },
      },
    };

    const client = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.write({
      selection: productArtifact.selection,
      data: { product: { __typename: 'Product', id: 5, name: 'Ruler' } },
      variables: {},
    });
    client.hydratePendingDeferred([{ recordId: 'Product:5', label: 'details', path: ['product'] }]);

    const read = client.readQuery(productArtifact, {});
    expect(read.data).toEqual({ product: { id: 5, name: 'Ruler' } });
    expect(read.partial).toBe(false);
    expect(read.deferred).toEqual({ details: 'pending' });
    expect(read.hasNext).toBe(true);
    client.dispose();
  });

  it('clears streamed errors on retry when source label and wire label differ while preserving sibling errors', async () => {
    const browserClient = createClient({
      fetch: async () => ({
        data: {
          node: {
            __typename: 'Species',
            id: 1,
            evolution_chain: [{ __typename: 'Species', id: 26, name: 'Raichu' }],
          },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', chainSelection);
    browserClient.cache.registerFragment('SpeciesStats', statsSelection);
    browserClient.cache.write({
      selection: pageArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Pikachu' } },
      variables: {},
    });
    browserClient.hydratePendingDeferred([
      {
        recordId: 'Species:1',
        label: 'stats',
        wireLabel: 'SpeciesPage__stats',
        path: ['species'],
      },
      {
        recordId: 'Species:1',
        label: 'chain',
        wireLabel: 'SpeciesPage__chain',
        path: ['species'],
      },
    ]);

    const store = browserClient.observe({ artifact: pageArtifact, variables: {} });
    const off = store.subscribe(() => undefined);
    await store.send({ variables: {} });

    browserClient.applyStreamPatch({
      v: 2,
      deferred: [
        {
          recordId: 'Species:1',
          label: 'stats',
          wireLabel: 'SpeciesPage__stats',
          path: ['species'],
          status: 'failed',
          errors: [{ message: 'stats timed out' }],
        },
        {
          recordId: 'Species:1',
          label: 'chain',
          wireLabel: 'SpeciesPage__chain',
          path: ['species'],
          status: 'failed',
          errors: [{ message: 'chain timed out' }],
        },
      ],
      hasNext: false,
    });
    expect(store.state.errors?.map((error) => error.message)).toEqual([
      'chain timed out',
      'stats timed out',
    ]);

    await browserClient.retryQueryDeferred(store, pageArtifact, {}, 'chain');
    expect(store.state.deferred['chain']).toBe('ready');
    expect(store.state.deferred['stats']).toBe('failed');
    expect(store.state.errors?.map((error) => error.message)).toEqual(['stats timed out']);

    off();
    browserClient.dispose();
  });

  it('scopes streamed retry updates to targeted records and preserves failed status when fields stay missing with 0 errors', async () => {
    const paramArtifact: Artifact<
      'query',
      { species?: { id: number; name: string } | null },
      { id: number }
    > = {
      name: 'SpeciesByIdPage',
      kind: 'query',
      hash: 'species-by-id-hash',
      raw: 'query SpeciesByIdPage($id: Int!) { species(id: $id) { id name ...EvolutionChain @defer(label: "chain") } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: pageArtifact.deferred!,
      clientDeferredArtifacts: pageArtifact.clientDeferredArtifacts!,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            ...pageArtifact.selection.fields!['species']!,
            keyRaw: 'species(id: $id)',
          },
        },
      },
      input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
    };

    let mode: 'empty' | 'complete' = 'empty';
    const browserClient = createClient({
      fetch: async () =>
        mode === 'empty'
          ? { data: { node: { __typename: 'Species', id: 1 } } }
          : {
              data: {
                node: {
                  __typename: 'Species',
                  id: 1,
                  evolution_chain: [{ __typename: 'Species', id: 26, name: 'Raichu' }],
                },
              },
            },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.cache.registerFragment('EvolutionChain', chainSelection);
    browserClient.cache.registerFragment('SpeciesStats', statsSelection);
    browserClient.cache.write({
      selection: paramArtifact.selection,
      data: { species: { __typename: 'Species', id: 1, name: 'Pikachu' } },
      variables: { id: 1 },
    });
    browserClient.cache.write({
      selection: paramArtifact.selection,
      data: { species: { __typename: 'Species', id: 2, name: 'Eevee' } },
      variables: { id: 2 },
    });
    browserClient.hydratePendingDeferred([
      { recordId: 'Species:1', label: 'chain', path: ['species'] },
      { recordId: 'Species:2', label: 'chain', path: ['species'] },
    ]);

    const store1 = browserClient.observe({ artifact: paramArtifact, variables: { id: 1 } });
    const off1 = store1.subscribe(() => undefined);
    await store1.send({ variables: { id: 1 } });

    browserClient.applyStreamPatch({
      v: 2,
      deferred: [
        {
          recordId: 'Species:1',
          label: 'chain',
          path: ['species'],
          status: 'failed',
          errors: [{ message: 'species 1 failed' }],
        },
        {
          recordId: 'Species:1',
          label: 'chain',
          ownerFragment: 'EvolutionChain',
          path: ['species'],
          status: 'failed',
          errors: [{ message: 'fragment owner failed' }],
        },
        {
          recordId: 'Species:2',
          label: 'chain',
          path: ['species'],
          status: 'failed',
          errors: [{ message: 'species 2 failed' }],
        },
      ],
      hasNext: false,
    });

    await browserClient.retryQueryDeferred(store1, paramArtifact, { id: 1 }, 'chain');
    expect(store1.state.deferred['chain']).toBe('failed');
    expect(browserClient.readQuery(paramArtifact, { id: 1 }).deferred['chain']).toBe('failed');
    expect(browserClient.readQuery(paramArtifact, { id: 2 }).deferred['chain']).toBe('failed');

    mode = 'complete';
    await browserClient.retryQueryDeferred(store1, paramArtifact, { id: 1 }, 'chain');
    expect(store1.state.deferred['chain']).toBe('ready');
    expect(browserClient.readQuery(paramArtifact, { id: 1 }).deferred['chain']).toBe('ready');
    expect(browserClient.readQuery(paramArtifact, { id: 2 }).deferred['chain']).toBe('failed');
    expect(
      browserClient.readQuery(paramArtifact, { id: 2 }).errors?.map((error) => error.message),
    ).toEqual(['species 2 failed']);

    const fragmentOwnerArtifact: Artifact<'fragment'> = {
      name: 'EvolutionChain',
      kind: 'fragment',
      hash: 'evo-owner-hash',
      raw: 'fragment EvolutionChain on Species { id }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      deferred: [{ label: 'chain', path: [], kind: 'fragment', ownerFragment: 'EvolutionChain' }],
      selection: {
        fields: { __typename: TYPENAME, id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id' } },
      },
    };
    const ownerDeferred = browserClient.fragmentDeferredState(fragmentOwnerArtifact, {
      parent: 'Species:1',
      variables: {},
      deferredOccurrence: { requestId: 0, path: ['species'] },
    });
    expect(ownerDeferred.deferred['chain']).toBe('failed');
    expect(ownerDeferred.errors?.map((error) => error.message)).toEqual(['fragment owner failed']);

    off1();
    browserClient.dispose();
  });
});

describe('streaming SSR @stream list protocol', () => {
  const productsStreamSpec = {
    label: 'items',
    path: ['products'],
    kind: 'list' as const,
    initialCount: 1,
  };

  const streamedProductsArtifact: Artifact<
    'query',
    { readonly products: readonly { readonly id: number; readonly name: string }[] }
  > = {
    name: 'StreamedProducts',
    kind: 'query',
    hash: 'streamed-products-hash',
    raw: 'query StreamedProducts($category: Int!) { products(category: $category) @stream(initialCount: 1, label: "items") { id name } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
    deferred: [productsStreamSpec],
    selection: {
      fields: {
        products: {
          type: 'Product',
          modifiers: '[Product!]!',
          keyRaw: 'products(category: $category)',
          visible: true,
          defer: productsStreamSpec,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
        },
      },
    },
  };

  it('serializes initialCount items in the initial SSR snapshot, streams subsequent chunks incrementally, and preserves optimistic layers with 0 browser refetches', async () => {
    const firstPayload = gate();
    const chunk1Gate = gate();
    const chunk2Gate = gate();

    const serverClient = createClient({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await chunk1Gate.promise;
          yield {
            path: ['products', 1],
            label: 'items',
            items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
            hasNext: true,
          };
          await chunk2Gate.promise;
          yield {
            path: ['products', 2],
            label: 'items',
            items: [{ __typename: 'Product', id: 3, name: 'Chair' }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });

    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;

    const bootstrap = ssrStream.captureInitial();
    expect(ssrStream.state).toBe('streaming');
    expect(bootstrap.snapshot.records['Product:1']).toEqual({
      __typename: 'Product',
      id: 1,
      name: 'Lamp',
    });
    expect(bootstrap.snapshot.links['_ROOT_']?.['products(category: 1)']).toEqual(['Product:1']);
    expect(bootstrap.pendingDeferred).toEqual([
      {
        recordId: '_ROOT_',
        label: 'items',
        path: ['products'],
        kind: 'list',
        fieldKey: 'products(category: 1)',
        initialCount: 1,
      },
    ]);

    const iterator = ssrStream.patches[Symbol.asyncIterator]();

    chunk1Gate.resolve();
    const firstPatchResult = await iterator.next();
    expect(firstPatchResult.done).toBe(false);
    const firstPatch = firstPatchResult.value;
    expect(firstPatch.hasNext).toBe(true);
    expect(firstPatch.streamItems).toEqual([
      {
        recordId: '_ROOT_',
        fieldKey: 'products(category: 1)',
        path: ['products'],
        label: 'items',
        index: 1,
        storage: 'links',
        items: ['Product:2'],
        done: false,
      },
    ]);
    expect(firstPatch.records?.['Product:2']?.['name']).toBe('Desk');
    expect(firstPatch.links?.['_ROOT_']?.['products(category: 1)']).toBeUndefined();

    chunk2Gate.resolve();
    const secondPatchResult = await iterator.next();
    const endResult = await iterator.next();
    await serverQuery;
    expect(ssrStream.state).toBe('closed');
    expect(secondPatchResult.done).toBe(false);
    expect(endResult.done).toBe(true);
    const patches: SerializedStreamPatch[] = [firstPatch, secondPatchResult.value];
    expect(patches[1]?.hasNext).toBe(false);
    expect(patches[1]?.streamItems?.[0]).toMatchObject({
      index: 2,
      items: ['Product:3'],
      done: true,
    });
    expect(patches[1]?.deferred[0]).toMatchObject({ label: 'items', status: 'ready' });

    let browserNetworkCalls = 0;
    const browserClient = createClient({
      fetch: async () => {
        browserNetworkCalls += 1;
        return { data: {} };
      },
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    const store = browserClient.observe({
      artifact: streamedProductsArtifact,
      variables: { category: 1 },
    });
    const off = store.subscribe(() => undefined);
    await store.send({ variables: { category: 1 } });

    expect(browserNetworkCalls).toBe(0);
    expect(store.state.data?.products).toEqual([{ id: 1, name: 'Lamp' }]);
    expect(store.state.deferred).toEqual({ items: 'pending' });
    expect(store.state.hasNext).toBe(true);

    const optimisticLayer = browserClient.cache.createLayer(true);
    browserClient.cache.write({
      selection: streamedProductsArtifact.selection,
      data: { products: [{ __typename: 'Product', id: 1, name: 'Optimistic Lamp' }] },
      variables: { category: 1 },
      layer: optimisticLayer,
    });

    browserClient.applyStreamPatch(patches[0]!);
    expect(store.state.deferred).toEqual({ items: 'pending' });
    expect(store.state.hasNext).toBe(true);
    expect(
      browserClient.cache.storage.getLink(
        '_ROOT_',
        'products(category: 1)',
        browserClient.cache.storage.baseLayer(),
      ),
    ).toEqual(['Product:1', 'Product:2']);

    browserClient.applyStreamPatch(patches[1]!);
    expect(browserNetworkCalls).toBe(0);
    expect(store.state.deferred).toEqual({ items: 'ready' });
    expect(store.state.hasNext).toBe(false);
    expect(store.state.data?.products).toEqual([{ id: 1, name: 'Optimistic Lamp' }]);

    browserClient.cache.clearLayer(optimisticLayer, { resolve: false });
    browserClient.flushNow();
    expect(store.state.data?.products).toEqual([
      { id: 1, name: 'Lamp' },
      { id: 2, name: 'Desk' },
      { id: 3, name: 'Chair' },
    ]);

    off();
    browserClient.dispose();
    serverClient.dispose();
  });

  it('streams scalar lists with initialCount: 0, finishes cleanly on terminal hasNext: false, and never clobbers committed browser list writes', async () => {
    const tagsSpec = {
      label: 'tags',
      path: ['tags'],
      kind: 'list' as const,
      initialCount: 0,
    };
    const tagsArtifact: Artifact<'query', { readonly tags: readonly string[] }> = {
      name: 'StreamedTags',
      kind: 'query',
      hash: 'streamed-tags-hash',
      raw: 'query StreamedTags { tags @stream(initialCount: 0, label: "tags") }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: [tagsSpec],
      selection: {
        fields: {
          tags: {
            type: 'String',
            modifiers: '[String!]!',
            keyRaw: 'tags',
            visible: true,
            defer: tagsSpec,
          },
        },
      },
    };

    const firstPayload = gate();
    const chunkGate = gate();
    const endGate = gate();
    const serverClient = createClient({
      fetch: async () => ({
        data: { tags: [] },
        hasNext: true,
        patches: (async function* () {
          await chunkGate.promise;
          yield { path: ['tags', 0], label: 'tags', items: ['alpha', 'beta'], hasNext: true };
          await endGate.promise;
          yield { path: [], terminal: true, hasNext: false };
        })(),
      }),
    });

    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(tagsArtifact, {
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

    chunkGate.resolve();
    endGate.resolve();
    await Promise.all([serverQuery, draining]);

    expect(patches).toHaveLength(2);
    expect(patches[0]?.streamItems?.[0]).toMatchObject({
      storage: 'values',
      index: 0,
      items: ['alpha', 'beta'],
      done: false,
    });
    expect(patches[1]?.deferred[0]).toMatchObject({ label: 'tags', status: 'ready' });
    expect(patches[1]?.hasNext).toBe(false);

    const browserClient = createClient({ fetch: async () => ({ data: {} }) });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    browserClient.cache.write({
      selection: tagsArtifact.selection,
      data: { tags: ['browser-override'] },
      variables: {},
    });

    for (const patch of patches) {
      browserClient.applyStreamPatch(patch);
    }
    expect(browserClient.readQuery(tagsArtifact, {}).data).toEqual({ tags: ['browser-override'] });
    expect(browserClient.readQuery(tagsArtifact, {}).deferred).toEqual({ tags: 'ready' });
    expect(browserClient.readQuery(tagsArtifact, {}).hasNext).toBe(false);

    browserClient.dispose();
    serverClient.dispose();
  });

  it('propagates @stream chunk errors and supports AbortSignal cancellation', async () => {
    const firstPayload = gate();
    const failGate = gate();
    const serverClient = createClient({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await failGate.promise;
          yield {
            path: ['products'],
            label: 'items',
            failed: true,
            errors: [{ message: 'stream failed' }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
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
    failGate.resolve();
    await Promise.all([serverQuery, draining]);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);
    for (const patch of patches) {
      browserClient.applyStreamPatch(patch);
    }
    const result = browserClient.readQuery(streamedProductsArtifact, { category: 1 });
    expect(result.deferred).toEqual({ items: 'failed' });
    expect(result.hasNext).toBe(false);
    expect(result.errors?.map((err) => err.message)).toEqual(['stream failed']);
    browserClient.dispose();
    serverClient.dispose();

    const abortFirst = gate();
    const parked = gate();
    const abortController = new AbortController();
    let abortedCount = 0;
    const cancelClient = createClient({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await parked.promise;
          yield { path: ['products', 1], label: 'items', items: [], hasNext: false };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    const cancelStream = cancelClient.createSsrStream({
      signal: abortController.signal,
      onAbort: () => {
        abortedCount += 1;
        cancelClient.dispose();
      },
    });
    const pendingQuery = cancelClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
      onFirstPayload: () => abortFirst.resolve(),
    });
    await abortFirst.promise;
    cancelStream.captureInitial();
    expect(cancelStream.state).toBe('streaming');

    abortController.abort();
    expect(cancelStream.state).toBe('closed');
    expect(abortedCount).toBe(1);
    parked.resolve();
    await pendingQuery.catch(() => undefined);
  });

  it('revokes SSR stream write authority permanently after a committed browser list edit across multiple trailing chunks', async () => {
    const firstPayload = gate();
    const chunk1Gate = gate();
    const chunk2Gate = gate();
    const serverClient = createClient({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await chunk1Gate.promise;
          yield {
            path: ['products', 1],
            label: 'items',
            items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
            hasNext: true,
          };
          await chunk2Gate.promise;
          yield {
            path: ['products', 2],
            label: 'items',
            items: [{ __typename: 'Product', id: 3, name: 'Chair' }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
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
    chunk1Gate.resolve();
    chunk2Gate.resolve();
    await Promise.all([serverQuery, draining]);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    browserClient.cache.write({
      selection: streamedProductsArtifact.selection,
      data: { products: [{ __typename: 'Product', id: 99, name: 'Browser' }] },
      variables: { category: 1 },
    });

    for (const patch of patches) {
      browserClient.applyStreamPatch(patch);
    }

    expect(browserClient.readQuery(streamedProductsArtifact, { category: 1 })).toMatchObject({
      data: { products: [{ id: 99, name: 'Browser' }] },
      deferred: { items: 'ready' },
      hasNext: false,
    });

    browserClient.dispose();
    serverClient.dispose();

    const revertFirst = gate();
    const revertChunk = gate();
    const revertServer = createClient({
      fetch: async () => ({
        data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
        hasNext: true,
        patches: (async function* () {
          await revertChunk.promise;
          yield {
            path: ['products', 1],
            label: 'items',
            items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    const revertStream = revertServer.createSsrStream();
    const revertQuery = revertServer.query(streamedProductsArtifact, {
      variables: { category: 1 },
      onFirstPayload: () => revertFirst.resolve(),
    });
    await revertFirst.promise;
    const revertBootstrap = revertStream.captureInitial();

    const revertPatches: SerializedStreamPatch[] = [];
    const revertDraining = (async () => {
      for await (const patch of revertStream.patches) {
        revertPatches.push(patch);
      }
    })();
    revertChunk.resolve();
    await Promise.all([revertQuery, revertDraining]);

    const revertBrowser = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    revertBrowser.hydrate(revertBootstrap.snapshot);
    revertBrowser.hydratePendingDeferred(revertBootstrap.pendingDeferred);

    revertBrowser.cache.write({
      selection: streamedProductsArtifact.selection,
      data: { products: [{ __typename: 'Product', id: 99, name: 'Browser' }] },
      variables: { category: 1 },
    });
    revertBrowser.cache.write({
      selection: streamedProductsArtifact.selection,
      data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
      variables: { category: 1 },
    });

    for (const patch of revertPatches) {
      revertBrowser.applyStreamPatch(patch);
    }
    expect(revertBrowser.readQuery(streamedProductsArtifact, { category: 1 })).toMatchObject({
      data: { products: [{ id: 1, name: 'Lamp' }] },
      deferred: { items: 'ready' },
      hasNext: false,
    });

    revertBrowser.dispose();
    revertServer.dispose();
  });

  it('preserves SSR list ownership invariants across arbitrary interleaved chunk, edit, optimistic, and settlement sequences', () => {
    const tagsSpec = {
      label: 'tags',
      path: ['tags'],
      kind: 'list' as const,
      initialCount: 1,
    };
    const tagsArtifact: Artifact<'query', { readonly tags: readonly string[] | null }> = {
      name: 'PropStreamTags',
      kind: 'query',
      hash: 'prop-stream-tags-hash',
      raw: 'query PropStreamTags { tags @stream(initialCount: 0, label: "tags") }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: [tagsSpec],
      selection: {
        fields: {
          tags: {
            type: 'String',
            modifiers: '[String!]',
            nullable: true,
            keyRaw: 'tags',
            visible: true,
            defer: tagsSpec,
          },
        },
      },
    };

    type Step =
      | { readonly kind: 'chunk'; readonly items: readonly string[] }
      | { readonly kind: 'browserEdit'; readonly items: readonly string[] | null }
      | { readonly kind: 'optimisticWrite'; readonly items: readonly string[] }
      | { readonly kind: 'optimisticClear' }
      | { readonly kind: 'settle'; readonly status: 'ready' | 'failed' };

    const stepArb: fc.Arbitrary<Step> = fc.oneof(
      fc.record({
        kind: fc.constant('chunk' as const),
        items: fc.array(fc.constantFrom('s1', 's2', 's3'), { minLength: 1, maxLength: 2 }),
      }),
      fc.record({
        kind: fc.constant('browserEdit' as const),
        items: fc.oneof(
          fc.constant(null),
          fc.array(fc.constantFrom('s0', 's1', 'b1', 'b2'), { minLength: 0, maxLength: 2 }),
        ),
      }),
      fc.record({
        kind: fc.constant('optimisticWrite' as const),
        items: fc.array(fc.constantFrom('o1', 'o2'), { minLength: 1, maxLength: 2 }),
      }),
      fc.constant({ kind: 'optimisticClear' as const }),
      fc.record({
        kind: fc.constant('settle' as const),
        status: fc.constantFrom('ready' as const, 'failed' as const),
      }),
    );

    fc.assert(
      fc.property(
        fc.constantFrom<readonly string[]>([], ['s0']),
        fc.array(stepArb, { minLength: 1, maxLength: 12 }),
        (initial, steps) => {
          const browserClient = createClient({ fetch: async () => ({ data: {} }) });
          browserClient.cache.write({
            selection: tagsArtifact.selection,
            data: { tags: initial },
            variables: {},
          });
          browserClient.hydratePendingDeferred([
            {
              recordId: '_ROOT_',
              label: 'tags',
              path: ['tags'],
              kind: 'list',
              fieldKey: 'tags',
              initialCount: initial.length,
            },
          ]);

          let expectedBase: readonly string[] | null = [...initial];
          let ssrIndex = initial.length;
          let browserOwned = false;
          let settled = false;
          let optimisticLayer: ReturnType<typeof browserClient.cache.createLayer> | null = null;

          for (const step of steps) {
            if (settled) {
              break;
            }
            if (step.kind === 'browserEdit') {
              browserClient.cache.write({
                selection: tagsArtifact.selection,
                data: { tags: step.items },
                variables: {},
              });
              if (JSON.stringify(step.items) !== JSON.stringify(expectedBase)) {
                browserOwned = true;
              }
              expectedBase = step.items === null ? null : [...step.items];
            } else if (step.kind === 'optimisticWrite') {
              if (optimisticLayer !== null) {
                browserClient.cache.clearLayer(optimisticLayer, { resolve: false });
              }
              optimisticLayer = browserClient.cache.createLayer(true);
              browserClient.cache.write({
                selection: tagsArtifact.selection,
                data: { tags: step.items },
                variables: {},
                layer: optimisticLayer,
              });
            } else if (step.kind === 'optimisticClear') {
              if (optimisticLayer !== null) {
                browserClient.cache.clearLayer(optimisticLayer, { resolve: false });
                optimisticLayer = null;
              }
            } else if (step.kind === 'chunk') {
              browserClient.applyStreamPatch({
                v: 2,
                deferred: [],
                streamItems: [
                  {
                    recordId: '_ROOT_',
                    fieldKey: 'tags',
                    path: ['tags'],
                    label: 'tags',
                    index: ssrIndex,
                    storage: 'values',
                    items: step.items,
                    done: false,
                  },
                ],
                hasNext: true,
              });
              if (!browserOwned && expectedBase !== null) {
                expectedBase = [...expectedBase, ...step.items];
              }
              ssrIndex += step.items.length;
            } else {
              browserClient.applyStreamPatch({
                v: 2,
                deferred: [
                  {
                    recordId: '_ROOT_',
                    label: 'tags',
                    path: ['tags'],
                    fieldKey: 'tags',
                    status: step.status,
                  },
                ],
                hasNext: false,
              });
              settled = true;
            }

            const baseValue = browserClient.cache.storage.resolve(
              '_ROOT_',
              'tags',
              browserClient.cache.storage.baseLayer(),
            ).value;
            expect(baseValue).toEqual(expectedBase);
          }

          if (optimisticLayer !== null) {
            browserClient.cache.clearLayer(optimisticLayer, { resolve: false });
          }
          expect(browserClient.readQuery(tagsArtifact, {}).data?.tags).toEqual(expectedBase);
          browserClient.dispose();
        },
      ),
      { numRuns: 80 },
    );

    const nullBrowser = createClient({ fetch: async () => ({ data: {} }) });
    nullBrowser.cache.write({
      selection: tagsArtifact.selection,
      data: { tags: [] },
      variables: {},
    });
    nullBrowser.hydratePendingDeferred([
      {
        recordId: '_ROOT_',
        label: 'tags',
        path: ['tags'],
        kind: 'list',
        fieldKey: 'tags',
        initialCount: 0,
      },
    ]);
    nullBrowser.cache.write({
      selection: tagsArtifact.selection,
      data: { tags: null },
      variables: {},
    });
    nullBrowser.applyStreamPatch({
      v: 2,
      deferred: [
        { recordId: '_ROOT_', label: 'tags', path: ['tags'], fieldKey: 'tags', status: 'ready' },
      ],
      streamItems: [
        {
          recordId: '_ROOT_',
          fieldKey: 'tags',
          path: ['tags'],
          label: 'tags',
          index: 0,
          storage: 'values',
          items: ['s1'],
          done: true,
        },
      ],
      hasNext: false,
    });
    expect(nullBrowser.readQuery(tagsArtifact, {}).data?.tags).toBeNull();
    nullBrowser.dispose();
  });

  it('keeps concurrent parameterized @stream queries isolated across hydration and settlement', async () => {
    const firstA = gate();
    const firstB = gate();
    const chunkA = gate();
    const chunkB = gate();
    const serverClient = createClient({
      fetch: async (request) => {
        const category = Number(request.variables['category']);
        if (category === 1) {
          return {
            data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
            hasNext: true,
            patches: (async function* () {
              await chunkA.promise;
              yield {
                path: ['products', 1],
                label: 'items',
                items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
                hasNext: false,
              };
            })(),
          };
        }
        return {
          data: { products: [{ __typename: 'Product', id: 10, name: 'Kettle' }] },
          hasNext: true,
          patches: (async function* () {
            await chunkB.promise;
            yield {
              path: ['products', 1],
              label: 'items',
              items: [{ __typename: 'Product', id: 11, name: 'Whisk' }],
              hasNext: false,
            };
          })(),
        };
      },
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });

    const ssrStream = serverClient.createSsrStream();
    const queryA = serverClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
      onFirstPayload: () => firstA.resolve(),
    });
    const queryB = serverClient.query(streamedProductsArtifact, {
      variables: { category: 2 },
      onFirstPayload: () => firstB.resolve(),
    });
    await Promise.all([firstA.promise, firstB.promise]);
    const bootstrap = ssrStream.captureInitial();

    expect(bootstrap.pendingDeferred).toHaveLength(2);
    expect(
      bootstrap.pendingDeferred
        .map((entry) => entry.fieldKey ?? '')
        .toSorted((left, right) => left.localeCompare(right)),
    ).toEqual(['products(category: 1)', 'products(category: 2)']);

    const iterator = ssrStream.patches[Symbol.asyncIterator]();
    chunkA.resolve();
    const patchA = await iterator.next();
    expect(patchA.done).toBe(false);
    expect(patchA.value.hasNext).toBe(true);
    expect(patchA.value.deferred).toMatchObject([
      { fieldKey: 'products(category: 1)', label: 'items', status: 'ready' },
    ]);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    expect(browserClient.readQuery(streamedProductsArtifact, { category: 1 }).deferred).toEqual({
      items: 'pending',
    });
    expect(browserClient.readQuery(streamedProductsArtifact, { category: 2 }).deferred).toEqual({
      items: 'pending',
    });

    browserClient.applyStreamPatch(patchA.value);
    expect(browserClient.readQuery(streamedProductsArtifact, { category: 1 })).toMatchObject({
      data: {
        products: [
          { id: 1, name: 'Lamp' },
          { id: 2, name: 'Desk' },
        ],
      },
      deferred: { items: 'ready' },
      hasNext: false,
    });
    expect(browserClient.readQuery(streamedProductsArtifact, { category: 2 })).toMatchObject({
      data: { products: [{ id: 10, name: 'Kettle' }] },
      deferred: { items: 'pending' },
      hasNext: true,
    });

    chunkB.resolve();
    const patchB = await iterator.next();
    const finished = await iterator.next();
    await Promise.all([queryA, queryB]);
    expect(patchB.done).toBe(false);
    expect(patchB.value.hasNext).toBe(false);
    expect(finished.done).toBe(true);

    browserClient.applyStreamPatch(patchB.value);
    expect(browserClient.readQuery(streamedProductsArtifact, { category: 2 })).toMatchObject({
      data: {
        products: [
          { id: 10, name: 'Kettle' },
          { id: 11, name: 'Whisk' },
        ],
      },
      deferred: { items: 'ready' },
      hasNext: false,
    });

    browserClient.dispose();
    serverClient.dispose();
  });

  it('streams nested @stream lists introduced by a @defer patch without losing chunks or closing early', async () => {
    const detailsSpec = {
      label: 'details',
      path: ['category'],
      kind: 'fragment' as const,
    };
    const nestedItemsSpec = {
      label: 'items',
      path: ['category', 'products'],
      kind: 'list' as const,
      initialCount: 1,
    };
    const nestedArtifact: Artifact<
      'query',
      {
        readonly category: {
          readonly id: number;
          readonly products?: readonly { readonly id: number; readonly name: string }[];
        };
      }
    > = {
      name: 'DeferredCategoryWithStreamedProducts',
      kind: 'query',
      hash: 'deferred-nested-stream-hash',
      raw: 'query DeferredCategoryWithStreamedProducts { category { id ... @defer(label: "details") { products @stream(initialCount: 1, label: "items") { id name } } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      deferred: [detailsSpec, nestedItemsSpec],
      selection: {
        fields: {
          category: {
            type: 'Category',
            modifiers: 'Category!',
            keyRaw: 'category',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                products: {
                  type: 'Product',
                  modifiers: '[Product!]!',
                  keyRaw: 'products',
                  visible: true,
                  defer: detailsSpec,
                  selection: {
                    fields: {
                      __typename: TYPENAME,
                      id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const firstPayload = gate();
    const deferGate = gate();
    const streamGate = gate();
    const serverClient = createClient({
      fetch: async () => ({
        data: { category: { __typename: 'Category', id: 1 } },
        hasNext: true,
        patches: (async function* () {
          await deferGate.promise;
          yield {
            path: ['category'],
            label: 'details',
            data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
            hasNext: true,
          };
          await streamGate.promise;
          yield {
            path: ['category', 'products', 1],
            label: 'items',
            items: [{ __typename: 'Product', id: 2, name: 'Desk' }],
            hasNext: false,
          };
        })(),
      }),
      keys: { Category: ['id'], Product: ['id'] },
      defaultKeys: ['id'],
    });

    const ssrStream = serverClient.createSsrStream();
    const serverQuery = serverClient.query(nestedArtifact, {
      variables: {},
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    const bootstrap = ssrStream.captureInitial();
    expect(bootstrap.pendingDeferred).toEqual([
      {
        recordId: 'Category:1',
        label: 'details',
        path: ['category'],
      },
    ]);

    const iterator = ssrStream.patches[Symbol.asyncIterator]();
    deferGate.resolve();
    const deferPatch = await iterator.next();
    expect(deferPatch.done).toBe(false);
    expect(deferPatch.value.hasNext).toBe(true);
    expect(deferPatch.value.deferred).toMatchObject([{ label: 'details', status: 'ready' }]);
    expect(deferPatch.value.pendingDeferred).toEqual([
      {
        recordId: 'Category:1',
        label: 'items',
        path: ['category', 'products'],
        kind: 'list',
        fieldKey: 'products',
        initialCount: 1,
      },
    ]);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Category: ['id'], Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);

    browserClient.applyStreamPatch(deferPatch.value);
    expect(browserClient.readQuery(nestedArtifact, {})).toMatchObject({
      data: { category: { id: 1, products: [{ id: 1, name: 'Lamp' }] } },
      deferred: { details: 'ready', items: 'pending' },
      hasNext: true,
    });

    streamGate.resolve();
    const streamPatch = await iterator.next();
    const done = await iterator.next();
    await serverQuery;
    expect(streamPatch.done).toBe(false);
    expect(streamPatch.value.hasNext).toBe(false);
    expect(done.done).toBe(true);

    browserClient.applyStreamPatch(streamPatch.value);
    expect(browserClient.readQuery(nestedArtifact, {})).toMatchObject({
      data: {
        category: {
          id: 1,
          products: [
            { id: 1, name: 'Lamp' },
            { id: 2, name: 'Desk' },
          ],
        },
      },
      deferred: { details: 'ready', items: 'ready' },
      hasNext: false,
    });

    const editedBrowser = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Category: ['id'], Product: ['id'] },
      defaultKeys: ['id'],
    });
    editedBrowser.hydrate(bootstrap.snapshot);
    editedBrowser.hydratePendingDeferred(bootstrap.pendingDeferred);
    editedBrowser.cache.write({
      selection: nestedArtifact.selection,
      data: {
        category: {
          __typename: 'Category',
          id: 1,
          products: [{ __typename: 'Product', id: 99, name: 'Browser Lamp' }],
        },
      },
      variables: {},
    });
    editedBrowser.applyStreamPatch(deferPatch.value);
    editedBrowser.applyStreamPatch(streamPatch.value);
    expect(editedBrowser.readQuery(nestedArtifact, {})).toMatchObject({
      data: { category: { id: 1, products: [{ id: 99, name: 'Browser Lamp' }] } },
      deferred: { details: 'ready', items: 'ready' },
      hasNext: false,
    });
    editedBrowser.dispose();

    browserClient.dispose();
    serverClient.dispose();
  });

  it('ignores late @stream chunks after a failed occurrence settles while another occurrence keeps the stream open', async () => {
    const firstA = gate();
    const firstB = gate();
    const failA = gate();
    const lateA = gate();
    const finishB = gate();
    const serverClient = createClient({
      fetch: async (request) => {
        const category = Number(request.variables['category']);
        if (category === 1) {
          return {
            data: { products: [{ __typename: 'Product', id: 1, name: 'Lamp' }] },
            hasNext: true,
            patches: (async function* () {
              await failA.promise;
              yield {
                path: ['products'],
                label: 'items',
                failed: true,
                errors: [{ message: 'category 1 failed' }],
                hasNext: true,
              };
              await lateA.promise;
              yield {
                path: ['products', 1],
                label: 'items',
                items: [{ __typename: 'Product', id: 2, name: 'Late Desk' }],
                hasNext: false,
              };
            })(),
          };
        }
        return {
          data: { products: [{ __typename: 'Product', id: 10, name: 'Kettle' }] },
          hasNext: true,
          patches: (async function* () {
            await finishB.promise;
            yield {
              path: ['products', 1],
              label: 'items',
              items: [{ __typename: 'Product', id: 11, name: 'Whisk' }],
              hasNext: false,
            };
          })(),
        };
      },
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });

    const ssrStream = serverClient.createSsrStream();
    const queryA = serverClient.query(streamedProductsArtifact, {
      variables: { category: 1 },
      onFirstPayload: () => firstA.resolve(),
    });
    const queryB = serverClient.query(streamedProductsArtifact, {
      variables: { category: 2 },
      onFirstPayload: () => firstB.resolve(),
    });
    await Promise.all([firstA.promise, firstB.promise]);
    const bootstrap = ssrStream.captureInitial();

    const patches: SerializedStreamPatch[] = [];
    const draining = (async () => {
      for await (const patch of ssrStream.patches) {
        patches.push(patch);
      }
    })();

    failA.resolve();
    await Promise.resolve();
    lateA.resolve();
    finishB.resolve();
    await Promise.all([queryA, queryB, draining]);

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
      keys: { Product: ['id'] },
      defaultKeys: ['id'],
    });
    browserClient.hydrate(bootstrap.snapshot);
    browserClient.hydratePendingDeferred(bootstrap.pendingDeferred);
    for (const patch of patches) {
      browserClient.applyStreamPatch(patch);
    }

    const serverResultA = serverClient.readQuery(streamedProductsArtifact, { category: 1 });
    expect(serverResultA.data?.products).toEqual([{ id: 1, name: 'Lamp' }]);

    const resultA = browserClient.readQuery(streamedProductsArtifact, { category: 1 });
    expect(resultA.data?.products).toEqual([{ id: 1, name: 'Lamp' }]);
    expect(resultA.deferred).toEqual({ items: 'failed' });
    expect(resultA.errors?.map((err) => err.message)).toEqual(['category 1 failed']);
    expect(browserClient.readQuery(streamedProductsArtifact, { category: 2 })).toMatchObject({
      data: {
        products: [
          { id: 10, name: 'Kettle' },
          { id: 11, name: 'Whisk' },
        ],
      },
      deferred: { items: 'ready' },
    });

    browserClient.dispose();
    serverClient.dispose();
  });

  it('does not leak an unrelated operation’s active @defer state into another query reading the same record', async () => {
    const otherQuery: typeof pageArtifact = {
      ...pageArtifact,
      name: 'OtherSpeciesQuery',
      hash: 'other-species-query-hash',
    };
    const firstPayload = gate();
    const afterChainFail = gate();
    const holdStats = gate();
    const client = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 25, name: 'Pikachu' } },
        hasNext: true,
        patches: (async function* () {
          yield {
            path: ['species'],
            label: 'chain',
            failed: true,
            errors: [{ message: 'chain failed' }],
            hasNext: true,
          };
          afterChainFail.resolve();
          await holdStats.promise;
          yield { path: ['species'], label: 'stats', data: { hp: 35 }, hasNext: false };
        })(),
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('EvolutionChain', chainSelection);
    client.cache.registerFragment('SpeciesStats', statsSelection);

    const running = client.query(pageArtifact, {
      variables: { id: 25 },
      onFirstPayload: () => firstPayload.resolve(),
    });
    await firstPayload.promise;
    await afterChainFail.promise;
    await Promise.resolve();

    const activeOwn = client.readQuery(pageArtifact, { id: 25 });
    expect(activeOwn.deferred).toEqual({ chain: 'failed', stats: 'pending' });
    expect(activeOwn.hasNext).toBe(true);
    expect(activeOwn.errors?.map((err) => err.message)).toEqual(['chain failed']);

    const unrelated = client.readQuery(otherQuery, { id: 25 });
    expect(unrelated.deferred).toEqual({});
    expect(unrelated.hasNext).toBe(false);
    expect(unrelated.errors).toBeNull();

    holdStats.resolve();
    await running;
    client.dispose();
  });
});
