import { assert, asyncProperty, string } from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import {
  createClient,
  NetworkError,
  PendingValue,
  type Artifact,
  type Client,
  type FragmentReference,
  type QueryResult,
  type RefetchTargetSpec,
  type TransportRequest,
  type TransportResponse,
} from '../src/index.js';
import { ensureClientMissingBatcher } from '../src/client-refetch.js';
import { markLoadingFrame } from '../src/loading.js';
import {
  activeClientDeferredSpecs,
  extractKeyValue,
  fetchClientDeferredSpec,
  isClientDeferredReference,
  markClientDeferredReference,
  sha256Hex,
} from '../src/missing.js';

const NODE_TARGET: RefetchTargetSpec = {
  field: 'node',
  argName: 'id',
  argType: 'ID!',
  keyField: 'id',
  targetType: 'User',
  inlineFragment: true,
  batchField: 'nodes',
  batchArg: 'ids',
  batchArgType: '[ID!]!',
};

const ALIAS_TARGET: RefetchTargetSpec = {
  field: 'userByInt',
  argName: 'userId',
  argType: 'Int!',
  keyField: 'id',
  targetType: 'User',
  inlineFragment: false,
};

function writeFields(
  client: Client,
  recordId: string,
  fields: Readonly<Record<string, unknown>>,
): void {
  const base = client.cache.storage.baseLayer();
  for (const [key, value] of Object.entries(fields)) {
    client.cache.storage.set(recordId, key, value, base);
  }
}

function writeLink(
  client: Client,
  recordId: string,
  field: string,
  target: string | readonly string[] | null,
): void {
  const base = client.cache.storage.baseLayer();
  client.cache.storage.setLink(recordId, field, target, base);
}

function makeUserCompanion(target: RefetchTargetSpec = NODE_TARGET): Artifact<'query'> {
  const selection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      bio: {
        type: 'String',
        modifiers: 'String',
        keyRaw: 'bio(locale: $locale, hint: "$notAVar \\"escaped\\"")',
        visible: true,
      },
      extra: {
        type: 'String',
        modifiers: 'String',
        keyRaw: 'extra(unused: $unused)',
        visible: true,
        directives: [
          {
            name: 'include',
            arguments: { if: { kind: 'Variable' as const, name: 'includeExtra' } },
          },
        ],
      },
    },
  };
  return {
    name: 'UserCard_Refetch_Query',
    kind: 'query',
    hash: 'user-card-refetch-1',
    raw: 'query UserCard_Refetch_Query($id: ID!, $locale: String = "en", $unused: String, $includeExtra: Boolean) { node(id: $id) { __typename ... on User { id name bio(locale: $locale) } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: target,
    input: {
      fields: {
        [target.argName]: target.argType,
        locale: 'String',
        unused: 'String',
        includeExtra: 'Boolean',
      },
      types: {},
      defaults: {
        locale: 'en',
      },
      runtimeScalars: {},
    },
    selection: {
      fields: {
        [target.field]: target.inlineFragment
          ? {
              type: 'Node',
              modifiers: 'Node',
              keyRaw: `${target.field}(${target.argName}: $${target.argName})`,
              visible: true,
              abstractFields: {
                User: selection,
              },
            }
          : {
              type: 'User',
              modifiers: 'User',
              keyRaw: `${target.field}(${target.argName}: $${target.argName})`,
              visible: true,
              selection,
            },
      },
    },
  };
}

function makeUserFragment(
  companion: Artifact<'query'> = makeUserCompanion(),
): Artifact<'fragment'> {
  return {
    name: 'UserCard',
    kind: 'fragment',
    hash: 'user-card-frag-1',
    raw: 'fragment UserCard on User { __typename id name bio(locale: $locale) }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    ...(companion.refetchTarget === undefined ? {} : { refetchTarget: companion.refetchTarget }),
    refetchArtifact: companion,
    selection: {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        bio: {
          type: 'String',
          modifiers: 'String',
          keyRaw: 'bio(locale: $locale, hint: "$notAVar \\"escaped\\"")',
          visible: true,
        },
        extra: {
          type: 'String',
          modifiers: 'String',
          keyRaw: 'extra(unused: $unused)',
          visible: true,
          directives: [
            {
              name: 'include',
              arguments: { if: { kind: 'Variable' as const, name: 'includeExtra' } },
            },
          ],
        },
      },
    },
  };
}

function makeNestedFragment(): Artifact<'fragment'> {
  const selection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      profile: {
        type: 'Profile',
        modifiers: 'Profile',
        keyRaw: 'profile',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            tagline: { type: 'String', modifiers: 'String', keyRaw: 'tagline', visible: true },
          },
        },
      },
      friends: {
        type: 'User',
        modifiers: '[User!]!',
        keyRaw: 'friends::paginated',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
            displayName: {
              type: 'String',
              modifiers: 'String',
              keyRaw: 'name',
              visible: true,
            },
          },
        },
      },
      meta: {
        type: 'UserMeta',
        modifiers: 'UserMeta',
        keyRaw: 'meta',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            badge: { type: 'String', modifiers: 'String', keyRaw: 'badge', visible: true },
            nested: {
              type: 'InnerMeta',
              modifiers: 'InnerMeta',
              keyRaw: 'nested',
              visible: true,
              selection: {
                fields: {
                  level: { type: 'Int', modifiers: 'Int', keyRaw: 'level', visible: true },
                },
              },
            },
          },
        },
      },
      detail: {
        type: 'Detail',
        modifiers: 'Detail',
        keyRaw: 'detail',
        visible: true,
        selection: {
          abstractFields: {
            '%other': {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              },
            },
            PublicDetail: {
              fields: {
                note: { type: 'String', modifiers: 'String', keyRaw: 'note', visible: true },
              },
            },
          },
        },
      },
    },
  };
  const companion: Artifact<'query'> = {
    name: 'NestedUser_Refetch_Query',
    kind: 'query',
    hash: 'nested-user-refetch-1',
    raw: 'query NestedUser_Refetch_Query($id: ID!) { node(id: $id) { __typename ... on User { id } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: NODE_TARGET,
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
          abstractFields: {
            User: selection,
          },
        },
      },
    },
  };
  return {
    name: 'NestedUser',
    kind: 'fragment',
    hash: 'nested-user-frag-1',
    raw: 'fragment NestedUser on User { id }',
    rootType: 'User',
    stripVariables: [],
    pluginData: {},
    refetchTarget: NODE_TARGET,
    refetchArtifact: companion,
    selection,
  };
}

interface DeferFeedData {
  readonly users: readonly { readonly id: string; readonly name: string }[];
}

function makeClientDeferQuery(companion: Artifact<'query'>): Artifact<'query', DeferFeedData> {
  return {
    name: 'FeedWithDefer',
    kind: 'query',
    hash: 'feed-defer-1',
    raw: 'query FeedWithDefer { users { __typename id name } }',
    rootType: 'Query',
    stripVariables: ['locale'],
    pluginData: {},
    input: {
      fields: { locale: 'String' },
      types: {},
      defaults: { locale: 'fr' },
      runtimeScalars: {},
    },
    deferred: [
      {
        label: 'bio',
        path: ['users'],
        kind: 'fragment',
        fragment: 'UserCard',
        client: true,
      },
    ],
    clientDeferredArtifacts: {
      UserCard: companion,
    },
    selection: {
      fields: {
        users: {
          type: 'User',
          modifiers: '[User!]!',
          keyRaw: 'users',
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
            fragments: {
              UserCard: {
                arguments: { locale: { kind: 'Variable', name: 'locale' } },
                defaults: {},
              },
            },
          },
        },
      },
    },
  };
}

describe('missing-field recovery and client-mode @defer (FLM-11)', () => {
  it('batches identical-selection records via nodes(ids:), dedupes same-tick requests, and strips unused variables', async () => {
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            nodes: [
              {
                __typename: 'User',
                id: '1',
                bio: 'Bio 1',
              },
              {
                __typename: 'User',
                id: '2',
                bio: 'Bio 2',
              },
            ],
          },
          errors: [
            { message: 'bio warning for user 2', path: ['nodes', 1, 'bio'] },
            { message: 'top-level notice' },
          ],
        });
      },
    });

    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Ada' });
    writeFields(client, 'User:2', { __typename: 'User', id: '2', name: 'Grace' });

    const fragment = makeUserFragment();
    const ref1 = { parent: 'User:1', variables: { includeExtra: false } };
    const ref2 = { parent: 'User:2', variables: { includeExtra: false } };
    const batcher = await ensureClientMissingBatcher(client);

    const [p1a, p1b, p2] = [
      batcher.enqueue(fragment, ref1),
      batcher.enqueue(fragment, ref1),
      batcher.enqueue(fragment, ref2),
    ];
    expect(p1a).toBe(p1b);

    const [errors1, errors2] = await Promise.all([p1a, p2]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('nodes(ids: $ids)');
    expect(requests[0]?.query).toContain('$locale: String');
    expect(requests[0]?.query).not.toContain('$unused');
    expect(requests[0]?.query).not.toContain('$notAVar:');
    expect(requests[0]?.variables).toEqual({
      ids: ['1', '2'],
      locale: 'en',
    });
    expect(errors1).toEqual([{ message: 'top-level notice' }]);
    expect(errors2).toEqual([{ message: 'bio warning for user 2', path: ['nodes', 1, 'bio'] }]);

    const r1 = client.readFragment(fragment, ref1);
    expect(r1.partial).toBe(false);
    expect(r1.data).toMatchObject({ id: '1', name: 'Ada', bio: 'Bio 1' });

    await client.fetchMissingFields(fragment, ref1);
    expect(requests).toHaveLength(1);

    client.dispose();
  });

  it('falls back to aliased root queries with non-inline targets, Int key extraction, and per-alias error attribution', async () => {
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            _n0: { __typename: 'User', id: 10, bio: 'Ten bio' },
            _n1: { __typename: 'User', id: 20, name: 'Twenty' },
          },
          errors: [{ message: 'second user err', path: ['_n1', 'name'] }],
        });
      },
    });

    expect(extractKeyValue(client.cache, 'User:42', ALIAS_TARGET)).toBe(42);
    expect(extractKeyValue(client.cache, 'Other:42', ALIAS_TARGET)).toBeUndefined();

    writeFields(client, 'User:10', { __typename: 'User', name: 'Ten' });
    writeFields(client, 'User:20', {
      __typename: 'User',
      'bio(hint:"$notAVar \\"escaped\\"",locale:"en")': 'Twenty bio',
    });

    const fragment = makeUserFragment(makeUserCompanion(ALIAS_TARGET));
    const batcher = await ensureClientMissingBatcher(client);
    const [e1, e2] = await Promise.all([
      batcher.enqueue(fragment, {
        parent: 'User:10',
        variables: { locale: 'en', includeExtra: false },
      }),
      batcher.enqueue(fragment, {
        parent: 'User:20',
        variables: { locale: 'en', includeExtra: false },
      }),
    ]);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('_n0: userByInt(userId: $userId_0)');
    expect(requests[0]?.query).toContain('_n1: userByInt(userId: $userId_1)');
    expect(requests[0]?.query).not.toContain('... on User');
    expect(requests[0]?.variables).toMatchObject({ userId_0: 10, userId_1: 20 });
    expect(e1).toEqual([]);
    expect(e2).toEqual([{ message: 'second user err', path: ['_n1', 'name'] }]);
    client.dispose();
  });

  it('recovers nested links, linked arrays, inline embedded objects, aliases, abstract branches, and stops missing-field loops', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'], Profile: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            node: {
              __typename: 'User',
              id: 'u1',
              profile: { __typename: 'Profile', id: 'p1' },
              friends: [{ __typename: 'User', id: 'f1', name: 'Friend One' }],
              meta: { __typename: 'UserMeta', badge: 'gold', nested: { level: 3 } },
              detail: { __typename: 'PublicDetail', note: 'hello' },
            },
          },
        });
      },
    });

    writeFields(client, 'Profile:p1', { __typename: 'Profile', id: 'p1' });
    writeFields(client, 'User:f1', { __typename: 'User', id: 'f1' });
    writeFields(client, 'User:u1', {
      __typename: 'User',
      id: 'u1',
      meta: { __typename: 'UserMeta', nested: {} },
    });
    writeLink(client, 'User:u1', 'profile', 'Profile:p1');
    writeLink(client, 'User:u1', 'friends::paginated', ['User:f1']);

    const fragment = makeNestedFragment();
    const ref = { parent: 'User:u1', variables: {} };
    await client.fetchMissingFields(fragment, ref);

    expect(requests).toHaveLength(1);
    const printed = requests[0]?.query ?? '';
    expect(printed).toContain('displayName: name');
    expect(printed).toContain('friends {');
    expect(printed).not.toContain('::paginated');
    expect(printed).toContain('... on PublicDetail');
    expect(printed).not.toContain('%other');
    const missingWarns = warnSpy.mock.calls.filter(([msg]) =>
      String(msg).includes('still missing field(s)'),
    );
    expect(missingWarns).toHaveLength(1);

    await client.fetchMissingFields(fragment, ref);
    expect(requests).toHaveLength(1);

    warnSpy.mockRestore();
    client.dispose();
  });

  it('isolates account switches mid-flush without stalling or clearing the next account dedupe entry', async () => {
    let resolveA!: (value: TransportResponse) => void;
    let resolveB!: (value: TransportResponse) => void;
    let call = 0;

    const client = createClient({
      keys: { User: ['id'] },
      fetch: () => {
        call += 1;
        if (call === 1) {
          return new Promise<TransportResponse>((resolve) => {
            resolveA = resolve;
          });
        }
        return new Promise<TransportResponse>((resolve) => {
          resolveB = resolve;
        });
      },
    });

    const fragment = makeUserFragment();
    const ref = { parent: 'User:1', variables: { locale: 'en', includeExtra: false } };
    const batcher = await ensureClientMissingBatcher(client);

    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Account A' });
    const reqA = batcher.enqueue(fragment, ref);
    await Promise.resolve();
    expect(call).toBe(1);

    client.cache.clearData();
    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Account B' });

    const reqB1 = batcher.enqueue(fragment, ref);
    await Promise.resolve();
    expect(call).toBe(2);

    resolveA({
      data: { node: { __typename: 'User', id: '1', bio: 'LEAKED FROM A' } },
    });
    expect(await reqA).toEqual([]);
    expect(client.readFragment(fragment, ref).partial).toBe(true);

    const reqB2 = batcher.enqueue(fragment, ref);
    expect(reqB2).toBe(reqB1);
    expect(call).toBe(2);

    resolveB({
      data: { node: { __typename: 'User', id: '1', bio: 'Account B bio' } },
    });
    expect(await reqB1).toEqual([]);
    const accountBRead = client.readFragment(fragment, ref);
    expect(accountBRead.partial).toBe(false);
    expect(accountBRead.data).toMatchObject({ bio: 'Account B bio' });
    client.dispose();
  });

  it('handles disabled clients, pending/aborted/missing-companion calls, transport errors, disposal, and refetchFragment', async () => {
    const companion = makeUserCompanion();
    const fragment = makeUserFragment(companion);
    const disabledClient = createClient({
      enabled: false,
      fetch: () => Promise.reject(new Error('should not fetch')),
    });
    await disabledClient.fetchMissingFields(fragment, { parent: 'User:1', variables: {} });
    disabledClient.dispose();

    const controller = new AbortController();
    controller.abort();
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        if (request.operationName === 'UserCard_Refetch_Query') {
          return Promise.resolve({
            data: { node: { __typename: 'User', id: '9', name: 'Nine', bio: 'Refetched' } },
          });
        }
        return Promise.reject(new Error('boom'));
      },
    });
    writeFields(client, 'User:9', { __typename: 'User', id: '9', name: 'Nine' });
    const batcher = await ensureClientMissingBatcher(client);
    const pendingRef: FragmentReference = markLoadingFrame({
      parent: 'User:9',
      variables: markLoadingFrame({ locale: PendingValue }),
    });

    expect(
      await batcher.enqueue(
        fragment,
        { parent: 'User:9', variables: {} },
        { signal: controller.signal },
      ),
    ).toEqual([]);
    expect(await batcher.enqueue(fragment, pendingRef)).toEqual([]);
    const bareFragment: Artifact<'fragment'> = {
      name: 'Bare',
      kind: 'fragment',
      hash: 'bare-1',
      raw: 'fragment Bare on User { id }',
      rootType: 'User',
      stripVariables: [],
      pluginData: {},
      selection: fragment.selection,
    };
    expect(await batcher.enqueue(bareFragment, { parent: 'User:9', variables: {} })).toEqual([]);

    await expect(
      client.fetchMissingFields(fragment, {
        parent: 'User:9',
        variables: { locale: 'en', includeExtra: false },
      }),
    ).rejects.toThrow('boom');

    const pendingRefetch = await client.refetchFragment(companion, pendingRef);
    expect(pendingRefetch.data).toBeNull();
    const refetched = await client.refetchFragment(companion, {
      parent: 'User:9',
      variables: { locale: 'en', includeExtra: false },
    });
    expect(refetched.data).toMatchObject({
      node: { id: '9', bio: 'Refetched' },
    });

    client.dispose();
    client.dispose();
    expect(await batcher.enqueue(fragment, { parent: 'User:9', variables: {} })).toEqual([]);
  });

  it('executes client-mode @defer targets, propagates GraphQL errors, wraps transport failures, and respects clearData', async () => {
    const ref = markClientDeferredReference({ parent: 'User:1', variables: {} });
    expect(isClientDeferredReference(ref)).toBe(true);
    expect(isClientDeferredReference({ parent: 'User:1', variables: {} })).toBe(false);

    const companion = makeUserCompanion();
    const query = makeClientDeferQuery(companion);
    expect(activeClientDeferredSpecs(query)).toHaveLength(1);
    expect(activeClientDeferredSpecs(companion)).toEqual([]);

    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        if (request.operationName === 'FeedWithDefer') {
          return Promise.resolve({
            data: {
              users: [
                { __typename: 'User', id: '1', name: 'Ada' },
                { __typename: 'User', id: '2', name: 'Grace' },
              ],
            },
          });
        }
        return Promise.resolve({
          data: {
            nodes: [
              { __typename: 'User', id: '1', bio: 'Bonjour Ada' },
              { __typename: 'User', id: '2', bio: 'Bonjour Grace' },
            ],
          },
          errors: [{ message: 'partial bio note', path: ['nodes', 0, 'bio'] }],
        });
      },
    });

    const result = await client.query(query, { variables: { locale: 'fr' } });
    expect(requests).toHaveLength(2);
    expect(requests[0]?.variables).toEqual({});
    expect(requests[1]?.variables).toEqual({ ids: ['1', '2'], locale: 'fr' });
    expect(result.hasNext).toBe(false);
    expect(result.deferred['bio']).toBe('ready');
    expect(result.errors).toEqual([{ message: 'partial bio note', path: ['nodes', 0, 'bio'] }]);

    const noSpecOutcome = await fetchClientDeferredSpec(
      client,
      await ensureClientMissingBatcher(client),
      query,
      { label: 'missing', path: ['users'], kind: 'fragment', client: true },
      {},
      new AbortController().signal,
    );
    expect(noSpecOutcome).toEqual({ errors: [] });
    client.dispose();

    const failingClient = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        if (request.operationName === 'FeedWithDefer') {
          return Promise.resolve({
            data: { users: [{ __typename: 'User', id: '1', name: 'Ada' }] },
          });
        }
        return Promise.reject(new Error('companion network down'));
      },
    });
    const failedStore = failingClient.observe({ artifact: query, variables: { locale: 'en' } });
    let failedSnap: QueryResult<DeferFeedData> | undefined;
    const offFail = failedStore.subscribe((next) => {
      failedSnap = next;
    });
    await failedStore.send({ variables: { locale: 'en' } });
    expect(failedSnap?.hasNext).toBe(false);
    expect(failedSnap?.errors?.[0]).toBeInstanceOf(NetworkError);
    offFail();
    failingClient.dispose();

    const runtimeErrClient = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        if (request.operationName === 'FeedWithDefer') {
          return Promise.resolve({
            data: { users: [{ __typename: 'User', id: '1', name: 'Ada' }] },
          });
        }
        return Promise.reject(new NetworkError('already wrapped'));
      },
    });
    const runtimeErrStore = runtimeErrClient.observe({
      artifact: query,
      variables: { locale: 'en' },
    });
    let runtimeErrSnap: QueryResult<DeferFeedData> | undefined;
    const offRt = runtimeErrStore.subscribe((next) => {
      runtimeErrSnap = next;
    });
    await runtimeErrStore.send({ variables: { locale: 'en' } });
    expect(runtimeErrSnap?.errors?.[0]).toBeInstanceOf(NetworkError);
    expect(runtimeErrSnap?.errors?.[0]?.message).toBe('already wrapped');
    offRt();
    runtimeErrClient.dispose();
  });

  it('returns attributed GraphQL errors from client.fetchMissingFields and preserves D2 hash integrity', async () => {
    const requests: TransportRequest[] = [];
    const companion = makeUserCompanion(NODE_TARGET);
    const fragment = makeUserFragment(companion);
    const client = createClient({
      keys: { User: ['id'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            nodes: [
              { __typename: 'User', id: '1', bio: null },
              { __typename: 'User', id: '2', bio: 'Grace bio' },
            ],
          },
          errors: [{ message: 'Bio forbidden', path: ['nodes', 0, 'bio'] }],
        });
      },
    });
    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Ada' });
    writeFields(client, 'User:2', { __typename: 'User', id: '2', name: 'Grace' });

    const [errors1, errors2] = await Promise.all([
      client.fetchMissingFields(fragment, { parent: 'User:1', variables: {} }),
      client.fetchMissingFields(fragment, { parent: 'User:2', variables: {} }),
    ]);

    expect(requests).toHaveLength(1);
    const sent = requests[0]!;
    const expectedHash = await webCryptoSha256(sent.query);
    expect(sent.hash).toBe(expectedHash);
    expect(sent.artifact.hash).toBe(expectedHash);
    expect(sent.hash).not.toBe(companion.hash);
    expect(errors1).toEqual([{ message: 'Bio forbidden', path: ['nodes', 0, 'bio'] }]);
    expect(errors2).toEqual([]);
    client.dispose();
  });

  it('uses the compiled companion artifact without mutating query text under persistedQueries', async () => {
    const companion = makeUserCompanion(NODE_TARGET);
    const fragment = makeUserFragment(companion);
    const strictRequests: TransportRequest[] = [];
    const strictClient = createClient({
      keys: { User: ['id'] },
      persistedQueries: { retryOnNotFound: false },
      fetch: (request) => {
        strictRequests.push(request);
        return Promise.resolve({
          data: {
            node: { __typename: 'User', id: String(request.variables['id']), bio: 'Strict bio' },
          },
        });
      },
    });
    writeFields(strictClient, 'User:1', { __typename: 'User', id: '1', name: 'Ada' });
    writeFields(strictClient, 'User:2', { __typename: 'User', id: '2', name: 'Grace' });

    await Promise.all([
      strictClient.fetchMissingFields(fragment, {
        parent: 'User:1',
        variables: { locale: 'en', includeExtra: false },
      }),
      strictClient.fetchMissingFields(fragment, {
        parent: 'User:2',
        variables: { locale: 'en', includeExtra: false },
      }),
    ]);

    expect(strictRequests).toHaveLength(2);
    for (const req of strictRequests) {
      expect(req.query).toBe(companion.raw);
      expect(req.operationName).toBe(companion.name);
      expect(req.hash).toBe(companion.hash);
      expect(req.artifact).toBe(companion);
      expect(req.persistedQuery).toEqual({
        mode: 'apq',
        hash: companion.hash,
        sendDocument: false,
        retryOnNotFound: false,
      });
    }
    expect(
      strictClient.readFragment(fragment, {
        parent: 'User:1',
        variables: { locale: 'en', includeExtra: false },
      }).data,
    ).toMatchObject({ id: '1', name: 'Ada', bio: 'Strict bio' });
    strictClient.dispose();

    const apqRequests: TransportRequest[] = [];
    const apqClient = createClient({
      keys: { User: ['id'] },
      persistedQueries: true,
      fetch: (request) => {
        apqRequests.push(request);
        if (request.persistedQuery?.sendDocument === false) {
          return Promise.resolve({ errors: [{ message: 'PersistedQueryNotFound' }] });
        }
        return Promise.resolve({
          data: { node: { __typename: 'User', id: '1', bio: 'APQ retried bio' } },
        });
      },
    });
    writeFields(apqClient, 'User:1', { __typename: 'User', id: '1', name: 'Ada' });
    const apqErrors = await apqClient.fetchMissingFields(fragment, {
      parent: 'User:1',
      variables: {},
    });
    expect(apqErrors).toEqual([]);
    expect(apqRequests).toHaveLength(2);
    expect(apqRequests[0]?.persistedQuery?.sendDocument).toBe(false);
    expect(apqRequests[1]?.persistedQuery?.sendDocument).toBe(true);
    expect(apqRequests[1]?.query).toBe(companion.raw);
    expect(apqRequests[1]?.hash).toBe(companion.hash);
    apqClient.dispose();
  });

  it('defaults fetchMissing to false consistently in both development and production', () => {
    try {
      vi.stubEnv('NODE_ENV', 'development');
      const devClient = createClient({ fetch: async () => ({ data: null }) });
      expect(devClient.config.fetchMissing).toBe(false);
      devClient.dispose();

      vi.stubEnv('NODE_ENV', 'production');
      const prodClient = createClient({ fetch: async () => ({ data: null }) });
      expect(prodClient.config.fetchMissing).toBe(false);
      prodClient.dispose();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('matches batchField results by normalized entity key across reordered and omitted rows', async () => {
    const moveTarget: RefetchTargetSpec = {
      field: 'move',
      argName: 'slug',
      argType: 'String!',
      keyField: 'slug',
      targetType: 'Move',
      inlineFragment: false,
      batchField: 'moves',
      batchArg: 'slugs',
      batchArgType: '[String!]',
    };
    const moveSelection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
        power: { type: 'Int', modifiers: 'Int', keyRaw: 'power', visible: true },
      },
    };
    const moveCompanion: Artifact<'query'> = {
      name: 'MoveCard_Refetch_Query',
      kind: 'query',
      hash: 'move-card-refetch',
      raw: 'query MoveCard_Refetch_Query($slug: String!) { move(slug: $slug) { __typename slug power } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      refetchTarget: moveTarget,
      selection: {
        fields: {
          move: {
            type: 'Move',
            modifiers: 'Move',
            keyRaw: 'move(slug: $slug)',
            visible: true,
            selection: moveSelection,
          },
        },
      },
    };
    const moveFragment: Artifact<'fragment'> = {
      name: 'MoveCard',
      kind: 'fragment',
      hash: 'move-card-frag',
      raw: 'fragment MoveCard on Move { slug power }',
      rootType: 'Move',
      stripVariables: [],
      pluginData: {},
      refetchTarget: moveTarget,
      refetchArtifact: moveCompanion,
      selection: moveSelection,
    };

    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { Move: ['slug'] },
      fetch: (request) => {
        requests.push(request);
        return Promise.resolve({
          data: {
            moves: [
              { __typename: 'Move', slug: 'surf', power: 90 },
              { __typename: 'Move', slug: 'tackle', power: 40 },
            ],
          },
          errors: [{ message: 'Surf power note', path: ['moves', 0, 'power'] }],
        });
      },
    });
    writeFields(client, 'Move:tackle', { __typename: 'Move', slug: 'tackle' });
    writeFields(client, 'Move:missing-move', { __typename: 'Move', slug: 'missing-move' });
    writeFields(client, 'Move:surf', { __typename: 'Move', slug: 'surf' });

    const [tackleErr, missingErr, surfErr] = await Promise.all([
      client.fetchMissingFields(moveFragment, { parent: 'Move:tackle', variables: {} }),
      client.fetchMissingFields(moveFragment, { parent: 'Move:missing-move', variables: {} }),
      client.fetchMissingFields(moveFragment, { parent: 'Move:surf', variables: {} }),
    ]);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('moves(slugs: $ids)');
    expect(requests[0]?.variables).toEqual({ ids: ['tackle', 'missing-move', 'surf'] });
    expect(
      client.readFragment(moveFragment, { parent: 'Move:tackle', variables: {} }).data,
    ).toEqual({
      slug: 'tackle',
      power: 40,
    });
    expect(
      client.readFragment(moveFragment, { parent: 'Move:missing-move', variables: {} }).partial,
    ).toBe(true);
    expect(client.readFragment(moveFragment, { parent: 'Move:surf', variables: {} }).data).toEqual({
      slug: 'surf',
      power: 90,
    });
    expect(tackleErr).toEqual([]);
    expect(missingErr).toEqual([]);
    expect(surfErr).toEqual([{ message: 'Surf power note', path: ['moves', 0, 'power'] }]);
    client.dispose();
  });

  it('sha256Hex matches Web Crypto SHA-256 across arbitrary UTF-8 strings and block padding boundaries', async () => {
    const boundarySamples = [0, 1, 55, 56, 63, 64, 65, 119, 120, 128].map((length) =>
      'a'.repeat(length),
    );
    const boundaryDigests = await Promise.all(boundarySamples.map(webCryptoSha256));
    boundarySamples.forEach((sample, index) => {
      expect(sha256Hex(sample)).toBe(boundaryDigests[index]);
    });
    await assert(
      asyncProperty(string({ maxLength: 300 }), async (input) => {
        expect(sha256Hex(input)).toBe(await webCryptoSha256(input));
      }),
      { numRuns: 50 },
    );
  });

  it('keeps older forced refetch writes after a newer partial recovery and clears rejected in-flight entries', async () => {
    const resolvers: Array<() => void> = [];
    let call = 0;
    const client = createClient({
      keys: { User: ['id'] },
      fetch: async () => {
        call += 1;
        const idx = call;
        if (idx === 1) {
          await new Promise<void>((resolve) => {
            resolvers.push(resolve);
          });
          return {
            data: {
              node: {
                __typename: 'User',
                id: '1',
                name: 'Forced Name',
                bio: 'Forced Bio',
              },
            },
          };
        }
        if (idx === 2) {
          return {
            data: {
              node: {
                __typename: 'User',
                id: '1',
                bio: 'Partial Bio',
              },
            },
          };
        }
        if (idx === 3) {
          throw new Error('Transient recovery error');
        }
        return {
          data: {
            node: {
              __typename: 'User',
              id: '2',
              name: 'User 2',
              bio: 'Recovered After Rejection',
            },
          },
        };
      },
    });
    const fragment = makeUserFragment();
    const ref1 = { parent: 'User:1', variables: { locale: 'en', includeExtra: false } };
    const ref2 = { parent: 'User:2', variables: { locale: 'en', includeExtra: false } };
    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Old Name' });
    writeFields(client, 'User:2', { __typename: 'User', id: '2', name: 'User 2' });

    const forced = client.fetchMissingFields(fragment, ref1, { force: true });
    await Promise.resolve();
    expect(call).toBe(1);

    await client.fetchMissingFields(fragment, ref1);
    expect(call).toBe(2);
    expect(client.readFragment(fragment, ref1).data).toMatchObject({
      name: 'Old Name',
      bio: 'Partial Bio',
    });

    resolvers[0]?.();
    await forced;
    expect(client.readFragment(fragment, ref1).data).toMatchObject({
      name: 'Forced Name',
      bio: 'Forced Bio',
    });

    await expect(client.fetchMissingFields(fragment, ref2)).rejects.toThrow(
      'Transient recovery error',
    );
    await client.fetchMissingFields(fragment, ref2);
    expect(call).toBe(4);
    expect(client.readFragment(fragment, ref2).data).toMatchObject({
      bio: 'Recovered After Rejection',
    });
    client.dispose();
  });

  it('orders concurrent force refetches by write watermark and prints FieldSpec abstractFields', async () => {
    const resolvers: Array<() => void> = [];
    const queries: string[] = [];
    let call = 0;
    const client = createClient({
      keys: { User: ['id'] },
      fetch: async (request) => {
        queries.push(request.query);
        call += 1;
        const idx = call;
        if (idx <= 2) {
          await new Promise<void>((resolve) => {
            resolvers.push(resolve);
          });
          return idx === 1
            ? {
                data: { node: { __typename: 'User', id: '1', name: 'Older', bio: 'Old bio' } },
                errors: [{ message: 'Older warning', path: ['node', 'bio'] }],
              }
            : {
                data: { node: { __typename: 'User', id: '1', name: 'Newer', bio: 'New bio' } },
              };
        }
        return {
          data: {
            node: {
              __typename: 'User',
              id: '2',
              detail: { __typename: 'PublicDetail', note: 'Refetched note' },
            },
          },
        };
      },
    });
    const fragment = makeUserFragment();
    const ref1 = { parent: 'User:1', variables: { locale: 'en', includeExtra: false } };
    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'Seed', bio: 'Seed' });

    const older = client.fetchMissingFields(fragment, ref1, { force: true });
    await Promise.resolve();
    const newer = client.fetchMissingFields(fragment, ref1, { force: true });
    await Promise.resolve();

    resolvers[1]?.();
    expect(await newer).toEqual([]);
    expect(client.readFragment(fragment, ref1).data).toMatchObject({
      name: 'Newer',
      bio: 'New bio',
    });

    resolvers[0]?.();
    expect(await older).toEqual([{ message: 'Older warning', path: ['node', 'bio'] }]);
    expect(client.readFragment(fragment, ref1).data).toMatchObject({
      name: 'Newer',
      bio: 'New bio',
    });

    const detailSelection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        detail: {
          type: 'Detail',
          modifiers: 'Detail',
          keyRaw: 'detail',
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            },
          },
          abstractFields: {
            PublicDetail: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                note: { type: 'String', modifiers: 'String', keyRaw: 'note', visible: true },
              },
            },
          },
        },
      },
    };
    const detailFragment: Artifact<'fragment'> = {
      name: 'UserDetail',
      kind: 'fragment',
      hash: 'user-detail-frag',
      raw: 'fragment UserDetail on User { id detail { __typename ... on PublicDetail { note } } }',
      rootType: 'User',
      stripVariables: [],
      pluginData: {},
      refetchTarget: NODE_TARGET,
      refetchArtifact: {
        name: 'UserDetail_Refetch_Query',
        kind: 'query',
        hash: 'user-detail-refetch',
        raw: 'query UserDetail_Refetch_Query($id: ID!) { node(id: $id) { ... on User { id detail { __typename ... on PublicDetail { note } } } } }',
        rootType: 'Query',
        stripVariables: [],
        pluginData: {},
        refetchTarget: NODE_TARGET,
        selection: {
          fields: {
            node: {
              type: 'Node',
              modifiers: 'Node',
              keyRaw: 'node(id: $id)',
              visible: true,
              abstractFields: { User: detailSelection },
            },
          },
        },
      },
      selection: detailSelection,
    };
    client.cache.write({
      selection: detailSelection,
      parent: 'User:2',
      data: { __typename: 'User', id: '2', detail: { __typename: 'PublicDetail', note: 'Old' } },
      variables: {},
    });
    await client.fetchMissingFields(
      detailFragment,
      { parent: 'User:2', variables: {} },
      { force: true },
    );
    expect(queries[2]).toContain('... on PublicDetail');
    expect(queries[2]).toContain('note');
    expect(client.readFragment(detailFragment, { parent: 'User:2', variables: {} }).data).toEqual({
      id: '2',
      detail: { note: 'Refetched note' },
    });
    client.dispose();
  });

  it('loads lazy loadRefetchArtifact companions on demand, coalesces sibling calls, and retries after loader failure', async () => {
    const requests: TransportRequest[] = [];
    const client = createClient({
      keys: { User: ['id'] },
      fetch: async (request) => {
        requests.push(request);
        return {
          data: {
            nodes: [
              { __typename: 'User', id: '1', name: 'One', bio: 'Bio 1' },
              { __typename: 'User', id: '2', name: 'Two', bio: 'Bio 2' },
            ],
          },
        };
      },
    });
    const base = makeUserFragment();
    const companion = base.refetchArtifact!;
    let loads = 0;
    let failFirst = true;
    const { refetchArtifact: _, ...withoutStatic } = base;
    const lazyFragment: Artifact<'fragment'> = {
      ...withoutStatic,
      loadRefetchArtifact: async () => {
        loads += 1;
        if (failFirst) {
          failFirst = false;
          throw new Error('chunk load failed');
        }
        return companion;
      },
    };
    const ref1 = { parent: 'User:1', variables: { locale: 'en', includeExtra: false } };
    const ref2 = { parent: 'User:2', variables: { locale: 'en', includeExtra: false } };
    writeFields(client, 'User:1', { __typename: 'User', id: '1', name: 'One' });
    writeFields(client, 'User:2', { __typename: 'User', id: '2', name: 'Two' });

    await expect(client.fetchMissingFields(lazyFragment, ref1)).rejects.toThrow(
      'chunk load failed',
    );
    expect(loads).toBe(1);
    expect(requests).toHaveLength(0);

    await Promise.all([
      client.fetchMissingFields(lazyFragment, ref1),
      client.fetchMissingFields(lazyFragment, ref2),
    ]);
    expect(loads).toBe(2);
    expect(requests).toHaveLength(1);
    expect(client.readFragment(lazyFragment, ref1).data).toMatchObject({ bio: 'Bio 1' });
    expect(client.readFragment(lazyFragment, ref2).data).toMatchObject({ bio: 'Bio 2' });

    let resolveAccountLoad!: (value: Artifact<'query'>) => void;
    const gatedFragment: Artifact<'fragment'> = {
      ...withoutStatic,
      loadRefetchArtifact: () =>
        new Promise<Artifact<'query'>>((resolve) => {
          resolveAccountLoad = resolve;
        }),
    };
    writeFields(client, 'User:3', { __typename: 'User', id: '3', name: 'OldAccount' });
    const oldRecovery = client.fetchMissingFields(gatedFragment, {
      parent: 'User:3',
      variables: { locale: 'en', includeExtra: false },
    });
    client.cache.clearData();
    resolveAccountLoad(companion);
    expect(await oldRecovery).toEqual([]);
    expect(requests).toHaveLength(1);
    client.dispose();
  });
});

async function webCryptoSha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
