/**
 * Fragment pagination: `Client.fetchFragmentPage` (§6.8, §7.3).
 *
 * A paginated fragment has a **companion** query artifact: the fragment's fields inlined into a
 * query rooted at the fragment's owner type (`<FragmentName>_Pagination_Query`). The page request
 * carries the owner record's key fields as entity variables, layered under the fragment's own
 * variables and the page's cursor variables exactly as Houdini's `pagination.ts:62-109` does. The
 * companion's inlined selection keeps the fragment's own `::paginated` field key, so the page the
 * request writes lands on the record the fragment reads through.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  markLoadingFrame,
  PendingValue,
  type Artifact,
  type FieldSpec,
  type FragmentReference,
  type QueryResult,
  type SubscriptionSelection,
} from '../../src/index.js';
import { createMockTransport, requestsFor } from '../helpers/mockTransport.js';

const KEYS = { Friend: ['id'] };
const DEFAULT_KEYS = ['id'];

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const idField = (): FieldSpec => ({ type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true });
const scalar = (type: string, keyRaw: string): FieldSpec => ({
  type,
  modifiers: `${type}!`,
  keyRaw,
  visible: true,
});

/** `friends(first: 10)::paginated { edges { node { id name } } pageInfo { hasNextPage } }`. */
function friendsField(): FieldSpec {
  return {
    type: 'FriendConnection',
    modifiers: 'FriendConnection!',
    keyRaw: 'friends(first: 10)::paginated',
    visible: true,
    pagination: {
      path: ['friends'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 10,
      embedded: true,
      targetType: 'User',
      paginated: true,
      direction: 'forward',
      supportsForward: true,
      supportsBackward: false,
    },
    selection: {
      fields: {
        __typename: TYPENAME,
        edges: {
          type: 'FriendEdge',
          modifiers: '[FriendEdge!]!',
          keyRaw: 'edges',
          visible: true,
          updates: ['append'],
          selection: {
            fields: {
              __typename: TYPENAME,
              node: {
                type: 'Friend',
                modifiers: 'Friend!',
                keyRaw: 'node',
                visible: true,
                selection: {
                  fields: { __typename: TYPENAME, id: idField(), name: scalar('String', 'name') },
                },
              },
            },
          },
        },
        pageInfo: {
          type: 'PageInfo',
          modifiers: 'PageInfo!',
          keyRaw: 'pageInfo',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              hasNextPage: scalar('Boolean', 'hasNextPage'),
            },
          },
        },
      },
    },
  };
}

/** The inlined fragment selection: `{ __typename friends(…)::paginated { … } }`. */
const ownerSelection: SubscriptionSelection = {
  fields: { __typename: TYPENAME, id: idField(), friends: friendsField() },
};

interface FriendData {
  readonly id?: string;
  readonly name?: string;
}

interface FriendsData {
  readonly friends?: {
    readonly edges?: readonly { readonly node?: FriendData | null }[] | null;
    readonly pageInfo?: { readonly hasNextPage?: boolean } | null;
  } | null;
}

/** `fragment UserFriends on User { id friends(first: 10)::paginated { … } }`. */
function userFriendsArtifact(): Artifact<'fragment', FriendsData, unknown, string> {
  return {
    name: 'UserFriends',
    kind: 'fragment',
    hash: 'user-friends-hash',
    raw: 'fragment UserFriends on User { id friends(first: 10) { edges { node { id name } } } }',
    rootType: 'User',
    selection: ownerSelection,
    stripVariables: [],
    pluginData: {},
    refetch: {
      path: ['friends'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 10,
      embedded: true,
      targetType: 'User',
      paginated: true,
      direction: 'forward',
    },
    // the generated module carries the companion query (§3.2): the member
    // `usePaginatedFragment` hands to `Client.fetchFragmentPage`
    paginationArtifact: companionArtifact(),
  };
}

/** The root field both the owner query and the companion root the owner record at. */
const userField = (): FieldSpec => ({
  type: 'User',
  modifiers: 'User',
  keyRaw: 'user(id: $id)',
  nullable: true,
  visible: true,
  selection: ownerSelection,
});

/** `query UserPage($id: ID!) { user(id: $id) { …UserFriends } }`: writes the owner and its first page. */
function userPageArtifact(): Artifact<'query', { readonly user?: FriendsData | null }> {
  return {
    name: 'UserPage',
    kind: 'query',
    hash: 'user-page-hash',
    raw: 'query UserPage($id: ID!) { user(id: $id) { id friends(first: 10) { edges { node { id } } } } }',
    rootType: 'Query',
    selection: { fields: { user: userField() } },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
  };
}

/** `UserFriends_Pagination_Query`: the fragment's fields rooted at the owner record. */
function companionArtifact(): Artifact<'query', { readonly user?: FriendsData | null }> {
  return {
    name: 'UserFriends_Pagination_Query',
    kind: 'query',
    hash: 'user-friends-page-hash',
    raw: 'query UserFriends_Pagination_Query($id: ID!, $first: Int, $after: String) { user(id: $id) { …UserFriends } }',
    rootType: 'Query',
    selection: { fields: { user: userField() } },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    input: {
      fields: { id: 'ID!', first: 'Int', after: 'String' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    refetch: {
      path: ['friends'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 10,
      embedded: false,
      targetType: 'User',
      paginated: true,
      direction: 'forward',
    },
  };
}

const friendship = (id: string, name: string): Record<string, unknown> => ({
  __typename: 'Friend',
  id,
  name,
});

/** One owner record with one page of friends, in the shape the connection selection writes. */
function ownerPayload(
  id: string,
  friendList: readonly Record<string, unknown>[],
  hasNextPage = true,
): Record<string, unknown> {
  return {
    __typename: 'User',
    id,
    friends: {
      __typename: 'FriendConnection',
      edges: friendList.map((node) => ({ __typename: 'FriendEdge', node })),
      pageInfo: { __typename: 'PageInfo', hasNextPage },
    },
  };
}

/** The payload of a document rooted at `user(id: $id)`. */
function userPayload(
  id: string,
  friendList: readonly Record<string, unknown>[],
  hasNextPage = true,
): Record<string, unknown> {
  return { user: ownerPayload(id, friendList, hasNextPage) };
}

/** The payload of a document rooted at `node(id: $id)`: the same record, under the wrapper. */
function nodePayload(
  id: string,
  friendList: readonly Record<string, unknown>[],
  hasNextPage = true,
): Record<string, unknown> {
  return { node: ownerPayload(id, friendList, hasNextPage) };
}

/** The names of the fragment's friends, in edge order. */
function friendNames(result: QueryResult<FriendsData>): readonly string[] {
  const edges = result.data?.friends?.edges ?? [];
  return edges.map((edge) => edge?.node?.name ?? '?');
}

const REFERENCE: FragmentReference = { parent: 'User:1', variables: {} };

/**
 * The loading frame a composable holds before the fragment's parent resolves (§8.7): a marked frame
 * whose nested frame still carries `Pending` placeholders, which is what `isPending` answers `true`
 * for. The reference shape is structural, so the frame stands in for one without a cast.
 */
const pendingReference = (): FragmentReference => {
  const variables = markLoadingFrame({ id: PendingValue });
  return markLoadingFrame({ parent: 'User:1', variables });
};

describe('fragment pagination', () => {
  it('sends the owner’s key fields and merges the page into the fragment', async () => {
    const mock = createMockTransport();
    mock.respond('UserPage', { data: userPayload('1', [friendship('7', 'Ash')]) });
    mock.respond('UserFriends_Pagination_Query', {
      data: userPayload('1', [friendship('8', 'Misty')], false),
    });
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    await client.query(userPageArtifact(), { variables: { id: '1' } });
    const fragment = userFriendsArtifact();
    expect(friendNames(client.readFragment(fragment, REFERENCE))).toEqual(['Ash']);

    // the artifact's own `paginationArtifact` member is what a composable sends (§3.2)
    const companion = fragment.paginationArtifact;
    if (companion === undefined) {
      throw new Error('fixture: the paginated fragment carries no companion artifact');
    }
    await client.fetchFragmentPage(companion, REFERENCE, 'forward', {
      first: 10,
      after: null,
    });

    const requests = requestsFor(mock, 'UserFriends_Pagination_Query');
    expect(requests).toHaveLength(1);
    // entity variables from the owner record, under the fragment's and the page's own variables
    expect(requests[0]?.variables).toEqual({ id: '1', first: 10, after: null });
    // the companion's `updates: ['append']` merged the page into the owner's connection
    expect(friendNames(client.readFragment(userFriendsArtifact(), REFERENCE))).toEqual([
      'Ash',
      'Misty',
    ]);
  });

  it('layers the fragment’s variables over the entity variables', async () => {
    const mock = createMockTransport();
    mock.respond('UserPage', { data: userPayload('1', [friendship('7', 'Ash')]) });
    mock.respond('UserFriends_Pagination_Query', {
      data: userPayload('1', [friendship('7', 'Ash')]),
    });
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    await client.query(userPageArtifact(), { variables: { id: '1' } });
    await client.fetchFragmentPage(
      companionArtifact(),
      { parent: 'User:1', variables: { id: 'override' } },
      'forward',
      { first: 5, after: '0' },
    );

    expect(requestsFor(mock, 'UserFriends_Pagination_Query')[0]?.variables).toEqual({
      id: 'override',
      first: 5,
      after: '0',
    });
  });

  it('a pending loading frame sends nothing', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    await client.fetchFragmentPage(companionArtifact(), pendingReference(), 'forward', {
      first: 10,
    });

    expect(mock.requests).toHaveLength(0);
  });

  it('a companion that is not a query sends nothing', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    await client.fetchFragmentPage(userFriendsArtifact(), REFERENCE, 'forward', { first: 10 });

    expect(mock.requests).toHaveLength(0);
  });

  it('a companion with no @paginate field warns FLM4004 and sends nothing', async () => {
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const { refetch, ...companion } = companionArtifact();
    void refetch;

    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      await client.fetchFragmentPage(companion, REFERENCE, 'forward', { first: 10 });
    } finally {
      console.warn = warn;
    }

    expect(mock.requests).toHaveLength(0);
    expect(warnings.join('\n')).toContain('FLM4004');
  });
});

// ---------------------------------------------------------------------------
// A companion rooted at an interface: `node(id: $id) { ... on User { … } }`
// ---------------------------------------------------------------------------

/**
 * The wrapper the compiler generates for a fragment on a `Node` type: an **abstract** field whose
 * concrete branch map is what lets the writer key the payload by its `__typename` (`concreteType`,
 * `cache/write.ts`). Emitting the literal without `abstractFields` keyed the page at `Node:1`,
 * which nothing reads (`review-f7`).
 */
const nodeField = (): FieldSpec => ({
  type: 'Node',
  modifiers: 'Node',
  keyRaw: 'node(id: $id)',
  nullable: true,
  visible: true,
  abstract: true,
  abstractFields: { User: ownerSelection },
  selection: { fields: { __typename: TYPENAME } },
});

/** `query NodePage($id: ID!) { node(id: $id) { __typename ... on User { …UserFriends } } }`. */
function nodePageArtifact(): Artifact<'query', { readonly node?: FriendsData | null }> {
  return {
    name: 'NodePage',
    kind: 'query',
    hash: 'node-page-hash',
    raw: 'query NodePage($id: ID!) { node(id: $id) { ... on User { id friends(first: 10) { edges { node { id } } } } } }',
    rootType: 'Query',
    selection: { fields: { node: nodeField() } },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
  };
}

/** The generated companion for a fragment on a `Node`-implementing type. */
function nodeCompanionArtifact(): Artifact<'query', { readonly node?: FriendsData | null }> {
  return {
    name: 'UserFriends_Pagination_Query',
    kind: 'query',
    hash: 'user-friends-node-page-hash',
    raw: 'query UserFriends_Pagination_Query($id: ID!, $first: Int, $after: String) { node(id: $id) { ... on User { …UserFriends_paginated } } }',
    rootType: 'Query',
    selection: { fields: { node: nodeField() } },
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    input: {
      fields: { id: 'ID!', first: 'Int', after: 'String' },
      types: {},
      defaults: {},
      runtimeScalars: {},
    },
    refetch: {
      path: ['friends'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 10,
      embedded: false,
      targetType: 'User',
      paginated: true,
      direction: 'forward',
    },
  };
}

/**
 * The wrapper with the *clone's* spelling in the flattened base selection and the fragment's own
 * key in the concrete branch: the shape the companion had before the compiler rewrote the branch
 * (`review-f8`). The writer merges the branch over the base (`selectionForWrite`), so this is the
 * spelling a page write uses, which is why the compiler has to rewrite the branch too.
 */
const driftedNodeField = (): FieldSpec => ({
  ...nodeField(),
  selection: {
    fields: {
      __typename: TYPENAME,
      friends: { ...friendsField(), keyRaw: 'friends(status: "active", first: $first, after: $after)::paginated' },
    },
  },
  abstractFields: { User: ownerSelection },
});

describe('a companion rooted at an interface', () => {
  it('writes the page to the concrete record the abstract branch names', async () => {
    const mock = createMockTransport();
    mock.respond('NodePage', { data: nodePayload('1', [friendship('7', 'Ash')]) });
    mock.respond('UserFriends_Pagination_Query', {
      data: nodePayload('1', [friendship('8', 'Misty')], false),
    });
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });

    await client.query(nodePageArtifact(), { variables: { id: '1' } });
    // the abstract field resolved its `User` branch, so the owner is `User:1`, not `Node:1`
    expect(client.cache.storage.hasRecord('User:1')).toBe(true);
    expect(client.cache.storage.hasRecord('Node:1')).toBe(false);
    expect(friendNames(client.readFragment(userFriendsArtifact(), REFERENCE))).toEqual(['Ash']);

    await client.fetchFragmentPage(nodeCompanionArtifact(), REFERENCE, 'forward', {
      first: 10,
      after: null,
    });

    // the page request carries the owner's own key fields and lands on the same record
    expect(requestsFor(mock, 'UserFriends_Pagination_Query')[0]?.variables).toEqual({
      id: '1',
      first: 10,
      after: null,
    });
    expect(friendNames(client.readFragment(userFriendsArtifact(), REFERENCE))).toEqual([
      'Ash',
      'Misty',
    ]);
  });

  it('uses the concrete branch spelling, which is the one the compiler rewrites', async () => {
    const mock = createMockTransport();
    mock.respond('NodePage', { data: nodePayload('1', [friendship('7', 'Ash')]) });
    mock.respond('UserFriends_Pagination_Query', {
      data: nodePayload('1', [friendship('8', 'Misty')], false),
    });
    const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS });
    const drifted = (): Artifact<'query', { readonly node?: FriendsData | null }> => ({
      ...nodeCompanionArtifact(),
      selection: { fields: { node: driftedNodeField() } },
    });

    await client.query(nodePageArtifact(), { variables: { id: '1' } });
    await client.fetchFragmentPage(drifted(), REFERENCE, 'forward', { first: 10, after: null });

    // the page merged into the fragment's own key because the branch carries it
    expect(friendNames(client.readFragment(userFriendsArtifact(), REFERENCE))).toEqual([
      'Ash',
      'Misty',
    ]);
  });
});
