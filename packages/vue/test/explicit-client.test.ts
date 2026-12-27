/**
 * Explicit `{ client }` option outside `setup()` (FLM-266, D6).
 *
 * Proves every Vue composable accepts an explicit `client` without an active Vue injection context
 * (Pinia store actions, route guards, async handlers, web components) while preserving strict
 * per-client isolation and keeping injection-required errors intact when `client` is omitted.
 */
import { defineComponent, effectScope, h, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import {
  createClient,
  createFragmentRef,
  type SubscribeFn,
  type TransportResponse,
} from '@flamme-graphql/runtime';
import { createLocalFirst, memoryAdapter } from '@flamme-graphql/local';

import {
  bindClient,
  createFlamme,
  useAwaitedQuery,
  useFragment,
  useFragments,
  useMutation,
  usePaginatedFragment,
  useQuery,
  useRefetchableFragment,
  useSubscription,
} from '../src/index.js';
import {
  Info,
  NameOnly,
  SpeciesFavoriteToggled,
  ToggleFavorite,
  registerFragments,
  speciesPayload,
} from './fakes/artifacts.js';

const REFETCHABLE_INFO: typeof NameOnly = {
  ...NameOnly,
  refetchArtifact: {
    name: 'NameOnly_Refetch_Query',
    kind: 'query',
    hash: 'name-only-refetch',
    raw: 'query NameOnly_Refetch_Query($id: Int!) { node(id: $id) { ... on Species { name } } }',
    rootType: 'Query',
    selection: {
      fields: {
        node: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'node(id: $id)',
          visible: true,
          selection: NameOnly.selection,
        },
      },
    },
    operations: [],
    stripVariables: [],
    pluginData: {},
  },
};

function makeSpeciesClient(name: string, subscribe?: SubscribeFn) {
  const client = createClient({
    keys: { Species: ['id'] },
    fetch: async (request) => {
      if (request.operationName === 'ToggleFavorite') {
        return {
          data: {
            toggleFavorite: {
              __typename: 'Species',
              id: request.variables['id'] ?? 1,
              favorite: true,
            },
          },
        };
      }
      return {
        data: {
          species: {
            ...speciesPayload({ id: Number(request.variables['id'] ?? 1) }),
            name,
          },
        },
      };
    },
    ...(subscribe === undefined ? {} : { subscribe }),
  });
  registerFragments(client.cache);
  return client;
}

describe('explicit { client } option outside setup() (FLM-266)', () => {
  it('still throws outside setup() when no explicit client is passed', () => {
    expect(() => useQuery(Info, { id: 1 })).toThrow(/setup\(\)/);
    expect(() => useMutation(ToggleFavorite)).toThrow(/setup\(\)/);
    expect(() => useFragment(null, NameOnly)).toThrow(/setup\(\)/);
    expect(() => useFragments([], NameOnly)).toThrow(/setup\(\)/);
    expect(() => useSubscription(SpeciesFavoriteToggled, { id: 1 })).toThrow(/setup\(\)/);
  });

  it('runs useQuery, useMutation, useFragment, useFragments, useRefetchableFragment, usePaginatedFragment, and useSubscription outside setup() with isolated clients', async () => {
    const handlers: { next(value: TransportResponse): void }[] = [];
    const subscribe: SubscribeFn = (_request, subscriber) => {
      handlers.push({
        next: (value) => {
          subscriber.next(value);
        },
      });
      return () => undefined;
    };

    const clientA = makeSpeciesClient('Bulbasaur', subscribe);
    const clientB = makeSpeciesClient('Charmander');
    const scope = effectScope();

    let queryA!: ReturnType<typeof useQuery<typeof Info>>;
    let queryB!: ReturnType<typeof useQuery<typeof Info>>;
    let mutationA!: ReturnType<typeof useMutation<typeof ToggleFavorite>>;
    let subA!: ReturnType<typeof useSubscription<typeof SpeciesFavoriteToggled>>;
    let fragA!: ReturnType<typeof useFragment<typeof NameOnly>>;
    let fragsA!: ReturnType<typeof useFragments<typeof NameOnly>>;
    let refetchableA!: ReturnType<typeof useRefetchableFragment<typeof REFETCHABLE_INFO>>;
    let paginatedA!: ReturnType<typeof usePaginatedFragment<typeof NameOnly>>;

    scope.run(() => {
      queryA = useQuery(Info, { id: 1 }, { client: clientA });
      queryB = useQuery(Info, { id: 1 }, { client: clientB });
      mutationA = useMutation(ToggleFavorite, { client: clientA });
      subA = useSubscription(SpeciesFavoriteToggled, { id: 1 }, { client: clientA });
    });

    await flushPromises();
    expect(queryA.data.value?.species?.name).toBe('Bulbasaur');
    expect(queryB.data.value?.species?.name).toBe('Charmander');

    const mutated = await mutationA.mutate({ variables: { id: 1 } });
    expect(mutated?.toggleFavorite.favorite).toBe(true);
    expect(mutationA.data.value?.toggleFavorite.favorite).toBe(true);

    handlers[0]?.next({
      data: { speciesFavoriteToggled: { __typename: 'Species', id: 1, favorite: false } },
    });
    await flushPromises();
    expect(subA.connected.value).toBe(true);
    expect(subA.data.value?.speciesFavoriteToggled.favorite).toBe(false);

    const refA = ref(createFragmentRef(NameOnly, 1));
    const refRefetchable = ref(createFragmentRef(REFETCHABLE_INFO, 1));
    scope.run(() => {
      fragA = useFragment(refA, NameOnly, { client: clientA });
      fragsA = useFragments(() => [refA.value], NameOnly, { client: clientA });
      refetchableA = useRefetchableFragment(refRefetchable, REFETCHABLE_INFO, { client: clientA });
      paginatedA = usePaginatedFragment(refA, NameOnly, { client: clientA });
    });

    expect(fragA.data.value?.name).toBe('Bulbasaur');
    expect(fragsA.data.value.map((entry) => entry?.name)).toEqual(['Bulbasaur']);
    expect(refetchableA.data.value?.name).toBe('Bulbasaur');
    expect(paginatedA.data.value?.name).toBe('Bulbasaur');

    const shop = bindClient('shop');
    const shopQuery = shop.useQuery(Info, { id: 1 }, { client: clientB });
    await flushPromises();
    expect(shopQuery.data.value?.species?.name).toBe('Charmander');
    expect(() => shop.useQuery({ ...Info, client: 'cms' }, { id: 1 }, { client: clientB })).toThrow(
      /belongs to the "cms" client/,
    );

    scope.stop();
    clientA.dispose();
    clientB.dispose();
  });

  it('bypasses the app local-first store when an explicit client is passed inside setup() and keeps useAwaitedQuery warning-free outside setup()', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const appHits: string[] = [];
      const explicitHits: string[] = [];
      const localStore = createLocalFirst({ adapter: memoryAdapter() });
      const appFlamme = createFlamme({
        keys: { Species: ['id'] },
        local: localStore,
        fetch: async (request) => {
          appHits.push(request.operationName);
          return {
            data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: false } },
          };
        },
      });
      const explicitClient = createClient({
        keys: { Species: ['id'] },
        fetch: async (request) => {
          explicitHits.push(request.operationName);
          if (request.operationName === 'ToggleFavorite') {
            return {
              data: { toggleFavorite: { __typename: 'Species', id: 1, favorite: true } },
            };
          }
          return { data: { species: speciesPayload({ id: 1 }) } };
        },
      });

      let mutation!: ReturnType<typeof useMutation<typeof ToggleFavorite>>;
      const Host = defineComponent({
        setup() {
          mutation = useMutation(ToggleFavorite, { client: explicitClient });
          return () => h('div');
        },
      });
      const wrapper = mount(Host, { global: { plugins: [appFlamme.plugin] } });
      const outcome = await mutation.mutateOutcome({ variables: { id: 1 } });

      expect(outcome.status).toBe('confirmed');
      expect(explicitHits).toEqual(['ToggleFavorite']);
      expect(appHits).toEqual([]);

      const awaitedScope = effectScope();
      let awaited!: ReturnType<typeof useQuery<typeof Info>>;
      await awaitedScope.run(async () => {
        awaited = await useAwaitedQuery(Info, { id: 1 }, { client: explicitClient });
      });
      await flushPromises();
      expect(awaited.data.value?.species?.name).toBe('Bulbasaur');
      expect(warn).not.toHaveBeenCalled();

      awaitedScope.stop();
      wrapper.unmount();
      appFlamme.dispose();
      explicitClient.dispose();
    } finally {
      warn.mockRestore();
    }
  });
});
