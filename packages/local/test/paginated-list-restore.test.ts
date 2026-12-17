/**
 * Regression proof for FLM-10: hydrating/restoring a partially loaded paginated list via
 * `@flamme/local` preserves its page-boundary metadata so replayed optimistic inserts wait for
 * unloaded pages before any fresh page query runs.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
} from '@flamme/runtime';
import { createLocalFirst, memoryAdapter } from '../src/index.js';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const ID_FIELD: FieldSpec = {
  type: 'ID',
  modifiers: 'ID!',
  keyRaw: 'id',
  visible: true,
};

const NAME_FIELD: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: 'name',
  visible: true,
};

const MOVES_SELECTION: SubscriptionSelection = {
  fields: {
    moves: {
      type: 'MoveConnection',
      modifiers: 'MoveConnection!',
      keyRaw: 'moves::paginated',
      visible: true,
      list: { name: 'List_Moves', connection: true, type: 'Move' },
      pagination: {
        path: ['moves'],
        method: 'cursor',
        mode: 'Infinite',
        pageSize: 2,
        embedded: false,
        targetType: 'Query',
        paginated: true,
        direction: 'both',
        supportsForward: true,
        supportsBackward: true,
      },
      selection: {
        fields: {
          __typename: TYPENAME,
          edges: {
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
                    fields: { __typename: TYPENAME, id: ID_FIELD, name: NAME_FIELD },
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
                hasNextPage: {
                  type: 'Boolean',
                  modifiers: 'Boolean!',
                  keyRaw: 'hasNextPage',
                  visible: true,
                },
                hasPreviousPage: {
                  type: 'Boolean',
                  modifiers: 'Boolean!',
                  keyRaw: 'hasPreviousPage',
                  visible: true,
                },
              },
            },
          },
        },
      },
    },
  },
};

const ADD_MOVE_MUTATION: Artifact<'mutation'> = {
  name: 'AddMove',
  kind: 'mutation',
  hash: 'add-move-local-restore',
  raw: 'mutation AddMove { addMove { __typename id name } }',
  rootType: 'Mutation',
  selection: {
    fields: {
      addMove: {
        type: 'Move',
        modifiers: 'Move!',
        keyRaw: 'addMove',
        visible: true,
        operations: [{ action: 'insert', list: 'List_Moves', position: 'last' }],
        selection: { fields: { __typename: TYPENAME, id: ID_FIELD, name: NAME_FIELD } },
      },
    },
  },
  stripVariables: [],
  pluginData: {},
};

describe('local-first restore preserves paginated list boundaries (FLM-10)', () => {
  it('holds replayed optimistic inserts on restore before any fresh page write and flushes when the last page lands', async () => {
    const adapter = memoryAdapter();

    const firstClient = createClient({
      fetch: async () => ({ data: null }),
      keys: { Move: ['id'] },
      defaultKeys: ['id'],
    });
    const firstLocal = createLocalFirst({
      client: firstClient,
      adapter,
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await firstLocal.restore();

    firstClient.cache.write({
      selection: MOVES_SELECTION,
      parent: '_ROOT_',
      data: {
        moves: {
          __typename: 'MoveConnection',
          edges: [
            {
              __typename: 'MoveEdge',
              cursor: 'c1',
              node: { __typename: 'Move', id: '1', name: 'tackle' },
            },
            {
              __typename: 'MoveEdge',
              cursor: 'c2',
              node: { __typename: 'Move', id: '2', name: 'growl' },
            },
          ],
          pageInfo: { __typename: 'PageInfo', hasNextPage: true, hasPreviousPage: false },
        },
      },
      variables: {},
    });

    await firstLocal.mutate(ADD_MOVE_MUTATION, {
      variables: {},
      optimistic: { addMove: { __typename: 'Move', id: '3', name: 'flamethrower' } },
    });
    await firstLocal.persist();

    expect(firstClient.cache.lists.ids('List_Moves')).toEqual(['Move:1', 'Move:2']);
    expect(firstClient.cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:3']);
    firstLocal.dispose();

    const restoredClient = createClient({
      fetch: async () => ({ data: null }),
      keys: { Move: ['id'] },
      defaultKeys: ['id'],
    });
    const restoredLocal = createLocalFirst({
      client: restoredClient,
      adapter,
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });

    await restoredLocal.restore();

    expect(restoredClient.cache.lists.bounds('List_Moves')).toEqual({
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(restoredClient.cache.lists.ids('List_Moves')).toEqual(['Move:1', 'Move:2']);
    expect(restoredClient.cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:3']);

    restoredClient.cache.write({
      selection: MOVES_SELECTION,
      parent: '_ROOT_',
      data: {
        moves: {
          __typename: 'MoveConnection',
          edges: [
            {
              __typename: 'MoveEdge',
              cursor: 'c3',
              node: { __typename: 'Move', id: '4', name: 'ember' },
            },
          ],
          pageInfo: { __typename: 'PageInfo', hasNextPage: false, hasPreviousPage: false },
        },
      },
      variables: {},
      applyUpdates: ['append'],
    });

    expect(restoredClient.cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);
    expect(restoredClient.cache.lists.ids('List_Moves')).toEqual([
      'Move:1',
      'Move:2',
      'Move:4',
      'Move:3',
    ]);

    restoredLocal.dispose();
  });
});
