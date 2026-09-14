/**
 * `@allLists` and the multi-site connection fan-out (§6.7, §7.10).
 *
 * Houdini's `target: "all"` applies an operation to every cached instance of a list name instead of
 * the one instance the name resolves to (`cache/index.ts:1012-1034`). Flamme keeps one membership
 * array per name, so membership is already "all"; the honest difference is edge synthesis. A
 * connection insert or remove under `@allLists` fans out to every connection site remembered for
 * that name, while the default target keeps writing only into the most recently written site.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  type FieldSpec,
  type ListOperation,
  type RecordId,
  type SubscriptionSelection,
} from '../../src/index.js';

const CONFIG = { keys: { User: ['id'], Friend: ['id'] }, defaultKeys: ['id'] };
const LIST = 'All_Friends';
const USER_1 = 'User:1';
const USER_2 = 'User:2';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const idField = (): FieldSpec => ({ type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true });

/** `friends(first: 10) @list(name: "All_Friends") { edges { node { id } } pageInfo { hasNextPage } }`. */
function friendsField(status?: string): FieldSpec {
  return {
    type: 'FriendConnection',
    modifiers: 'FriendConnection!',
    keyRaw: 'friends(first: 10)',
    visible: true,
    list: { name: LIST, connection: true, type: 'Friend' },
    ...(status === undefined
      ? {}
      : { filters: { status: { kind: 'StringValue', value: status } } }),
    selection: {
      fields: {
        __typename: TYPENAME,
        edges: {
          type: 'FriendEdge',
          modifiers: '[FriendEdge!]!',
          keyRaw: 'edges',
          visible: true,
          updates: ['append', 'prepend'],
          selection: {
            fields: {
              __typename: TYPENAME,
              node: {
                type: 'Friend',
                modifiers: 'Friend!',
                keyRaw: 'node',
                visible: true,
                selection: { fields: { __typename: TYPENAME, id: idField() } },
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
              hasNextPage: {
                type: 'Boolean',
                modifiers: 'Boolean!',
                keyRaw: 'hasNextPage',
                visible: true,
              },
            },
          },
        },
      },
    },
  };
}

/** `query Friends($id: ID!) { user(id: $id) { friends(first: 10) @list(name: "All_Friends") { … } } }`. */
function friendsSelection(status?: string): SubscriptionSelection {
  return {
    fields: {
      user: {
        type: 'User',
        modifiers: 'User',
        keyRaw: 'user(id: $id)',
        nullable: true,
        visible: true,
        selection: {
          fields: { __typename: TYPENAME, id: idField(), friends: friendsField(status) },
        },
      },
    },
  };
}

function writeUser(cache: Cache, id: string, friendIds: readonly number[], status?: string): void {
  cache.write({
    selection: friendsSelection(status),
    data: {
      user: {
        __typename: 'User',
        id,
        friends: {
          __typename: 'FriendConnection',
          edges: friendIds.map((friend) => ({
            __typename: 'FriendEdge',
            node: { __typename: 'Friend', id: friend },
          })),
          pageInfo: { __typename: 'PageInfo', hasNextPage: true },
        },
      },
    },
    variables: { id },
  });
}

/** `User:1` written first, `User:2` last: two sites, the second one the most recent. */
function twoSites(status?: string): Cache {
  const cache = new Cache(CONFIG);
  writeUser(cache, '1', [1], status);
  writeUser(cache, '2', [2], status);
  return cache;
}

const connectionId = (parentId: RecordId): string =>
  `FriendConnection:${parentId}:friends(first: 10)`;

/** The `edges` spec, so a connection record can be read back without the artifact's own path. */
function edgesField(): FieldSpec {
  const edges = friendsField().selection?.fields?.['edges'];
  if (edges === undefined) {
    throw new Error('fixture: the connection has no edges field');
  }
  return edges;
}

/** How many edges the connection of one parent holds: what an insert or remove synthesized. */
function edgeCount(cache: Cache, parentId: RecordId): number {
  const read = cache.read<Record<string, unknown>>({
    selection: { fields: { edges: edgesField() } },
    parent: connectionId(parentId),
    variables: {},
    mask: false,
  });
  const edges = read.data?.['edges'];
  return Array.isArray(edges) ? edges.length : 0;
}

/** The mutation payload writes the node's own record before its list operation applies (§7.4). */
function writeFriend(cache: Cache, id: string): void {
  cache.write({
    selection: { fields: { __typename: TYPENAME, id: idField() } },
    parent: `Friend:${id}`,
    data: { __typename: 'Friend', id },
    variables: {},
  });
}

/** One operation applied the way the mutation plugin applies it: node record first, then the list. */
const apply = (cache: Cache, operation: Parameters<Cache['lists']['apply']>[0], id = '9'): void => {
  writeFriend(cache, id);
  cache.lists.apply(operation, `Friend:${id}`, cache.storage.topLayer());
};

describe('@allLists connection fan-out', () => {
  it('the default target writes the edge into the most recent site only', () => {
    const cache = twoSites();
    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(1);

    apply(cache, { action: 'insert', list: LIST, position: 'last', target: 'single' });

    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(2);
    expect(cache.list(LIST).ids()).toEqual(['Friend:2', 'Friend:1', 'Friend:9']);
  });

  it('@allLists writes the edge into every remembered site', () => {
    const cache = twoSites();

    apply(cache, { action: 'insert', list: LIST, position: 'last', target: 'all' });

    expect(edgeCount(cache, USER_1)).toBe(2);
    expect(edgeCount(cache, USER_2)).toBe(2);
    expect(cache.list(LIST).ids()).toEqual(['Friend:2', 'Friend:1', 'Friend:9']);
  });

  it('@allLists removes the edge from every remembered site', () => {
    const cache = twoSites();

    apply(cache, { action: 'remove', list: LIST, target: 'all' }, '1');

    expect(edgeCount(cache, USER_1)).toBe(0);
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(cache.list(LIST).ids()).toEqual(['Friend:2']);
  });

  it('the default remove drops the edge from the most recent site only', () => {
    const cache = twoSites();

    apply(cache, { action: 'remove', list: LIST }, '2');

    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(0);
  });

  it('re-writing a site makes it the most recent one without duplicating it', () => {
    const cache = twoSites();
    writeUser(cache, '1', [1]);

    apply(cache, { action: 'insert', list: LIST, target: 'single' }, '9');
    expect(edgeCount(cache, USER_1)).toBe(2);
    expect(edgeCount(cache, USER_2)).toBe(1);

    apply(cache, { action: 'insert', list: LIST, target: 'all' }, '8');
    expect(edgeCount(cache, USER_1)).toBe(3);
    expect(edgeCount(cache, USER_2)).toBe(2);
  });

  it('a filtered-out operation writes neither membership nor an edge', () => {
    const cache = twoSites('active');
    const when: ListOperation['when'] = {
      must: { status: { kind: 'StringValue', value: 'archived' } },
    };

    apply(cache, { action: 'insert', list: LIST, position: 'last', target: 'all', when });

    expect(cache.list(LIST).ids()).toEqual(['Friend:2', 'Friend:1']);
    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(1);
  });
});
