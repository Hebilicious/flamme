// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, ref } from 'vue';

import type { Artifact, RefetchTargetSpec } from '@flamme-graphql/runtime';

import {
  FLAMME_DEVTOOLS_TIMELINE_ID,
  buildInspectorState,
  buildInspectorTree,
  createDevtoolsTracker,
  extractDevtoolsSnapshot,
  setupFlammeDevtools,
  type DevtoolsHookLike,
  type DevtoolsPluginApiLike,
} from '../src/devtools.js';
import { createFlamme, useFragment, useQuery } from '../src/index.js';
import { createMockClient, mockFragment, mountWithFlamme, requestLog } from '../src/testing.js';
import { Info, infoPayload, type SpriteInfo$key } from './fakes/artifacts.js';

const SECRET_TOKEN = 'flamme-super-secret-token-999';

const SecretSearchQuery: Artifact<
  'query',
  { readonly species: { readonly id: number; readonly name: string } | null },
  { readonly id: number; readonly token: string }
> = {
  name: 'SecretSearch',
  kind: 'query',
  hash: 'secret-search-causality-hash',
  raw: 'query SecretSearch($id: Int!, $token: String!) { species(id: $id, token: $token) { id name } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  input: {
    fields: { id: 'Int!', token: 'String!' },
    types: {},
    defaults: {},
    runtimeScalars: {},
  },
  selection: {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id, token: $token)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  },
};

const NODE_TARGET: RefetchTargetSpec = {
  field: 'node',
  argName: 'id',
  argType: 'ID!',
  keyField: 'id',
  targetType: 'Species',
  inlineFragment: true,
};

const RefetchableSpriteCompanion: Artifact<'query'> = {
  name: 'SpriteCard_Refetch_Query',
  kind: 'query',
  hash: 'sprite-card-refetch-hash',
  raw: 'query SpriteCard_Refetch_Query($id: ID!) { node(id: $id) { __typename ... on Species { id name } } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  refetchTarget: NODE_TARGET,
  input: { fields: { id: 'ID!' }, types: {}, defaults: {}, runtimeScalars: {} },
  selection: {
    fields: {
      node: {
        type: 'Node',
        modifiers: 'Node',
        keyRaw: 'node(id: $id)',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          },
        },
        abstractFields: {
          Species: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
        },
      },
    },
  },
};

const RefetchableSpriteFragment: Artifact<
  'fragment',
  { readonly id: number; readonly name: string },
  never,
  SpriteInfo$key
> = {
  name: 'SpriteInfo',
  kind: 'fragment',
  hash: 'sprite-card-frag-hash',
  raw: 'fragment SpriteInfo on Species { id name }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  refetchTarget: NODE_TARGET,
  refetchArtifact: RefetchableSpriteCompanion,
  selection: {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    },
  },
};

afterEach(() => {
  vi.useRealTimers();
});

describe('Vue causal triggers and DevTools causality', () => {
  it('tags mount, variables (names only, no secret values), enabled, refetch, poll, focus, and reconnect', async () => {
    vi.useFakeTimers();
    const mock = createMockClient({ keys: { Species: ['id'] } });
    const log = requestLog(mock);

    mock.respond(SecretSearchQuery, (request) => ({
      data: {
        species: {
          __typename: 'Species',
          id: Number(request.variables['id']),
          name: `Species-${String(request.variables['id'])}`,
        },
      },
    }));

    const id = ref(1);
    const token = ref('initial-token');
    const enabled = ref(false);
    let refetchQuery: (() => Promise<void>) | undefined;

    const QueryHarness = defineComponent({
      setup() {
        const handle = useQuery(SecretSearchQuery, () => ({ id: id.value, token: token.value }), {
          enabled,
          pollInterval: 1000,
          refetchOnFocus: true,
          refetchOnReconnect: true,
        });
        refetchQuery = () => handle.refetch();
        return () => h('div', handle.data.value?.species?.name ?? 'idle');
      },
    });

    const mounted = mountWithFlamme(QueryHarness, { client: mock });
    expect(log.entries).toHaveLength(0);

    enabled.value = true;
    await mounted.waitFor(() => log.entries.length === 1);
    expect(log.entries[0]?.cause).toEqual({ reason: 'enabled' });

    id.value = 2;
    token.value = SECRET_TOKEN;
    await mounted.waitFor(() => log.entries.length === 2);
    expect(log.entries[1]?.cause).toEqual({
      reason: 'variables',
      changedVariables: ['id', 'token'],
    });
    expect(JSON.stringify(log.entries)).not.toContain(SECRET_TOKEN);
    expect(log.sent[1]).toBe('SecretSearch [variables(id,token)] -> network (#2)');

    await refetchQuery?.();
    await mounted.waitFor(() => log.entries.length === 3);
    expect(log.entries[2]?.cause.reason).toBe('refetch');

    vi.advanceTimersByTime(1000);
    await mounted.waitFor(() => log.entries.length === 4);
    expect(log.entries[3]?.cause.reason).toBe('poll');

    window.dispatchEvent(new Event('focus'));
    await mounted.waitFor(() => log.entries.length === 5);
    expect(log.entries[4]?.cause.reason).toBe('focus');

    window.dispatchEvent(new Event('online'));
    await mounted.waitFor(() => log.entries.length === 6);
    expect(log.entries[5]?.cause.reason).toBe('reconnect');

    mounted.unmount();

    const mountMock = createMockClient({ keys: { Species: ['id'] } });
    const mountLog = requestLog(mountMock);
    mountMock.respond(Info, { data: infoPayload({ id: 25 }) });

    const MountOnly = defineComponent({
      setup() {
        const handle = useQuery(Info, { id: 25 });
        return () =>
          h(
            'span',
            typeof handle.data.value?.species?.name === 'string'
              ? handle.data.value.species.name
              : 'loading',
          );
      },
    });
    const mountedInitial = mountWithFlamme(MountOnly, { client: mountMock });
    await mountedInitial.waitFor(() => mountLog.entries.length === 1);
    expect(mountLog.entries[0]?.cause.reason).toBe('mount');
    expect(mountLog.sent).toEqual(['Info [mount] -> network (#1)']);

    mountedInitial.unmount();
    mountLog.stop();
    mountMock.dispose();
    log.stop();
    mock.dispose();
  });

  it('tags useFragment().refetch() with reason refetch', async () => {
    const mock = createMockClient({ keys: { Species: ['id'] } });
    const log = requestLog(mock);
    const key = mockFragment(mock, RefetchableSpriteFragment, { id: 25, name: 'Pikachu' });

    mock.respond(RefetchableSpriteCompanion, {
      data: { node: { __typename: 'Species', id: 25, name: 'Raichu' } },
    });

    let refetchFrag: (() => Promise<void>) | undefined;
    const Card = defineComponent({
      props: {
        species: { type: Object as () => SpriteInfo$key, required: true },
      },
      setup(props) {
        const handle = useFragment(() => props.species, RefetchableSpriteFragment);
        refetchFrag = () => handle.refetch();
        return () => h('span', handle.data.value?.name ?? '');
      },
    });

    const mounted = mountWithFlamme(Card, { client: mock, props: { species: key } });
    expect(mounted.text()).toBe('Pikachu');
    await refetchFrag?.();
    await mounted.waitFor(() => mounted.text() === 'Raichu');

    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]?.cause.reason).toBe('refetch');
    expect(log.entries[0]?.outcome).toBe('network');

    mounted.unmount();
    log.stop();
    mock.dispose();
  });

  it('exposes causal metadata, changed variable names, and after links in Vue DevTools snapshots, inspector, and timeline', async () => {
    const mock = createMockClient({ keys: { Species: ['id'] }, unmatched: 'park' });
    const timelineEvents: {
      readonly title: string;
      readonly subtitle?: string;
      readonly data: Readonly<Record<string, unknown>>;
    }[] = [];

    const hook: DevtoolsHookLike = {
      emit(_event, _descriptor, setupFn) {
        const api: DevtoolsPluginApiLike = {
          addInspector: () => undefined,
          addTimelineLayer: () => undefined,
          addTimelineEvent: ({ layerId, event }) => {
            if (layerId === FLAMME_DEVTOOLS_TIMELINE_ID) {
              timelineEvents.push({
                title: event.title,
                ...(event.subtitle === undefined ? {} : { subtitle: event.subtitle }),
                data: event.data,
              });
            }
          },
          sendInspectorTree: () => undefined,
          sendInspectorState: () => undefined,
          on: {
            getInspectorTree: () => undefined,
            getInspectorState: () => undefined,
          },
        };
        setupFn(api);
      },
    };

    const flamme = createFlamme({ client: mock.client, devtools: false });
    const tracker = createDevtoolsTracker();
    const app = createApp({ render: () => null });
    const handle = setupFlammeDevtools(
      app,
      [{ name: 'default', client: mock.client, local: null, tracker }],
      { hook },
    );

    const first = mock.client.query(SecretSearchQuery, {
      variables: { id: 10, token: SECRET_TOKEN },
      cause: { reason: 'variables', changedVariables: ['id', 'token'] },
    });
    const joined = mock.client.query(SecretSearchQuery, {
      variables: { id: 10, token: SECRET_TOKEN },
      cause: { reason: 'refetch' },
    });
    mock.respond(SecretSearchQuery, {
      data: { species: { __typename: 'Species', id: 10, name: 'Caterpie' } },
    });
    await Promise.all([first, joined]);

    const snapshot = extractDevtoolsSnapshot([
      { name: 'default', client: mock.client, local: null, tracker },
    ]);
    const ops = snapshot.clients[0]?.recentOperations ?? [];
    const leaderOp = ops.find((op) => op.outcome === 'network');
    const dedupedOp = ops.find((op) => op.outcome === 'deduped');

    expect(leaderOp).toBeDefined();
    expect(dedupedOp).toBeDefined();
    expect(leaderOp?.correlationId).toBe(1);
    expect(leaderOp?.cause).toEqual({ reason: 'variables', changedVariables: ['id', 'token'] });
    expect(leaderOp?.causes?.map((cause) => cause.reason)).toEqual(['variables', 'refetch']);
    expect(dedupedOp?.after).toBe(1);

    const tree = buildInspectorTree(snapshot);
    const operationsSection = tree.find((node) => node.id === 'operations');
    const dedupedNode = operationsSection?.children?.find(
      (node) => node.id === `op:${String(dedupedOp?.id)}`,
    );
    expect(dedupedNode?.tags?.some((entry) => entry.label === 'after #1')).toBe(true);
    expect(dedupedNode?.tags?.some((entry) => entry.label === 'deduped')).toBe(true);

    const leaderState = buildInspectorState(snapshot, `op:${String(leaderOp?.id)}`);
    const causalityFields = leaderState['Causality'] ?? [];
    expect(causalityFields.find((field) => field.key === 'reason')?.value).toBe('variables');
    expect(causalityFields.find((field) => field.key === 'changedVariables')?.value).toEqual([
      'id',
      'token',
    ]);
    expect(JSON.stringify(causalityFields)).not.toContain(SECRET_TOKEN);

    const dedupedTimeline = timelineEvents.find((event) => event.data['outcome'] === 'deduped');
    expect(dedupedTimeline?.subtitle).toBe('refetch -> deduped');
    expect(dedupedTimeline?.data['after']).toBe(1);

    handle.dispose();
    flamme.dispose();
    mock.dispose();
  });
});
