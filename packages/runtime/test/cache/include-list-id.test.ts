/**
 * `@includeListID` and `@listID` (§6.7, §7.10).
 *
 * `@includeListID` on a list-declaring field stamps the opaque list id `"<parentRecordId>::<name>"`
 * on the value the read returns (`cache/index.ts:1453-1458`), so a caller can hand it back to a
 * mutation's `@listID(value:)`. The write side resolves the opaque id back to `(parent, name)`
 * (`lists.ts:14-16`, `cache/index.ts:1012-1034`): the edge lands in the connection of the parent the
 * id encodes, while the membership array stays the one array Flamme keeps per list name.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  type FieldSpec,
  type ListOperation,
  type RecordId,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { asRecord } from './assert.js';

const CONFIG = { keys: { User: ['id'], Friend: ['id'], Post: ['id'] }, defaultKeys: ['id'] };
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

/** `friends @list(name: "All_Friends") @includeListID { id }` (a plain list). */
const friendsField = (): FieldSpec => ({
  type: 'Friend',
  modifiers: '[Friend!]!',
  keyRaw: 'friends',
  visible: true,
  list: { name: LIST, connection: false, type: 'Friend', includeListID: true },
  selection: { fields: { __typename: TYPENAME, id: idField() } },
});

/** `posts @list(name: "User_Posts") @includeListID { id }` — a second list on the same parent. */
const postsField = (): FieldSpec => ({
  type: 'Post',
  modifiers: '[Post!]!',
  keyRaw: 'posts',
  visible: true,
  list: { name: 'User_Posts', connection: false, type: 'Post', includeListID: true },
  selection: { fields: { __typename: TYPENAME, id: idField() } },
});

const userSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: idField(),
    friends: friendsField(),
    posts: postsField(),
  },
};

/** `query Lists($id: ID!) { user(id: $id) { friends @list @includeListID, posts @list @includeListID } }`. */
const listsSelection: SubscriptionSelection = {
  fields: {
    user: {
      type: 'User',
      modifiers: 'User',
      keyRaw: 'user(id: $id)',
      nullable: true,
      visible: true,
      selection: userSelection,
    },
  },
};

/** `friends(first: 10) @list(name: "All_Friends") { edges { node { id } } }` (a connection). */
const connectionField = (): FieldSpec => ({
  type: 'FriendConnection',
  modifiers: 'FriendConnection!',
  keyRaw: 'friends(first: 10)',
  visible: true,
  list: { name: LIST, connection: true, type: 'Friend', includeListID: true },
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
    },
  },
});

const connectionUserSelection: SubscriptionSelection = {
  fields: { __typename: TYPENAME, id: idField(), friends: connectionField() },
};

const connectionSelection: SubscriptionSelection = {
  fields: {
    user: {
      type: 'User',
      modifiers: 'User',
      keyRaw: 'user(id: $id)',
      nullable: true,
      visible: true,
      selection: connectionUserSelection,
    },
  },
};

/** A cache holding `User:1` with both `@includeListID` lists written. */
function seededLists(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: listsSelection,
    data: {
      user: {
        __typename: 'User',
        id: '1',
        friends: [{ __typename: 'Friend', id: '7' }],
        posts: [{ __typename: 'Post', id: '9' }],
      },
    },
    variables: { id: '1' },
  });
  return cache;
}

const readUser = (cache: Cache, parent: RecordId, previous?: unknown): Record<string, unknown> => {
  const read = cache.read<Record<string, unknown>>({
    selection: userSelection,
    parent,
    variables: { id: '1' },
    mask: false,
    ...(previous === undefined ? {} : { previous }),
  });
  const data = read.data;
  if (data === null) {
    throw new Error('fixture: the user record did not read');
  }
  return data;
};

/** The runtime-stamped `__id` of a value, whether it is an object (a connection) or an array. */
function opaqueIdOf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, '__id');
  return descriptor === undefined ? undefined : (descriptor.value as unknown);
}

function writeConnection(cache: Cache, id: string, friendIds: readonly number[]): void {
  cache.write({
    selection: connectionSelection,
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
        },
      },
    },
    variables: { id },
  });
}

/** `User:1` written first, `User:2` last: two connection sites for one list name. */
function twoSites(): Cache {
  const cache = new Cache(CONFIG);
  writeConnection(cache, '1', [1]);
  writeConnection(cache, '2', [2]);
  return cache;
}

const connectionId = (parentId: RecordId): string =>
  `FriendConnection:${parentId}:friends(first: 10)`;

/** The number of edges the connection of one parent holds. */
function edgeCount(cache: Cache, parentId: RecordId): number {
  const edges = connectionField().selection?.fields?.['edges'];
  if (edges === undefined) {
    throw new Error('fixture: the connection has no edges field');
  }
  const read = cache.read<Record<string, unknown>>({
    selection: { fields: { edges } },
    parent: connectionId(parentId),
    variables: {},
    mask: false,
  });
  const stored = read.data?.['edges'];
  return Array.isArray(stored) ? stored.length : 0;
}

/** One `@listID` insert, resolved through the mutation's variables. */
function targetedInsert(
  cache: Cache,
  listID: ListOperation['listID'],
  target: string = 'Friend:9',
  variables: Variables = {},
): void {
  cache.write({
    selection: { fields: { __typename: TYPENAME, id: idField() } },
    parent: target,
    data: { __typename: 'Friend', id: target.slice('Friend:'.length) },
    variables: {},
  });
  cache.lists.apply(
    {
      action: 'insert',
      list: LIST,
      position: 'last',
      ...(listID === undefined ? {} : { listID }),
    },
    target,
    cache.storage.topLayer(),
    variables,
  );
}

describe('@includeListID', () => {
  it('stamps the opaque id of (parent record, list name) on each list value', () => {
    const cache = seededLists();
    const data = readUser(cache, USER_1);

    expect(opaqueIdOf(data['friends'])).toBe('User:1::All_Friends');
    expect(opaqueIdOf(data['posts'])).toBe('User:1::User_Posts');
    expect(opaqueIdOf(data['friends'])).not.toBe(opaqueIdOf(data['posts']));
  });

  it('keeps the stamped array’s identity across a read with the previous snapshot', () => {
    const cache = seededLists();
    const first = readUser(cache, USER_1);
    const second = readUser(cache, USER_1, first);

    expect(second['friends']).toBe(first['friends']);
    expect(second['posts']).toBe(first['posts']);
    expect(opaqueIdOf(second['friends'])).toBe('User:1::All_Friends');
  });

  it('stamps the connection object rather than its edges', () => {
    const cache = new Cache(CONFIG);
    writeConnection(cache, '1', [1]);
    const read = cache.read<Record<string, unknown>>({
      selection: connectionUserSelection,
      parent: USER_1,
      variables: { id: '1' },
      mask: false,
    });

    const friends = read.data?.['friends'];
    expect(opaqueIdOf(friends)).toBe('User:1::All_Friends');
    expect(asRecord(friends)['edges']).toBeDefined();
  });

  it('leaves a list without @includeListID unstamped', () => {
    const cache = new Cache(CONFIG);
    const plainUserSelection: SubscriptionSelection = {
      fields: {
        ...userSelection.fields,
        friends: { ...friendsField(), list: { name: LIST, connection: false, type: 'Friend' } },
      },
    };
    cache.write({
      selection: plainUserSelection,
      parent: USER_1,
      data: { friends: [{ __typename: 'Friend', id: '7' }] },
      variables: {},
    });

    const read = cache.read<Record<string, unknown>>({
      selection: plainUserSelection,
      parent: USER_1,
      variables: {},
      mask: false,
    });
    expect(opaqueIdOf(read.data?.['friends'])).toBeUndefined();
  });
});

describe('@listID', () => {
  it('targets the connection of the parent the opaque id encodes', () => {
    const cache = twoSites();

    targetedInsert(cache, { kind: 'StringValue', value: 'User:1::All_Friends' });

    expect(edgeCount(cache, USER_1)).toBe(2);
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(cache.list(LIST).ids()).toContain('Friend:9');
  });

  it('resolves a @listID variable against the mutation’s variables', () => {
    const cache = twoSites();

    targetedInsert(cache, { kind: 'Variable', name: 'listId' }, 'Friend:9', {
      listId: 'User:1::All_Friends',
    });

    expect(edgeCount(cache, USER_1)).toBe(2);
    expect(edgeCount(cache, USER_2)).toBe(1);
  });

  it('an unknown parent skips the operation with a DEV warning instead of mutating the default list', () => {
    const cache = twoSites();
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(cache, { kind: 'StringValue', value: 'User:9::All_Friends' });
    } finally {
      console.warn = warn;
    }

    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(cache.list(LIST).ids()).not.toContain('Friend:9');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('an unparseable opaque id skips the operation with a DEV warning instead of mutating the default list', () => {
    const cache = twoSites();
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(cache, { kind: 'StringValue', value: 'nonsense' });
    } finally {
      console.warn = warn;
    }

    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(cache.list(LIST).ids()).not.toContain('Friend:9');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('an opaque id naming an unknown list skips the operation instead of mutating the operation list', () => {
    const cache = twoSites();
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(cache, { kind: 'StringValue', value: 'User:1::No_Such_List' });
    } finally {
      console.warn = warn;
    }

    expect(cache.list(LIST).ids()).not.toContain('Friend:9');
    expect(edgeCount(cache, USER_1)).toBe(1);
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('a stale opaque id whose parent was deleted skips the operation instead of mutating another list', () => {
    const cache = twoSites();
    cache.delete(USER_1);
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(cache, { kind: 'StringValue', value: 'User:1::All_Friends' });
    } finally {
      console.warn = warn;
    }

    expect(cache.list(LIST).ids()).not.toContain('Friend:9');
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('nulling out a list field invalidates its @listID without mutating other instances', () => {
    const cache = twoSites();
    cache.write({
      selection: connectionSelection,
      data: { user: { __typename: 'User', id: '1', friends: null } },
      variables: { id: '1' },
    });
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(cache, { kind: 'StringValue', value: 'User:1::All_Friends' });
    } finally {
      console.warn = warn;
    }

    expect(cache.list(LIST).ids()).not.toContain('Friend:9');
    expect(edgeCount(cache, USER_2)).toBe(1);
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('a hydrated snapshot accepts @listID for an existing parent and rejects an unknown parent', () => {
    const source = seededLists();
    const snapshot = source.serialize();
    const restored = new Cache(CONFIG);
    restored.hydrate(snapshot);

    targetedInsert(restored, { kind: 'StringValue', value: 'User:1::All_Friends' }, 'Friend:11');
    expect(restored.list(LIST).ids()).toContain('Friend:11');

    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(restored, { kind: 'StringValue', value: 'User:9::All_Friends' }, 'Friend:12');
    } finally {
      console.warn = warn;
    }

    expect(restored.list(LIST).ids()).not.toContain('Friend:12');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('nulling out a hydrated plain list field invalidates its @listID', () => {
    const source = seededLists();
    const restored = new Cache(CONFIG);
    restored.hydrate(source.serialize());

    restored.write({
      selection: listsSelection,
      data: { user: { __typename: 'User', id: '1', friends: null, posts: [] } },
      variables: { id: '1' },
    });

    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(restored, { kind: 'StringValue', value: 'User:1::All_Friends' }, 'Friend:13');
    } finally {
      console.warn = warn;
    }

    expect(restored.list(LIST).ids()).not.toContain('Friend:13');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('a hydrated connection with no registered site rejects targeted @listID until a site is written', () => {
    const source = twoSites();
    const restored = new Cache(CONFIG);
    restored.hydrate(source.serialize());

    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(restored, { kind: 'StringValue', value: 'User:1::All_Friends' }, 'Friend:14');
    } finally {
      console.warn = warn;
    }

    expect(restored.list(LIST).ids()).not.toContain('Friend:14');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('nulling out a plain list before serialization stays invalidated after hydrating a fresh cache', () => {
    const source = seededLists();
    source.write({
      selection: listsSelection,
      data: { user: { __typename: 'User', id: '1', friends: null, posts: [] } },
      variables: { id: '1' },
    });

    const restored = new Cache(CONFIG);
    restored.hydrate(source.serialize());

    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      targetedInsert(restored, { kind: 'StringValue', value: 'User:1::All_Friends' }, 'Friend:15');
    } finally {
      console.warn = warn;
    }

    expect(restored.list(LIST).ids()).not.toContain('Friend:15');
    expect(warnings.join('\n')).toContain('FLM4003');
  });

  it('evicting a parent record marks its list dirty in serializeChanges so parents omits it', () => {
    const cache = new Cache({ ...CONFIG, gc: { maxRecords: 5 } });
    cache.write({
      selection: listsSelection,
      data: {
        user: {
          __typename: 'User',
          id: '1',
          friends: [{ __typename: 'Friend', id: '1' }],
          posts: [],
        },
      },
      variables: { id: '1' },
    });
    expect(cache.storage.knownRecords().has(USER_1)).toBe(true);
    cache.serializeChanges();

    const plainUserSelection: SubscriptionSelection = {
      fields: {
        user: {
          type: 'User',
          modifiers: 'User',
          keyRaw: 'user(id: $id)',
          nullable: true,
          visible: true,
          selection: { fields: { __typename: TYPENAME, id: idField() } },
        },
      },
    };
    cache.write({
      selection: plainUserSelection,
      data: { user: { __typename: 'User', id: '2' } },
      variables: { id: '2' },
    });
    expect(cache.storage.knownRecords().has(USER_1)).toBe(false);

    const delta = cache.serializeChanges();
    expect(delta.full).toBe(false);
    expect(delta.full ? undefined : delta.lists.get(LIST)?.parents).toEqual([]);
  });
});
