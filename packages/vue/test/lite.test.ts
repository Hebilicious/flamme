/**
 * Behavior and lifecycle proofs for `@flamme-graphql/vue/lite` (FLM-317):
 * - Reactive `useQuery` with document caching (`CacheOrNetwork`, `NetworkOnly`, `CacheOnly`,
 *   `CacheAndNetwork`, `staleTime`), reactive variables, dedupe, and `invalidate`/`clearCache`.
 * - Abort-on-unmount and abort-on-supersede state-machine invariants.
 * - `useMutation` with required/optional variables, error handling, and header/context merging.
 * - One-line upgrade parity with full `@flamme-graphql/vue` using the exact same artifacts.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';

import type { Artifact, TransportFn, TransportRequest } from '@flamme-graphql/runtime';

import {
  createFlamme as createFullFlamme,
  useMutation as useFullMutation,
  useQuery as useFullQuery,
} from '../src/index.js';
import {
  FlammePlugin,
  createFlamme,
  createLiteClient,
  useFlamme,
  useMutation,
  useQuery,
} from '../src/lite.js';
import { waitFor } from './helpers.js';

interface SpeciesData {
  readonly species: { readonly id: number; readonly name: string } | null;
}

interface SpeciesInput {
  readonly id: number;
}

const SpeciesQuery: Artifact<'query', SpeciesData, SpeciesInput> = {
  name: 'SpeciesQuery',
  kind: 'query',
  hash: 'lite-species-query-hash',
  raw: 'query SpeciesQuery($id: Int!) { species(id: $id) { id name } }',
  rootType: 'Query',
  stripVariables: ['localOnly'],
  pluginData: {},
  input: {
    fields: { id: 'Int!' },
    types: {},
    defaults: { id: 1 },
    runtimeScalars: {},
  },
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id:$id)',
        visible: true,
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

interface RenameData {
  readonly renameSpecies: { readonly id: number; readonly name: string };
}

interface RenameInput {
  readonly id: number;
  readonly name: string;
}

const RenameMutation: Artifact<'mutation', RenameData, RenameInput> = {
  name: 'RenameSpecies',
  kind: 'mutation',
  hash: 'lite-rename-mutation-hash',
  raw: 'mutation RenameSpecies($id: Int!, $name: String!) { renameSpecies(id: $id, name: $name) { id name } }',
  rootType: 'Mutation',
  stripVariables: [],
  pluginData: {},
  input: {
    fields: { id: 'Int!', name: 'String!' },
    types: {},
    defaults: {},
    runtimeScalars: {},
  },
  selection: {
    fields: {
      renameSpecies: {
        type: 'Species',
        modifiers: 'Species!',
        keyRaw: 'renameSpecies(id:$id,name:$name)',
        visible: true,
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

const PingMutation: Artifact<'mutation', { readonly ping: string }, Record<string, never>> = {
  name: 'Ping',
  kind: 'mutation',
  hash: 'lite-ping-hash',
  raw: 'mutation Ping { ping }',
  rootType: 'Mutation',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      ping: { type: 'String', modifiers: 'String!', keyRaw: 'ping', visible: true },
    },
  },
};

const upgradeParityTransport: TransportFn = async (request) => {
  if (request.operationName === 'RenameSpecies') {
    return {
      data: {
        renameSpecies: {
          __typename: 'Species',
          id: Number(request.variables['id']),
          name: String(request.variables['name']),
        },
      },
    };
  }
  return {
    data: {
      species: { __typename: 'Species', id: Number(request.variables['id']), name: 'Pikachu' },
    },
  };
};

describe('@flamme-graphql/vue/lite', () => {
  it('fetches queries, serves cache-first hits, supports NetworkOnly/CacheOnly/CacheAndNetwork, and strips client-only variables', async () => {
    const requests: TransportRequest[] = [];
    let serverName = 'Bulbasaur';

    const transport: TransportFn = async (request) => {
      requests.push(request);
      const id = Number(request.variables['id'] ?? 1);
      return {
        data: {
          species: { __typename: 'Species', id, name: id === 1 ? serverName : `Species-${id}` },
        },
      };
    };

    const flamme = createFlamme({ fetch: transport });
    const selectedId = ref(1);
    let handle!: ReturnType<typeof useQuery<typeof SpeciesQuery>>;

    const Host = defineComponent({
      setup() {
        handle = useQuery(SpeciesQuery, () => ({
          id: selectedId.value,
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verifies stripVariables drops client-only keys at runtime
          ...({ localOnly: 'ignored' } as unknown as Record<string, never>),
        }));
        return () => h('span', handle.data.value?.species?.name ?? 'loading');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await handle.settled();
    await nextTick();

    expect(wrapper.text()).toBe('Bulbasaur');
    expect(handle.source.value).toBe('network');
    expect(handle.fetching.value).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.variables).toEqual({ id: 1 });

    selectedId.value = 2;
    await nextTick();
    await handle.settled();
    expect(handle.data.value?.species?.name).toBe('Species-2');
    expect(requests).toHaveLength(2);

    selectedId.value = 1;
    await nextTick();
    expect(handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(handle.source.value).toBe('cache');
    expect(requests).toHaveLength(2);

    serverName = 'Ivysaur';
    await handle.refetch();
    expect(handle.data.value?.species?.name).toBe('Ivysaur');
    expect(handle.source.value).toBe('network');
    expect(requests).toHaveLength(3);

    const cacheOnly = useQuery(
      SpeciesQuery,
      { id: 99 },
      { client: flamme.client, policy: 'CacheOnly' },
    );
    expect(cacheOnly.data.value).toBeNull();
    expect(cacheOnly.fetching.value).toBe(false);
    expect(requests).toHaveLength(3);

    serverName = 'Venusaur';
    const staleRevalidate = useQuery(
      SpeciesQuery,
      { id: 1 },
      { client: flamme.client, policy: 'CacheAndNetwork' },
    );
    expect(staleRevalidate.data.value?.species?.name).toBe('Ivysaur');
    expect(staleRevalidate.fetching.value).toBe(true);
    await staleRevalidate.settled();
    expect(staleRevalidate.data.value?.species?.name).toBe('Venusaur');
    expect(handle.data.value?.species?.name).toBe('Venusaur');

    wrapper.unmount();
    flamme.dispose();
  });

  it('aborts in-flight queries on variable supersede and ignores late settlements', async () => {
    const calls: {
      readonly id: number;
      readonly signal: AbortSignal;
      resolve: (name: string) => void;
    }[] = [];

    const transport: TransportFn = (request, signal) =>
      new Promise((resolve) => {
        const id = Number(request.variables['id']);
        calls.push({
          id,
          signal,
          resolve: (name) => resolve({ data: { species: { id, name } } }),
        });
      });

    const flamme = createFlamme({ fetch: transport });
    const id = ref(1);
    let handle!: ReturnType<typeof useQuery<typeof SpeciesQuery>>;

    const Host = defineComponent({
      setup() {
        handle = useQuery(SpeciesQuery, () => ({ id: id.value }));
        return () => h('div', handle.data.value?.species?.name ?? '');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal.aborted).toBe(false);

    id.value = 2;
    await nextTick();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls[1]?.signal.aborted).toBe(false);

    calls[0]?.resolve('Stale-One');
    await Promise.resolve();
    expect(handle.data.value).toBeNull();
    expect(handle.fetching.value).toBe(true);

    calls[1]?.resolve('Fresh-Two');
    await handle.settled();
    expect(handle.data.value?.species?.name).toBe('Fresh-Two');
    expect(handle.fetching.value).toBe(false);

    wrapper.unmount();
    flamme.dispose();
  });

  it('aborts in-flight query on unmount unless a deduped sibling still subscribes', async () => {
    const signals: AbortSignal[] = [];
    let finish!: () => void;

    const transport: TransportFn = (_request, signal) => {
      signals.push(signal);
      return new Promise((resolve) => {
        finish = () => resolve({ data: { species: { id: 1, name: 'Charmander' } } });
      });
    };

    const flamme = createFlamme({ fetch: transport });
    const Child = defineComponent({
      setup() {
        const q = useQuery(SpeciesQuery, { id: 1 });
        return () => h('span', q.data.value?.species?.name ?? 'pending');
      },
    });

    const solo = mount(Child, { global: { plugins: [flamme.plugin] } });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    solo.unmount();
    expect(signals[0]?.aborted).toBe(true);

    const freshFlamme = createFlamme({ fetch: transport });
    const showFirst = ref(true);
    const Pair = defineComponent({
      setup() {
        return () => h('div', [showFirst.value ? h(Child) : null, h(Child)]);
      },
    });

    const pair = mount(Pair, { global: { plugins: [freshFlamme.plugin] } });
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);

    showFirst.value = false;
    await nextTick();
    expect(signals[1]?.aborted).toBe(false);

    finish();
    await waitFor(() => pair.text().includes('Charmander'));

    pair.unmount();
    freshFlamme.dispose();
  });

  it('supports enabled, fetchOnMount, staleTime, invalidation, FlammePlugin, and useFlamme', async () => {
    let calls = 0;
    const client = createLiteClient({
      staleTime: 0,
      fetch: async (request) => {
        calls += 1;
        return {
          data: { species: { id: Number(request.variables['id'] ?? 1), name: `v${calls}` } },
        };
      },
    });

    const enabled = ref(false);
    let handle!: ReturnType<typeof useQuery<typeof SpeciesQuery>>;
    let injectedClient!: ReturnType<typeof useFlamme>;

    const Host = defineComponent({
      setup() {
        injectedClient = useFlamme();
        handle = useQuery(SpeciesQuery, { id: 1 }, { enabled, fetchOnMount: false });
        return () => h('span', handle.data.value?.species?.name ?? 'idle');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [[FlammePlugin, { client }]] } });
    expect(injectedClient).toBe(client);
    expect(calls).toBe(0);

    enabled.value = true;
    await nextTick();
    expect(calls).toBe(0);

    await handle.refetch();
    expect(calls).toBe(1);
    expect(handle.data.value?.species?.name).toBe('v1');

    client.invalidate(SpeciesQuery);
    await nextTick();
    expect(handle.data.value).toBeNull();

    await handle.refetch();
    expect(calls).toBe(2);
    expect(handle.data.value?.species?.name).toBe('v2');

    client.clearCache();
    await nextTick();
    expect(handle.data.value).toBeNull();

    wrapper.unmount();
    client.dispose();
  });

  it('runs useMutation with required/optional variables, context/headers merging, and throwOnError semantics', async () => {
    const seen: TransportRequest[] = [];
    let shouldFail = false;

    const transport: TransportFn = async (request) => {
      seen.push(request);
      if (shouldFail) {
        return { data: null, errors: [{ message: 'mutation rejected' }] };
      }
      if (request.operationName === 'Ping') {
        return { data: { ping: 'pong' } };
      }
      return {
        data: {
          renameSpecies: {
            id: Number(request.variables['id']),
            name: String(request.variables['name']),
          },
        },
      };
    };

    const flamme = createFlamme({ fetch: transport });
    let rename!: ReturnType<typeof useMutation<typeof RenameMutation>>;
    let ping!: ReturnType<typeof useMutation<typeof PingMutation>>;

    const Host = defineComponent({
      setup() {
        rename = useMutation(RenameMutation, {
          context: { trace: 'hook' },
          headers: { Authorization: 'Bearer hook', 'X-Hook': '1' },
        });
        ping = useMutation(PingMutation);
        return () => h('div', rename.data.value?.renameSpecies.name ?? '');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });

    const pingResult = await ping.mutate();
    expect(pingResult).toEqual({ ping: 'pong' });
    expect(ping.outcome.value).toEqual({ status: 'confirmed', data: { ping: 'pong' } });

    const renamed = await rename.mutate({
      variables: { id: 1, name: 'Mega Bulbasaur' },
      context: { trace: 'call', extra: true },
      headers: { authorization: 'Bearer call' },
    });
    expect(renamed).toEqual({ renameSpecies: { id: 1, name: 'Mega Bulbasaur' } });
    expect(seen[1]?.context).toEqual({ trace: 'call', extra: true });
    expect(seen[1]?.headers).toEqual({ 'X-Hook': '1', authorization: 'Bearer call' });

    shouldFail = true;
    await expect(rename.mutate({ variables: { id: 1, name: 'Bad' } })).rejects.toEqual([
      { message: 'mutation rejected' },
    ]);
    expect(rename.errors.value).toEqual([{ message: 'mutation rejected' }]);

    const outcome = await rename.mutateOutcome({
      variables: { id: 1, name: 'Bad' },
      throwOnError: false,
    });
    expect(outcome).toEqual({ status: 'failed', errors: [{ message: 'mutation rejected' }] });

    wrapper.unmount();
    flamme.dispose();
  });

  it('supports a one-line upgrade from @flamme-graphql/vue/lite to full @flamme-graphql/vue with identical component and artifact code', async () => {
    async function runWithPreset(preset: {
      readonly createFlamme: typeof createFlamme | typeof createFullFlamme;
      readonly useQuery: typeof useQuery | typeof useFullQuery;
      readonly useMutation: typeof useMutation | typeof useFullMutation;
    }): Promise<{ readonly queried: string | undefined; readonly mutated: string | undefined }> {
      const flamme = preset.createFlamme({ fetch: upgradeParityTransport });
      let queried: string | undefined;
      let mutated: string | undefined;
      let settledQuery!: () => Promise<void>;
      let runRename!: () => Promise<void>;

      const App = defineComponent({
        setup() {
          const query = preset.useQuery(SpeciesQuery, { id: 25 });
          const mutation = preset.useMutation(RenameMutation);
          settledQuery = () => query.settled?.() ?? Promise.resolve();
          runRename = async () => {
            const out = await mutation.mutate({ variables: { id: 25, name: 'Raichu' } });
            mutated = out?.renameSpecies.name;
          };
          return () => {
            queried = query.data.value?.species?.name;
            return h('div', queried ?? '');
          };
        },
      });

      const wrapper = mount(App, { global: { plugins: [flamme.plugin] } });
      await settledQuery();
      await nextTick();
      const initialQueried = queried;
      await runRename();
      wrapper.unmount();
      flamme.dispose();
      return { queried: initialQueried, mutated };
    }

    const liteOut = await runWithPreset({ createFlamme, useQuery, useMutation });
    const fullOut = await runWithPreset({
      createFlamme: createFullFlamme,
      useQuery: useFullQuery,
      useMutation: useFullMutation,
    });

    expect(liteOut).toEqual({ queried: 'Pikachu', mutated: 'Raichu' });
    expect(fullOut).toEqual(liteOut);
  });
});
