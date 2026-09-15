/**
 * A connection insert synthesizes an edge (§6.7, §7.4).
 *
 * Houdini's `addToList` writes `{ __typename: "<T>Edge", node }` with **no cursor** into the
 * connection's `edges` (`cache/lists.ts:310-362`), and the read path deliberately does not report
 * the missing cursor as partial data (`cache/index.ts:1313-1336`). Flamme used to write membership
 * ids only, so `edges` did not reflect a local insert until a refetch.
 */
import { describe, expect, it } from 'vitest';

import { Cache, type CacheConfig, type FieldSpec, type SubscriptionSelection } from '../../src/index.js';

const CONFIG = { keys: { Move: ['name'] }, defaultKeys: ['id'] };
const ROOT = '_ROOT_';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

/** `moves::paginated { edges { cursor node { name } } pageInfo { hasNextPage } }` as a named list. */
function connectionField(): FieldSpec {
  const edge: FieldSpec = {
    type: 'MoveEdge',
    modifiers: '[MoveEdge!]!',
    keyRaw: 'edges',
    visible: true,
    updates: ['append', 'prepend'],
    selection: {
      fields: {
        __typename: TYPENAME,
        cursor: {
          type: 'String',
          modifiers: 'String',
          keyRaw: 'cursor',
          nullable: true,
          visible: false,
        },
        node: {
          type: 'Move',
          modifiers: 'Move!',
          keyRaw: 'node',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
        },
      },
    },
  };
  return {
    type: 'MoveConnection',
    modifiers: 'MoveConnection!',
    keyRaw: 'moves::paginated',
    visible: true,
    list: { name: 'List_Moves', connection: true, type: 'Move' },
    pagination: {
      path: ['moves'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 1,
      embedded: false,
      targetType: 'Query',
      paginated: true,
      direction: 'forward',
      supportsForward: true,
      supportsBackward: false,
    },
    selection: {
      fields: {
        __typename: TYPENAME,
        edges: edge,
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

const selection: SubscriptionSelection = { fields: { moves: connectionField() } };

/** One server page: a cursor for every edge. */
function page(...names: readonly string[]): Record<string, unknown> {
  return {
    moves: {
      __typename: 'MoveConnection',
      edges: names.map((name, index) => ({
        __typename: 'MoveEdge',
        cursor: `c${index}`,
        node: { __typename: 'Move', name },
      })),
      pageInfo: { __typename: 'PageInfo', hasNextPage: true },
    },
  };
}

/** A cache holding one written page, plus the node a mutation would insert. */
function seeded(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({ selection, parent: ROOT, data: page('tackle', 'growl'), variables: {} });
  // the payload of the mutation that inserts a new move: the node's own record
  cache.write({
    selection: {
      fields: {
        __typename: TYPENAME,
        name: connectionField().selection!.fields!['edges']!.selection!.fields!['node']!.selection!
          .fields!['name']!,
      },
    },
    parent: 'Move:flamethrower',
    data: { __typename: 'Move', name: 'flamethrower' },
    variables: {},
  });
  return cache;
}

// ---------------------------------------------------------------------------
// A keyed edge type: the server's edges are records, so `edges` is a link array
// ---------------------------------------------------------------------------

/**
 * The config the compiler produces for `type MoveEdge { id: ID! cursor: String node: Move! }`:
 * `defaultKeys: ['id']` plus the schema's `id` field makes the compiler inject `id` into the edge
 * selection, so a server page's edges are addressable records and `edges` holds their ids.
 */
const KEYED_CONFIG = { keys: { Move: ['name'] }, defaultKeys: ['id'] };

/** Where `writeField` puts a connection whose element type is embedded (§4.5.1, §6.3). */
const CONNECTION_ID = 'MoveConnection:_ROOT_:moves::paginated';

/** `moves::paginated { edges { __typename id cursor node { __typename name } } }`, keyed. */
function keyedConnectionField(): FieldSpec {
  const field = connectionField();
  const edges = field.selection!.fields!['edges']!;
  return {
    ...field,
    selection: {
      fields: {
        ...field.selection!.fields,
        edges: {
          ...edges,
          selection: {
            fields: {
              __typename: TYPENAME,
              // the key field the compiler injects for a keyed edge type (§3.5)
              id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              ...edges.selection!.fields,
            },
          },
        },
      },
    },
  };
}

const keyedSelection: SubscriptionSelection = { fields: { moves: keyedConnectionField() } };

/** One server page whose edges carry the schema's own `id`. */
function keyedPage(...names: readonly string[]): Record<string, unknown> {
  return {
    moves: {
      __typename: 'MoveConnection',
      edges: names.map((name, index) => ({
        __typename: 'MoveEdge',
        id: `e${index}`,
        cursor: `c${index}`,
        node: { __typename: 'Move', name },
      })),
      pageInfo: { __typename: 'PageInfo', hasNextPage: true },
    },
  };
}

/** A cache holding one keyed server page, plus the node a mutation would insert. */
function seededKeyed(config: CacheConfig = KEYED_CONFIG): Cache {
  const cache = new Cache(config);
  cache.write({ selection: keyedSelection, parent: ROOT, data: keyedPage('tackle', 'growl'), variables: {} });
  cache.write({
    selection: { fields: { __typename: TYPENAME, name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } } },
    parent: 'Move:flamethrower',
    data: { __typename: 'Move', name: 'flamethrower' },
    variables: {},
  });
  return cache;
}

/** The connection's raw `edges` slot, exactly as the storage holds it. */
function rawEdges(cache: Cache): readonly unknown[] {
  const value = cache.storage.getLink(CONNECTION_ID, 'edges');
  return Array.isArray(value) ? value : [];
}

/** One edge as the read hands it back. */
interface EdgeShape {
  readonly __typename?: string;
  readonly id?: string;
  readonly cursor?: string | null;
  readonly node?: { readonly __typename?: string; readonly name?: string };
}

/** The connection as an unmasked read sees it. */
function readConnection(
  cache: Cache,
  readSelection: SubscriptionSelection = selection,
): { edges: readonly EdgeShape[]; partial: boolean } {
  const result = cache.read<{ readonly moves?: { readonly edges?: readonly EdgeShape[] } }>({
    selection: readSelection,
    parent: ROOT,
    variables: {},
    mask: false,
  });
  return { edges: result.data?.moves?.edges ?? [], partial: result.partial };
}

describe('a connection insert synthesizes an edge', () => {
  it('writes { __typename, node } with no cursor into edges, and reads it without a partial flag', () => {
    const cache = seeded();
    expect(readConnection(cache).edges).toHaveLength(2);

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );

    const { edges, partial } = readConnection(cache);
    expect(edges).toHaveLength(3);
    // the synthesized edge is the fresh anonymous object Houdini writes: no cursor at all
    expect(edges[2]).toEqual({
      __typename: 'MoveEdge',
      cursor: null,
      node: { __typename: 'Move', name: 'flamethrower' },
    });
    // the missing cursor is a compiler-injected value, so it is not partial data
    expect(partial).toBe(false);
    // membership is still the id list the list system owns
    expect(cache.lists.ids('List_Moves')).toContain('Move:flamethrower');
  });

  it('prepends when the spread asks for @prepend', () => {
    const cache = seeded();
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    const { edges } = readConnection(cache);
    expect(edges.map((edge) => edge.node?.name)).toEqual([
      'flamethrower',
      'tackle',
      'growl',
    ]);
  });

  it('drops the edge again when the list loses the member', () => {
    const cache = seeded();
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    cache.lists.apply(
      { action: 'remove', list: 'List_Moves' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    expect(readConnection(cache).edges).toHaveLength(2);
    expect(cache.lists.ids('List_Moves')).not.toContain('Move:flamethrower');
  });

  it('leaves a connection whose field was never written alone', () => {
    const cache = new Cache(CONFIG);
    cache.lists.register('List_Moves', { name: 'List_Moves', connection: true, type: 'Move' });
    cache.write({
      selection: {
        fields: {
          __typename: TYPENAME,
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'Move:flamethrower',
      data: { __typename: 'Move', name: 'flamethrower' },
      variables: {},
    });
    // no connection site: the operation updates membership and nothing else, with no throw
    expect(() =>
      cache.lists.apply(
        { action: 'insert', list: 'List_Moves', position: 'last' },
        'Move:flamethrower',
        cache.storage.baseLayer(),
      ),
    ).not.toThrow();
    expect(cache.lists.ids('List_Moves')).toContain('Move:flamethrower');
  });

  it('delete drops the edge as well as the record, in both representations', () => {
    // an inline (unkeyed) edge array: the node's fields live in the edge itself
    const inlineCache = seeded();
    inlineCache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      inlineCache.storage.baseLayer(),
    );
    inlineCache.lists.apply(
      { action: 'delete', list: 'List_Moves' },
      'Move:flamethrower',
      inlineCache.storage.baseLayer(),
    );
    expect(readConnection(inlineCache).edges.map((edge) => edge.node?.name)).toEqual([
      'tackle',
      'growl',
    ]);
    expect(inlineCache.storage.hasRecord('Move:flamethrower')).toBe(false);

    // a link array: the node is a record, so the edge has to be dropped *before* the record goes
    const keyedCache = seededKeyed();
    keyedCache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      keyedCache.storage.baseLayer(),
    );
    keyedCache.lists.apply(
      { action: 'delete', list: 'List_Moves' },
      'Move:flamethrower',
      keyedCache.storage.baseLayer(),
    );
    const { edges } = readConnection(keyedCache, keyedSelection);
    expect(edges.map((edge) => edge.node?.name)).toEqual(['tackle', 'growl']);
    expect(keyedCache.storage.hasRecord('Move:flamethrower')).toBe(false);
  });
});

describe('a connection whose edge type is keyed', () => {
  it('inserts a link, not an inline object, into the server’s link array', () => {
    const cache = seededKeyed();
    expect(rawEdges(cache)).toEqual(['MoveEdge:e0', 'MoveEdge:e1']);

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );

    // the whole array stays record ids: a link array never grows an inline object
    const raw = rawEdges(cache);
    expect(Array.isArray(raw)).toBe(true);
    expect(raw.every((entry) => typeof entry === 'string')).toBe(true);
    expect(raw).toHaveLength(3);

    const { edges, partial } = readConnection(cache, keyedSelection);
    expect(edges.map((edge) => edge.node?.name)).toEqual(['tackle', 'growl', 'flamethrower']);
    // every entry hydrates, the server's edges included: no raw record ids reach the caller
    expect(edges[0]).toMatchObject({ __typename: 'MoveEdge', id: 'e0', cursor: 'c0' });
    expect(edges[2]).toMatchObject({
      __typename: 'MoveEdge',
      cursor: null,
      node: { __typename: 'Move', name: 'flamethrower' },
    });
    // the synthesized edge carries the key the link array needs, so `cursor` is the only gap
    expect(typeof edges[2]?.id).toBe('string');
    expect(partial).toBe(false);
  });

  it('keeps the link array when the edge type is configured with keys explicitly', () => {
    const cache = seededKeyed({ keys: { Move: ['name'], MoveEdge: ['id'] }, defaultKeys: ['id'] });
    // before the fix this threw `MissingRecordError`: an explicitly keyed edge type must never
    // receive a key-less edge from the list manager
    expect(() =>
      cache.lists.apply(
        { action: 'insert', list: 'List_Moves', position: 'last' },
        'Move:flamethrower',
        cache.storage.baseLayer(),
      ),
    ).not.toThrow();
    const raw = rawEdges(cache);
    expect(raw.every((entry) => typeof entry === 'string')).toBe(true);
    expect(readConnection(cache, keyedSelection).edges.map((edge) => edge.node?.name)).toEqual([
      'tackle',
      'growl',
      'flamethrower',
    ]);
  });

  it('drops a keyed edge again when the list loses the member', () => {
    const cache = seededKeyed();
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    cache.lists.apply(
      { action: 'remove', list: 'List_Moves' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    expect(rawEdges(cache)).toEqual(['MoveEdge:e0', 'MoveEdge:e1']);
    expect(readConnection(cache, keyedSelection).edges.map((edge) => edge.node?.name)).toEqual([
      'tackle',
      'growl',
    ]);
  });

  it('reads an array that holds both record ids and inline objects', () => {
    const cache = seededKeyed();
    // The shape a cache written before the link array was protected holds: the server's edges as
    // ids with a locally synthesized object appended. Reading it must not hand out record ids.
    cache.storage.set(
      CONNECTION_ID,
      'edges',
      ['MoveEdge:e0', { __typename: 'MoveEdge', node: { __typename: 'Move', name: 'growl' } }],
      cache.storage.baseLayer(),
    );
    const { edges } = readConnection(cache, keyedSelection);
    expect(edges).toHaveLength(2);
    expect(edges[0]).toMatchObject({ __typename: 'MoveEdge', id: 'e0', cursor: 'c0' });
    expect(edges[0]?.node?.name).toBe('tackle');
    expect(edges[1]?.node?.name).toBe('growl');
  });
});
