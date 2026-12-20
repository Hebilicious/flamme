import { describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, Suspense } from 'vue';

import {
  createClient,
  fragmentKey,
  type Artifact,
  type FragmentRef,
  type IncrementalPatch,
  type RefetchTargetSpec,
  type TransportRequest,
} from '@flamme-graphql/runtime';

import { createFlamme, Deferred, useFragment, useQuery } from '../src/index.js';

interface UserCardData {
  readonly id: string;
  readonly name: string;
  readonly bio: string;
}

interface UserCardKey {
  readonly ' $fragments': {
    readonly UserCard: FragmentRef;
  };
}

interface UserBioData {
  readonly id: string;
  readonly bio: string;
}

interface UserBioKey {
  readonly ' $fragments': {
    readonly UserBio: FragmentRef;
  };
}

interface ProfileData {
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly ' $fragments': {
      readonly UserBio: FragmentRef;
    };
  } | null;
}

const settle = (): Promise<void> =>
  Array.from({ length: 8 }).reduce<Promise<void>>(
    (chain) => chain.then(() => Promise.resolve()).then(() => nextTick()),
    Promise.resolve(),
  );

async function* serverBioPatches(): AsyncGenerator<IncrementalPatch> {
  await Promise.resolve();
  yield {
    path: ['user'],
    label: 'bio',
    data: { bio: 'Deferred bio text' },
    hasNext: false,
  };
}

function userTarget(withNodes: boolean): RefetchTargetSpec {
  return {
    field: 'node',
    keyField: 'id',
    argName: 'id',
    argType: 'ID!',
    targetType: 'User',
    inlineFragment: true,
    ...(withNodes ? { batchField: 'nodes', batchArg: 'ids', batchArgType: '[ID!]!' } : {}),
  };
}

function userCardCompanion(withNodes: boolean): Artifact<'query'> {
  return {
    name: 'UserCard_Refetch_Query',
    kind: 'query',
    hash: 'user-card-refetch-hash',
    raw: 'query UserCard_Refetch_Query($id: ID!) { node(id: $id) { ... on User { __typename id name bio } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: userTarget(withNodes),
    input: {
      fields: { id: 'ID!' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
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
            User: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                bio: { type: 'String', modifiers: 'String!', keyRaw: 'bio', visible: true },
              },
            },
          },
        },
      },
    },
  };
}

function userCardFragment(
  withNodes = true,
): Artifact<'fragment', UserCardData, never, UserCardKey> {
  const companion = userCardCompanion(withNodes);
  return {
    name: 'UserCard',
    kind: 'fragment',
    hash: 'user-card-v2-hash',
    raw: 'fragment UserCard on User { __typename id name bio }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    refetchArtifact: companion,
    refetchTarget: userTarget(withNodes),
    selection: {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        bio: { type: 'String', modifiers: 'String!', keyRaw: 'bio', visible: true },
      },
    },
  };
}

function userBioCompanion(): Artifact<'query'> {
  return {
    name: 'UserBio_Refetch_Query',
    kind: 'query',
    hash: 'user-bio-refetch-hash',
    raw: 'query UserBio_Refetch_Query($id: ID!) { node(id: $id) { ... on User { __typename id bio } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: userTarget(true),
    input: {
      fields: { id: 'ID!' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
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
            User: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                bio: { type: 'String', modifiers: 'String!', keyRaw: 'bio', visible: true },
              },
            },
          },
        },
      },
    },
  };
}

function userBioFragment(): Artifact<'fragment', UserBioData, never, UserBioKey> {
  const companion = userBioCompanion();
  return {
    name: 'UserBio',
    kind: 'fragment',
    hash: 'user-bio-hash',
    raw: 'fragment UserBio on User { __typename id bio }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    refetchArtifact: companion,
    refetchTarget: userTarget(true),
    selection: {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        bio: { type: 'String', modifiers: 'String!', keyRaw: 'bio', visible: true },
      },
    },
  };
}

function profileQueryArtifact(mode: 'server' | 'client'): Artifact<'query', ProfileData> {
  const deferSpec = {
    label: 'bio',
    path: ['user'],
    kind: 'fragment' as const,
    fragment: 'UserBio',
    ...(mode === 'client' ? { client: true } : {}),
  };
  return {
    name: 'Profile',
    kind: 'query',
    hash: `profile-${mode}-hash`,
    raw:
      mode === 'server'
        ? 'query Profile($id: ID!) { user(id: $id) { __typename id name ...UserBio @defer(label: "bio") } }'
        : 'query Profile($id: ID!) { user(id: $id) { __typename id name } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    deferred: [deferSpec],
    ...(mode === 'client' ? { clientDeferredArtifacts: { UserBio: userBioCompanion() } } : {}),
    input: {
      fields: { id: 'ID!' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    selection: {
      fields: {
        user: {
          type: 'User',
          modifiers: 'User',
          keyRaw: 'user(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              bio: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: 'bio',
                visible: false,
                defer: deferSpec,
              },
            },
            fragments: {
              UserBio: {
                arguments: {},
                defer: deferSpec,
              },
            },
          },
        },
      },
    },
  };
}

function refFor(id: string): UserCardKey {
  return { [fragmentKey]: { UserCard: { parent: `User:${id}`, variables: {} } } };
}

describe('missing-field recovery and client-mode @defer (FLM-11)', () => {
  it('simulated HMR edit fetches only the newly added field, for only mounted records, in one batched request', async () => {
    const requests: TransportRequest[] = [];
    const flamme = createFlamme({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        const rawIds = request.variables['ids'];
        const ids = Array.isArray(rawIds) ? rawIds.map(String) : [];
        return Promise.resolve({
          data: {
            nodes: ids.map((id) => ({
              __typename: 'User',
              id,
              bio: `Bio for ${id}`,
            })),
          },
        });
      },
    });

    const oldSelection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      },
    };
    for (const id of ['1', '2', '3', '4']) {
      flamme.client.cache.write({
        selection: oldSelection,
        parent: `User:${id}`,
        data: { __typename: 'User', id, name: `User ${id}` },
        variables: {},
      });
    }

    const updatedFragment = userCardFragment(true);
    const Card = defineComponent({
      props: { user: { type: Object as () => UserCardKey, required: true } },
      setup(props) {
        const { data } = useFragment(() => props.user, updatedFragment, { fetchMissing: true });
        return () => h('li', `${data.value?.name}:${data.value?.bio ?? 'missing'}`);
      },
    });

    const App = defineComponent({
      setup() {
        return () =>
          h('ul', [
            h(Card, { user: refFor('1') }),
            h(Card, { user: refFor('2') }),
            h(Card, { user: refFor('3') }),
          ]);
      },
    });

    const host = document.createElement('div');
    const app = createApp(App);
    app.use(flamme.plugin);
    app.mount(host);
    await settle();

    expect(requests).toHaveLength(1);
    const sent = requests[0]!;
    expect(sent.query).toContain('nodes(ids: $ids)');
    expect(sent.query).toContain('bio');
    expect(sent.query).not.toMatch(/\bname\b/);
    expect(sent.variables).toEqual({ ids: ['1', '2', '3'] });
    expect(host.textContent).toBe('User 1:Bio for 1User 2:Bio for 2User 3:Bio for 3');
    expect(flamme.client.cache.storage.resolve('User:4', 'bio').found).toBe(false);

    app.unmount();
    flamme.dispose();
  });

  it('falls back to aliased node() fields in one document when the schema lacks nodes(ids:)', async () => {
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            _n0: { __typename: 'User', id: '1', bio: 'Aliased 1' },
            _n1: { __typename: 'User', id: '2', bio: 'Aliased 2' },
          },
        });
      },
    });

    const frag = userCardFragment(false);
    for (const id of ['1', '2']) {
      client.cache.write({
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
        parent: `User:${id}`,
        data: { __typename: 'User', id, name: `U${id}` },
        variables: {},
      });
    }

    await Promise.all([
      client.fetchMissingFields(frag, { parent: 'User:1', variables: {} }),
      client.fetchMissingFields(frag, { parent: 'User:2', variables: {} }),
    ]);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('_n0: node(id: $id_0)');
    expect(requests[0]?.query).toContain('_n1: node(id: $id_1)');
    expect(requests[0]?.query).not.toMatch(/\bname\b/);
    expect(client.readFragment(frag, { parent: 'User:1', variables: {} }).data?.bio).toBe(
      'Aliased 1',
    );
    expect(client.readFragment(frag, { parent: 'User:2', variables: {} }).data?.bio).toBe(
      'Aliased 2',
    );
    client.dispose();
  });

  it('never loops when a field remains missing after a successful fetch and warns in dev', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const requests: TransportRequest[] = [];
      const flamme = createFlamme({
        keys: { User: ['id'] },
        fetch: (request) => {
          requests.push(request);
          return Promise.resolve({
            data: { node: { __typename: 'User', id: '1' } },
          });
        },
      });
      flamme.client.cache.write({
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
        parent: 'User:1',
        data: { __typename: 'User', id: '1', name: 'Alice' },
        variables: {},
      });

      const frag = userCardFragment(true);
      let lastPartial = false;
      const Card = defineComponent({
        setup() {
          const { data, partial } = useFragment(refFor('1'), frag, { fetchMissing: true });
          return () => {
            lastPartial = partial.value;
            return h('div', `${data.value?.name}:${partial.value}`);
          };
        },
      });
      const host = document.createElement('div');
      const app = createApp(Card);
      app.use(flamme.plugin);
      app.mount(host);
      await settle();

      await flamme.client.fetchMissingFields(frag, { parent: 'User:1', variables: {} });
      await settle();

      expect(requests).toHaveLength(1);
      expect(lastPartial).toBe(true);
      expect(
        warn.mock.calls.some((call) => String(call[0]).includes('still missing field(s)')),
      ).toBe(true);

      app.unmount();
      flamme.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('suspends inside <Suspense> when awaited with fetchMissing: true', async () => {
    const flamme = createFlamme({
      keys: { User: ['id'] },
      fetch: () =>
        Promise.resolve({
          data: { node: { __typename: 'User', id: '1', bio: 'Suspended bio' } },
        }),
    });
    flamme.client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'User:1',
      data: { __typename: 'User', id: '1', name: 'Alice' },
      variables: {},
    });

    const frag = userCardFragment(true);
    const AsyncCard = defineComponent({
      async setup() {
        const { data } = await useFragment(refFor('1'), frag, { fetchMissing: true });
        return () => h('p', `${data.value?.name} - ${data.value?.bio}`);
      },
    });
    const Root = defineComponent({
      setup() {
        return () =>
          h(Suspense, null, {
            default: () => h(AsyncCard),
            fallback: () => h('span', 'loading'),
          });
      },
    });

    const host = document.createElement('div');
    const app = createApp(Root);
    app.use(flamme.plugin);
    app.mount(host);
    await settle();

    expect(host.textContent).toBe('Alice - Suspended bio');
    app.unmount();
    flamme.dispose();
  });

  it('client-mode @defer produces the same rendered result and cache state as server-mode @defer', async () => {
    async function runMode(mode: 'server' | 'client') {
      const requests: TransportRequest[] = [];
      const flamme = createFlamme({
        keys: { User: ['id'] },
        fetch: (request) => {
          requests.push(request);
          if (mode === 'server') {
            return Promise.resolve({
              data: { user: { __typename: 'User', id: '1', name: 'Ada' } },
              hasNext: true,
              patches: serverBioPatches(),
            });
          }
          if (request.operationName === 'Profile') {
            return Promise.resolve({
              data: { user: { __typename: 'User', id: '1', name: 'Ada' } },
            });
          }
          return Promise.resolve({
            data: { node: { __typename: 'User', id: '1', bio: 'Deferred bio text' } },
          });
        },
      });

      const bioFrag = userBioFragment();
      const queryDoc = profileQueryArtifact(mode);

      const BioChild = defineComponent({
        props: { user: { type: Object as () => UserBioKey, required: true } },
        setup(props) {
          const { data } = useFragment(() => props.user, bioFrag);
          return () => h('span', data.value?.bio ?? '');
        },
      });

      const Page = defineComponent({
        setup() {
          const query = useQuery(queryDoc, { id: '1' });
          return () =>
            h('article', [
              h('h1', query.data.value?.user?.name ?? ''),
              query.data.value?.user
                ? h(
                    Deferred,
                    { result: query, label: 'bio' },
                    {
                      default: () => h(BioChild, { user: query.data.value!.user! }),
                      fallback: () => h('em', 'loading-bio'),
                    },
                  )
                : null,
            ]);
        },
      });

      const host = document.createElement('div');
      const app = createApp(Page);
      app.use(flamme.plugin);
      app.mount(host);
      await settle();

      const html = host.innerHTML;
      const snapshot = flamme.client.serialize();
      app.unmount();
      flamme.dispose();
      return { html, records: snapshot.records, links: snapshot.links, requests };
    }

    const server = await runMode('server');
    const client = await runMode('client');

    expect(client.html).toBe(server.html);
    expect(client.html).toContain('Ada');
    expect(client.html).toContain('Deferred bio text');
    expect(client.records).toEqual(server.records);
    expect(client.links).toEqual(server.links);
    expect(client.requests).toHaveLength(2);
    expect(client.requests[0]?.query).not.toContain('@defer');
  });

  it('aborts in-flight recovery and drops late Account A responses after cache.clearData()', async () => {
    let releaseStale: (() => void) | undefined;
    let releaseFresh: (() => void) | undefined;
    let sawAbort = false;
    let callCount = 0;
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (_request, signal) => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              sawAbort = true;
            });
            releaseStale = () => {
              resolve({
                data: { node: { __typename: 'User', id: '1', bio: 'Account A secret bio' } },
              });
            };
          });
        }
        return new Promise((resolve) => {
          releaseFresh = () => {
            resolve({
              data: { node: { __typename: 'User', id: '1', bio: 'Account B fresh bio' } },
            });
          };
        });
      },
    });

    client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'User:1',
      data: { __typename: 'User', id: '1', name: 'Account A' },
      variables: {},
    });

    const frag = userCardFragment(false);
    const stalePending = client.fetchMissingFields(frag, { parent: 'User:1', variables: {} });
    await settle();

    client.cache.clearData();
    expect(sawAbort).toBe(true);

    client.cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'User:1',
      data: { __typename: 'User', id: '1', name: 'Account B' },
      variables: {},
    });

    const freshPending = client.fetchMissingFields(frag, { parent: 'User:1', variables: {} });
    await settle();

    releaseStale?.();
    await stalePending;
    expect(client.cache.storage.get('User:1', 'bio')).toBeUndefined();

    const dedupedFresh = client.fetchMissingFields(frag, { parent: 'User:1', variables: {} });
    await settle();
    expect(callCount).toBe(2);

    releaseFresh?.();
    await Promise.all([freshPending, dedupedFresh]);

    expect(client.cache.storage.get('User:1', 'name')).toBe('Account B');
    expect(client.cache.storage.get('User:1', 'bio')).toBe('Account B fresh bio');
    client.dispose();
  });

  it('prevents infinite loops on nested missing fields and omits unused fragment variables', async () => {
    const requests: TransportRequest[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const companion: Artifact<'query'> = {
      name: 'UserDetails_Refetch_Query',
      kind: 'query',
      hash: 'user-details-refetch-hash',
      raw: 'query UserDetails_Refetch_Query($id: ID!, $locale: String = "en") { node(id: $id) { ... on User { __typename id profile { __typename id bio } greeting(locale: $locale) } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      refetchTarget: userTarget(false),
      input: {
        fields: { id: 'ID!', locale: 'String' },
        types: {},
        defaults: { locale: 'en' },
        runtimeScalars: {},
      },
      selection: { fields: {} },
    };
    const frag: Artifact<'fragment'> = {
      name: 'UserDetails',
      kind: 'fragment',
      hash: 'user-details-frag-hash',
      raw: 'fragment UserDetails on User { __typename id profile { __typename id bio } greeting(locale: $locale) }',
      rootType: 'User',
      stripVariables: [],
      pluginData: {},
      refetchArtifact: companion,
      refetchTarget: userTarget(false),
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          greeting: {
            type: 'String',
            modifiers: 'String!',
            keyRaw: 'greeting(locale:$locale)',
            visible: true,
          },
          profile: {
            type: 'Profile',
            modifiers: 'Profile',
            keyRaw: 'profile',
            visible: true,
            selection: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                bio: { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true },
              },
            },
          },
        },
      },
    };

    try {
      const client = createClient({
        keys: { User: ['id'], Profile: ['id'] },
        fetch: (request) => {
          requests.push(request);
          return Promise.resolve({
            data: {
              node: { __typename: 'User', id: '1', profile: { __typename: 'Profile', id: 'p1' } },
            },
          });
        },
      });
      client.cache.write({
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            greeting: {
              type: 'String',
              modifiers: 'String!',
              keyRaw: 'greeting(locale:$locale)',
              visible: true,
            },
            profile: {
              type: 'Profile',
              modifiers: 'Profile',
              keyRaw: 'profile',
              visible: true,
              selection: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                },
              },
            },
          },
        },
        parent: 'User:1',
        data: {
          __typename: 'User',
          id: '1',
          greeting: 'Bonjour',
          profile: { __typename: 'Profile', id: 'p1' },
        },
        variables: { locale: 'fr' },
      });

      await client.fetchMissingFields(frag, { parent: 'User:1', variables: { locale: 'fr' } });
      await client.fetchMissingFields(frag, { parent: 'User:1', variables: { locale: 'fr' } });

      expect(requests).toHaveLength(1);
      expect(requests[0]?.query).not.toContain('$locale');
      expect(requests[0]?.variables).toEqual({ id: '1' });
      expect(warn).toHaveBeenCalledTimes(1);
      client.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('preserves deferred-only variables and propagates GraphQL errors in client-mode @defer', async () => {
    const requests: TransportRequest[] = [];
    const bioCompanion: Artifact<'query'> = {
      name: 'LocalizedBio_Refetch_Query',
      kind: 'query',
      hash: 'localized-bio-refetch-hash',
      raw: 'query LocalizedBio_Refetch_Query($id: ID!, $locale: String = "en") { node(id: $id) { ... on User { __typename id bio(locale: $locale) } } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      refetchTarget: userTarget(false),
      input: {
        fields: { id: 'ID!', locale: 'String' },
        types: {},
        defaults: { locale: 'en' },
        runtimeScalars: {},
      },
      selection: {
        fields: {
          node: {
            type: 'Node',
            modifiers: 'Node',
            keyRaw: 'node(id: $id)',
            visible: true,
            abstractFields: {
              User: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                  bio: {
                    type: 'String',
                    modifiers: 'String',
                    keyRaw: 'bio(locale:$locale)',
                    visible: true,
                  },
                },
              },
            },
          },
        },
      },
    };
    const queryDoc: Artifact<'query'> = {
      name: 'LocalizedProfile',
      kind: 'query',
      hash: 'localized-profile-hash',
      raw: 'query LocalizedProfile($id: ID!) { user(id: $id) { __typename id name } }',
      rootType: 'Query',
      stripVariables: ['locale'],
      pluginData: {},
      input: {
        fields: { id: 'ID!', locale: 'String' },
        types: {},
        defaults: { locale: 'en' },
        runtimeScalars: {},
      },
      deferred: [
        { label: 'bio', path: ['user'], kind: 'fragment', fragment: 'LocalizedBio', client: true },
      ],
      clientDeferredArtifacts: { LocalizedBio: bioCompanion },
      selection: {
        fields: {
          user: {
            type: 'User',
            modifiers: 'User',
            keyRaw: 'user(id:$id)',
            visible: true,
            selection: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
              fragments: {
                LocalizedBio: {
                  arguments: { locale: { kind: 'Variable', name: 'locale' } },
                  defer: { label: 'bio', path: ['user'], kind: 'fragment', client: true },
                },
              },
            },
          },
        },
      },
    };

    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        if (request.operationName === 'LocalizedProfile') {
          return Promise.resolve({
            data: { user: { __typename: 'User', id: '1', name: 'Ada' } },
          });
        }
        return Promise.resolve({
          data: { node: { __typename: 'User', id: '1', bio: 'Biographie' } },
          errors: [{ message: 'partial bio warning' }],
        });
      },
    });

    const outcome = await client.query(queryDoc, { variables: { id: '1', locale: 'fr' } });

    expect(requests).toHaveLength(2);
    expect(requests[0]?.variables).toEqual({ id: '1' });
    expect(requests[1]?.variables).toEqual({ id: '1', locale: 'fr' });
    expect(outcome.errors).toEqual([{ message: 'partial bio warning' }]);
    client.dispose();
  });
});
