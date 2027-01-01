/**
 * Behavior and lifecycle proofs for `@flamme-graphql/vue/lite` (FLM-317):
 * - Reactive `useQuery` with document caching (`CacheOrNetwork`, `NetworkOnly`, `CacheOnly`,
 *   `CacheAndNetwork`, `staleTime`), context-scoped caching, per-artifact invalidation, custom
 *   scalar unmarshalling, in-place reactive variable mutations, and `stripVariables`.
 * - Abort-on-unmount, abort-on-supersede (with fresh-before-stale settlement), and external
 *   transport `AbortError` recovery.
 * - `useMutation` with required/optional variables, latest-call ownership, error handling, and
 *   header/context merging.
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
  readonly species: {
    readonly id: number;
    readonly name: string;
    readonly updatedAt?: Date;
  } | null;
}

interface SpeciesInput {
  readonly id: number;
  readonly localOnly?: string;
}

const SpeciesQuery: Artifact<'query', SpeciesData, SpeciesInput> = {
  name: 'SpeciesQuery',
  kind: 'query',
  hash: 'lite-species-query-hash',
  raw: 'query SpeciesQuery($id: Int!) { species(id: $id) { id name updatedAt } }',
  rootType: 'Query',
  stripVariables: ['localOnly'],
  pluginData: {},
  input: {
    fields: { id: 'Int!', localOnly: 'String' },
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
            updatedAt: {
              type: 'DateTime',
              modifiers: 'DateTime',
              keyRaw: 'updatedAt',
              visible: true,
            },
          },
        },
      },
    },
  },
};

const TrainerQuery: Artifact<'query', { readonly trainer: { readonly name: string } }> = {
  name: 'TrainerQuery',
  kind: 'query',
  hash: 'lite-trainer-query-hash',
  raw: 'query TrainerQuery { trainer { name } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      trainer: {
        type: 'Trainer',
        modifiers: 'Trainer!',
        keyRaw: 'trainer',
        visible: true,
        selection: {
          fields: {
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
      species: {
        __typename: 'Species',
        id: Number(request.variables['id']),
        name: 'Pikachu',
        updatedAt: null,
      },
    },
  };
};

describe('@flamme-graphql/vue/lite', () => {
  it('fetches queries, unmarshals custom scalars, serves cache-first/context hits, supports all cache policies, and strips declared stripVariables', async () => {
    const requests: TransportRequest[] = [];
    let serverName = 'Bulbasaur';

    const transport: TransportFn = async (request) => {
      requests.push(request);
      const id = Number(request.variables['id'] ?? 1);
      return {
        data: {
          species: {
            __typename: 'Species',
            id,
            name: id === 1 ? serverName : `Species-${id}`,
            updatedAt: '2026-05-01T00:00:00.000Z',
          },
        },
      };
    };

    const flamme = createFlamme({
      fetch: transport,
      scalars: { DateTime: { unmarshal: (value) => new Date(String(value)) } },
    });
    const vars = ref<{ id: number; localOnly?: string }>({ id: 1, localOnly: 'ignored' });
    let handle!: ReturnType<typeof useQuery<typeof SpeciesQuery>>;

    const Host = defineComponent({
      setup() {
        handle = useQuery(SpeciesQuery, vars);
        return () => h('span', handle.data.value?.species?.name ?? 'loading');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await handle.settled();
    await nextTick();

    expect(wrapper.text()).toBe('Bulbasaur');
    expect(handle.data.value?.species?.updatedAt).toEqual(new Date('2026-05-01T00:00:00.000Z'));
    expect(handle.source.value).toBe('network');
    expect(handle.fetching.value).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.variables).toEqual({ id: 1 });

    vars.value.id = 2;
    await nextTick();
    await handle.settled();
    expect(handle.data.value?.species?.name).toBe('Species-2');
    expect(requests).toHaveLength(2);

    vars.value = { id: 1 };
    await nextTick();
    expect(handle.data.value?.species?.name).toBe('Bulbasaur');
    expect(handle.source.value).toBe('cache');
    expect(requests).toHaveLength(2);

    const sharedContext = { tenant: 'acme' };
    const ctxFirst = await flamme.client.query(SpeciesQuery, {
      variables: { id: 1 },
      context: sharedContext,
    });
    expect(ctxFirst.source).toBe('network');
    const ctxSecond = await flamme.client.query(SpeciesQuery, {
      variables: { id: 1 },
      context: sharedContext,
    });
    expect(ctxSecond.source).toBe('cache');
    expect(requests).toHaveLength(3);

    serverName = 'Ivysaur';
    const directAndNetwork = await flamme.client.query(SpeciesQuery, {
      variables: { id: 1 },
      policy: 'CacheAndNetwork',
    });
    expect(directAndNetwork.source).toBe('network');
    expect(directAndNetwork.data?.species?.name).toBe('Ivysaur');
    expect(handle.data.value?.species?.name).toBe('Ivysaur');
    expect(requests).toHaveLength(4);

    const cacheOnly = useQuery(
      SpeciesQuery,
      { id: 99 },
      { client: flamme.client, policy: 'CacheOnly' },
    );
    expect(cacheOnly.data.value).toBeNull();
    expect(cacheOnly.fetching.value).toBe(false);
    expect(requests).toHaveLength(4);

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

  it('aborts in-flight queries on variable supersede and ignores late settlements even after a newer request settles first', async () => {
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
    const staleSettled = handle.settled();

    id.value = 2;
    await nextTick();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls[1]?.signal.aborted).toBe(false);

    calls[1]?.resolve('Fresh-Two');
    await handle.settled();
    expect(handle.data.value?.species?.name).toBe('Fresh-Two');
    expect(handle.fetching.value).toBe(false);

    calls[0]?.resolve('Stale-One');
    await staleSettled;
    await nextTick();
    expect(handle.data.value?.species?.name).toBe('Fresh-Two');
    expect(handle.fetching.value).toBe(false);

    wrapper.unmount();
    flamme.dispose();
  });

  it('clears fetching and surfaces errors when the transport itself throws an AbortError, but preserves fresh data if invalidated first', async () => {
    let rejectFirst!: (error: unknown) => void;
    let call = 0;
    const flamme = createFlamme({
      fetch: () => {
        call += 1;
        if (call === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        if (call === 2) {
          return Promise.resolve({ data: { species: { id: 1, name: 'Recovered' } } });
        }
        return Promise.reject(new DOMException('Upstream timeout', 'AbortError'));
      },
    });
    const first = useQuery(SpeciesQuery, { id: 1 }, { client: flamme.client });
    flamme.client.invalidate(SpeciesQuery);
    const second = useQuery(SpeciesQuery, { id: 1 }, { client: flamme.client });
    await second.settled();
    expect(second.data.value?.species?.name).toBe('Recovered');

    rejectFirst(new DOMException('Obsolete abort', 'AbortError'));
    await first.settled();
    expect(first.fetching.value).toBe(false);
    expect(first.errors.value).toBeNull();
    expect(first.data.value?.species?.name).toBe('Recovered');

    const directTimeout = useQuery(SpeciesQuery, { id: 2 }, { client: flamme.client });
    await directTimeout.settled();
    expect(directTimeout.fetching.value).toBe(false);
    expect(directTimeout.errors.value?.[0]?.message).toBe('Upstream timeout');
    flamme.dispose();
  });

  it('prevents older overlapping same-key requests from overwriting newer NetworkOnly results and aborts evicted flights on last unmount', async () => {
    const signals: AbortSignal[] = [];
    const resolvers: ((name: string) => void)[] = [];
    const flamme = createFlamme({
      fetch: (_request, signal) => {
        signals.push(signal);
        return new Promise((resolve) => {
          resolvers.push((name) => resolve({ data: { species: { id: 1, name } } }));
        });
      },
    });

    const older = useQuery(SpeciesQuery, { id: 1 }, { client: flamme.client });
    const newer = useQuery(
      SpeciesQuery,
      { id: 1 },
      { client: flamme.client, policy: 'NetworkOnly' },
    );

    resolvers[1]?.('Newer-Value');
    await newer.settled();
    expect(older.data.value?.species?.name).toBe('Newer-Value');

    resolvers[0]?.('Older-Value');
    await older.settled();
    expect(older.data.value?.species?.name).toBe('Newer-Value');
    expect(flamme.client.readQuery(SpeciesQuery, { id: 1 }).data?.species?.name).toBe(
      'Newer-Value',
    );

    const Child = defineComponent({
      setup() {
        const q = useQuery(SpeciesQuery, { id: 9 });
        return () => h('span', q.data.value?.species?.name ?? '');
      },
    });
    const wrapper = mount(Child, { global: { plugins: [flamme.plugin] } });
    const evictedSignal = signals[2];
    expect(evictedSignal?.aborted).toBe(false);
    flamme.client.invalidate(SpeciesQuery);
    wrapper.unmount();
    expect(evictedSignal?.aborted).toBe(true);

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

  it('isolates per-artifact invalidation from unrelated pending queries and refetches expired staleTime entries automatically', async () => {
    let resolveSpecies!: (name: string) => void;
    let resolveTrainer!: (name: string) => void;
    let speciesCalls = 0;

    const client = createLiteClient({
      staleTime: 0,
      fetch: (request) => {
        if (request.operationName === 'TrainerQuery') {
          return new Promise((resolve) => {
            resolveTrainer = (name) => resolve({ data: { trainer: { name } } });
          });
        }
        speciesCalls += 1;
        const callNumber = speciesCalls;
        if (callNumber === 1) {
          return new Promise((resolve) => {
            resolveSpecies = (name) => resolve({ data: { species: { id: 1, name } } });
          });
        }
        return Promise.resolve({
          data: { species: { id: 1, name: `fresh-${callNumber}` } },
        });
      },
    });

    const enabled = ref(false);
    let injectedClient!: ReturnType<typeof useFlamme>;
    let deferredHandle!: ReturnType<typeof useQuery<typeof SpeciesQuery>>;

    const Host = defineComponent({
      setup() {
        injectedClient = useFlamme();
        deferredHandle = useQuery(SpeciesQuery, { id: 1 }, { enabled, fetchOnMount: false });
        return () => h('span', deferredHandle.data.value?.species?.name ?? 'idle');
      },
    });

    const wrapper = mount(Host, { global: { plugins: [[FlammePlugin, { client }]] } });
    expect(injectedClient).toBe(client);
    expect(speciesCalls).toBe(0);

    const speciesHandle = useQuery(SpeciesQuery, { id: 1 }, { client });
    const trainerHandle = useQuery(TrainerQuery, undefined, { client });

    client.invalidate(SpeciesQuery);
    resolveSpecies('stale-before-invalidate');
    resolveTrainer('Ash');
    await Promise.all([speciesHandle.settled(), trainerHandle.settled()]);

    expect(speciesHandle.data.value).toBeNull();
    expect(trainerHandle.data.value?.trainer.name).toBe('Ash');
    expect(client.readQuery(TrainerQuery).data?.trainer.name).toBe('Ash');

    const secondMount = useQuery(SpeciesQuery, { id: 1 }, { client });
    await secondMount.settled();
    expect(secondMount.data.value?.species?.name).toBe('fresh-2');

    const staleAutoRefetch = useQuery(SpeciesQuery, { id: 1 }, { client });
    await staleAutoRefetch.settled();
    expect(staleAutoRefetch.data.value?.species?.name).toBe('fresh-3');
    expect(speciesCalls).toBe(3);

    client.clearCache();
    expect(client.readQuery(SpeciesQuery, { id: 1 }).data).toBeNull();
    expect(client.readQuery(TrainerQuery).data).toBeNull();

    wrapper.unmount();
    client.dispose();
  });

  it('runs useMutation with latest-call ownership, required/optional variables, context/headers merging, and throwOnError semantics', async () => {
    const seen: TransportRequest[] = [];
    const gates: ((name: string) => void)[] = [];
    let mode: 'immediate' | 'queued' | 'fail' = 'immediate';

    const transport: TransportFn = async (request) => {
      seen.push(request);
      if (mode === 'fail') {
        return { data: null, errors: [{ message: 'mutation rejected' }] };
      }
      if (request.operationName === 'Ping') {
        return { data: { ping: 'pong' } };
      }
      if (mode === 'queued') {
        return new Promise((resolve) => {
          gates.push((name) =>
            resolve({
              data: { renameSpecies: { id: Number(request.variables['id']), name } },
            }),
          );
        });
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

    mode = 'queued';
    const olderPromise = rename.mutateOutcome({ variables: { id: 1, name: 'Older' } });
    const newerPromise = rename.mutateOutcome({ variables: { id: 1, name: 'Newer' } });
    gates[1]?.('Newer');
    await newerPromise;
    expect(rename.data.value?.renameSpecies.name).toBe('Newer');
    gates[0]?.('Older');
    const olderOutcome = await olderPromise;
    expect(olderOutcome).toEqual({
      status: 'confirmed',
      data: { renameSpecies: { id: 1, name: 'Older' } },
    });
    expect(rename.data.value?.renameSpecies.name).toBe('Newer');
    expect(rename.outcome.value).toEqual({
      status: 'confirmed',
      data: { renameSpecies: { id: 1, name: 'Newer' } },
    });

    mode = 'fail';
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
