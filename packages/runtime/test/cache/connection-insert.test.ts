/**
 * A connection insert synthesizes an edge (§6.7, §7.4).
 *
 * Houdini's `addToList` writes `{ __typename: "<T>Edge", node }` with **no cursor** into the
 * connection's `edges` (`cache/lists.ts:310-362`), and the read path deliberately does not report
 * the missing cursor as partial data (`cache/index.ts:1313-1336`). Flamme used to write membership
 * ids only, so `edges` did not reflect a local insert until a refetch.
 */
import { describe, expect, it } from 'vitest';

import { Cache, type FieldSpec, type SubscriptionSelection } from '../../src/index.js';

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

/** One edge as the read hands it back. */
interface EdgeShape {
  readonly __typename?: string;
  readonly cursor?: string | null;
  readonly node?: { readonly __typename?: string; readonly name?: string };
}

/** The connection as an unmasked read sees it. */
function readConnection(cache: Cache): { edges: readonly EdgeShape[]; partial: boolean } {
  const result = cache.read<{ readonly moves?: { readonly edges?: readonly EdgeShape[] } }>({
    selection,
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
});
