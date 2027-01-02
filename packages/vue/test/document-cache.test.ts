/**
 * Behavior, lifecycle, and mode-parity proofs for `@flamme-graphql/vue/document` (FLM-317):
 * - Reactive `useQuery` with document caching (`CacheOrNetwork`, `NetworkOnly`, `CacheOnly`,
 *   `CacheAndNetwork`, `staleTime`), context-scoped caching, per-artifact invalidation, custom
 *   scalar unmarshalling, in-place reactive variable mutations, and `stripVariables`.
 * - Abort-on-unmount, abort-on-supersede (with fresh-before-stale settlement), and external
 *   transport `AbortError` recovery.
 * - `useMutation` with required/optional variables, latest-call ownership, error handling, and
 *   header/context merging.
 * - Shared behavior matrix running identical ordinary query + mutation flows against BOTH
 *   normalized (`@flamme-graphql/vue`) and document (`@flamme-graphql/vue/document`) modes.
 * - Explicit verification of the intentional post-mutation coherence difference: normalized mode
 *   automatically updates cached queries touching the mutated entity with zero refetches, whereas
 *   document mode leaves cached queries untouched until `refetch()` or `client.invalidate()`.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';

import type { Artifact, TransportFn, TransportRequest } from '@flamme-graphql/runtime';

import {
  FlammePlugin,
  createDocumentClient,
  createFlamme,
  useFlamme,
  useMutation,
  useQuery,
} from '../src/document.js';
import {
  createFlamme as createNormalizedFlamme,
  useMutation as useNormalizedMutation,
  useQuery as useNormalizedQuery,
} from '../src/index.js';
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
  hash: 'doc-species-query-hash',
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
  hash: 'doc-trainer-query-hash',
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
  hash: 'doc-rename-mutation-hash',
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
  hash: 'doc-ping-hash',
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

describe('FLM-317: @flamme-graphql/vue/document lifecycle and caching', () => {
  it('supports reactive variables, in-place mutations, stripVariables, scalar unmarshalling, context scoping, and cache policies', async () => {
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
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      scalars: {
        DateTime: {
          unmarshal: (value) => new Date(String(value)),
        },
      },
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

    const client = createDocumentClient({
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

  it('refetches when custom Date scalar inputs change, avoids double-marshalling stale settlements, and fails mutations after dispose', async () => {
    const DateSpeciesQuery: Artifact<'query', SpeciesData, { readonly since: Date }> = {
      name: 'DateSpeciesQuery',
      kind: 'query',
      hash: 'doc-date-species-query-hash',
      raw: 'query DateSpeciesQuery($since: DateTime!) { species(id: 1) { id name updatedAt } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      input: {
        fields: { since: 'DateTime!' },
        types: {},
        defaults: {},
        runtimeScalars: { since: 'DateTime' },
      },
      selection: SpeciesQuery.selection,
    };

    const seenSince: string[] = [];
    const resolvers: ((name: string) => void)[] = [];
    const flamme = createFlamme({
      scalars: {
        DateTime: {
          marshal: (value) => {
            if (!(value instanceof Date)) {
              throw new TypeError('expected Date instance');
            }
            return value.toISOString();
          },
          unmarshal: (value) => new Date(String(value)),
        },
      },
      fetch: (request) => {
        seenSince.push(String(request.variables['since']));
        return new Promise((resolve) => {
          resolvers.push((name) =>
            resolve({
              data: {
                species: {
                  __typename: 'Species',
                  id: 1,
                  name,
                  updatedAt: String(request.variables['since']),
                },
              },
            }),
          );
        });
      },
    });

    const since = ref(new Date('2026-05-01T00:00:00.000Z'));
    const handle = useQuery(DateSpeciesQuery, () => ({ since: since.value }), {
      client: flamme.client,
    });
    expect(seenSince).toEqual(['2026-05-01T00:00:00.000Z']);

    flamme.client.invalidate(DateSpeciesQuery);
    resolvers[0]?.('Stale-May-1');
    await handle.settled();
    expect(handle.data.value).toBeNull();
    expect(handle.errors.value).toBeNull();

    since.value = new Date('2026-05-02T00:00:00.000Z');
    await nextTick();
    expect(seenSince).toEqual(['2026-05-01T00:00:00.000Z', '2026-05-02T00:00:00.000Z']);
    resolvers[1]?.('Fresh-May-2');
    await handle.settled();
    expect(handle.data.value?.species?.name).toBe('Fresh-May-2');

    const mutation = useMutation(RenameMutation, { client: flamme.client });
    flamme.dispose();

    const disposedOutcome = await mutation.mutateOutcome({
      variables: { id: 1, name: 'AfterDispose' },
      throwOnError: false,
    });
    expect(disposedOutcome.status).toBe('failed');
    await expect(mutation.mutate({ variables: { id: 1, name: 'AfterDispose' } })).rejects.toThrow(
      /disposed/u,
    );
  });
});

interface ModeBindings {
  readonly name: 'normalized' | 'document';
  readonly createFlamme: typeof createFlamme | typeof createNormalizedFlamme;
  readonly useQuery: typeof useQuery | typeof useNormalizedQuery;
  readonly useMutation: typeof useMutation | typeof useNormalizedMutation;
}

const MODES: readonly ModeBindings[] = [
  {
    name: 'normalized',
    createFlamme: createNormalizedFlamme,
    useQuery: useNormalizedQuery,
    useMutation: useNormalizedMutation,
  },
  {
    name: 'document',
    createFlamme,
    useQuery,
    useMutation,
  },
];

describe('FLM-317: shared query/mutation parity and intentional post-mutation coherence difference', () => {
  for (const mode of MODES) {
    it(`[${mode.name}] runs identical query, cache-hit, variable change, refetch, and mutation flows`, async () => {
      const names = new Map<number, string>([
        [25, 'Pikachu'],
        [26, 'Raichu'],
      ]);
      const calls: string[] = [];

      const transport: TransportFn = async (request) => {
        calls.push(request.operationName);
        if (request.operationName === 'RenameSpecies') {
          const id = Number(request.variables['id']);
          const nextName = String(request.variables['name']);
          names.set(id, nextName);
          return { data: { renameSpecies: { __typename: 'Species', id, name: nextName } } };
        }
        const id = Number(request.variables['id']);
        return {
          data: {
            species: {
              __typename: 'Species',
              id,
              name: names.get(id) ?? `Species-${id}`,
              updatedAt: '2026-05-01T00:00:00.000Z',
            },
          },
        };
      };

      const flamme = mode.createFlamme({
        fetch: transport,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
      });
      const id = ref(25);
      let queryHandle!: {
        readonly data: { readonly value: SpeciesData | null };
        readonly source: { readonly value: string | null };
        refetch(): Promise<void>;
        settled?(): Promise<void>;
      };
      let mutationHandle!: {
        readonly data: { readonly value: RenameData | null };
        mutate(options: { readonly variables: RenameInput }): Promise<RenameData | null>;
      };

      const Host = defineComponent({
        setup() {
          queryHandle = mode.useQuery(SpeciesQuery, () => ({ id: id.value }));
          mutationHandle = mode.useMutation(RenameMutation);
          return () => h('div', queryHandle.data.value?.species?.name ?? '');
        },
      });

      const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
      await waitFor(() => queryHandle.data.value?.species?.name === 'Pikachu');
      expect(calls).toEqual(['SpeciesQuery']);

      id.value = 26;
      await nextTick();
      await waitFor(() => queryHandle.data.value?.species?.name === 'Raichu');
      expect(calls).toEqual(['SpeciesQuery', 'SpeciesQuery']);

      id.value = 25;
      await nextTick();
      await waitFor(() => queryHandle.data.value?.species?.name === 'Pikachu');
      expect(calls).toEqual(['SpeciesQuery', 'SpeciesQuery']);

      const mutated = await mutationHandle.mutate({
        variables: { id: 25, name: 'Surfing Pikachu' },
      });
      expect(mutated?.renameSpecies.name).toBe('Surfing Pikachu');
      expect(mutationHandle.data.value?.renameSpecies.name).toBe('Surfing Pikachu');

      await queryHandle.refetch();
      await waitFor(() => queryHandle.data.value?.species?.name === 'Surfing Pikachu');

      wrapper.unmount();
      flamme.dispose();
    });
  }

  it('documents and proves the intentional post-mutation coherence difference between normalized and document modes', async () => {
    async function observeAfterMutation(mode: ModeBindings): Promise<{
      readonly beforeMutation: string | undefined;
      readonly immediatelyAfterMutation: string | undefined;
      readonly afterExplicitRefetch: string | undefined;
      readonly networkCallsBeforeRefetch: number;
    }> {
      let currentName = 'Pikachu';
      const requests: string[] = [];
      const transport: TransportFn = async (request) => {
        requests.push(request.operationName);
        if (request.operationName === 'RenameSpecies') {
          currentName = String(request.variables['name']);
          return {
            data: {
              renameSpecies: { __typename: 'Species', id: 25, name: currentName },
            },
          };
        }
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 25,
              name: currentName,
              updatedAt: '2026-05-01T00:00:00.000Z',
            },
          },
        };
      };

      const flamme = mode.createFlamme({
        fetch: transport,
        keys: { Species: ['id'] },
        defaultKeys: ['id'],
      });
      let queryHandle!: {
        readonly data: { readonly value: SpeciesData | null };
        refetch(): Promise<void>;
      };
      let mutationHandle!: {
        mutate(options: { readonly variables: RenameInput }): Promise<RenameData | null>;
      };

      const Host = defineComponent({
        setup() {
          queryHandle = mode.useQuery(SpeciesQuery, { id: 25 });
          mutationHandle = mode.useMutation(RenameMutation);
          return () => h('div', queryHandle.data.value?.species?.name ?? '');
        },
      });

      const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
      await waitFor(() => queryHandle.data.value?.species?.name === 'Pikachu');
      const beforeMutation = queryHandle.data.value?.species?.name;

      await mutationHandle.mutate({ variables: { id: 25, name: 'Raichu' } });
      await nextTick();
      await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
      await nextTick();

      const immediatelyAfterMutation = queryHandle.data.value?.species?.name;
      const networkCallsBeforeRefetch = requests.length;

      await queryHandle.refetch();
      await waitFor(() => queryHandle.data.value?.species?.name === 'Raichu');
      const afterExplicitRefetch = queryHandle.data.value?.species?.name;

      wrapper.unmount();
      flamme.dispose();
      return {
        beforeMutation,
        immediatelyAfterMutation,
        afterExplicitRefetch,
        networkCallsBeforeRefetch,
      };
    }

    const normalized = await observeAfterMutation(MODES[0]!);
    const document = await observeAfterMutation(MODES[1]!);

    expect(normalized).toEqual({
      beforeMutation: 'Pikachu',
      immediatelyAfterMutation: 'Raichu',
      afterExplicitRefetch: 'Raichu',
      networkCallsBeforeRefetch: 2,
    });
    expect(document).toEqual({
      beforeMutation: 'Pikachu',
      immediatelyAfterMutation: 'Pikachu',
      afterExplicitRefetch: 'Raichu',
      networkCallsBeforeRefetch: 2,
    });
  });
});
