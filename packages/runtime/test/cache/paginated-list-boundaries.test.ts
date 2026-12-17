/**
 * Regression and contract proofs for FLM-10: paginated list inserts respect page boundaries
 * (`hasNextPage` / `hasPreviousPage` and offset page limits).
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  createClient,
  type Artifact,
  type FieldSpec,
  type ListSpec,
  type SubscriptionSelection,
} from '../../src/index.js';

const CONFIG = { keys: { Move: ['name'] }, defaultKeys: ['id'] };
const ROOT = '_ROOT_';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
  visible: true,
};

const NAME_FIELD: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: 'name',
  visible: true,
};

function cursorConnectionField(
  mode: 'Infinite' | 'SinglePage',
  listOverrides: Partial<ListSpec> = {},
  keyRaw = mode === 'Infinite' ? 'moves::paginated' : 'moves(first: $first, after: $after)',
): FieldSpec {
  return {
    type: 'MoveConnection',
    modifiers: 'MoveConnection!',
    keyRaw,
    visible: true,
    list: { name: 'List_Moves', connection: true, type: 'Move', ...listOverrides },
    pagination: {
      path: ['moves'],
      method: 'cursor',
      mode,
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
          updates: mode === 'Infinite' ? ['append', 'prepend'] : [],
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
                  fields: { __typename: TYPENAME, name: NAME_FIELD },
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
  };
}

function offsetListField(
  mode: 'Infinite' | 'SinglePage',
  listOverrides: Partial<ListSpec> = {},
): FieldSpec {
  return {
    type: 'Move',
    modifiers: '[Move!]!',
    keyRaw:
      mode === 'Infinite'
        ? 'moves(limit: $limit, offset: 0)::paginated'
        : 'moves(limit: $limit, offset: $offset)',
    visible: true,
    updates: mode === 'Infinite' ? ['append'] : [],
    list: { name: 'Offset_Moves', connection: false, type: 'Move', ...listOverrides },
    pagination: {
      path: ['moves'],
      method: 'offset',
      mode,
      pageSize: 2,
      embedded: false,
      targetType: 'Query',
      paginated: true,
      direction: 'forward',
      supportsForward: true,
      supportsBackward: false,
    },
    selection: {
      fields: { __typename: TYPENAME, name: NAME_FIELD },
    },
  };
}

function pageData(
  names: readonly string[],
  pageInfo: { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean },
): Record<string, unknown> {
  return {
    moves: {
      __typename: 'MoveConnection',
      edges: names.map((name, index) => ({
        __typename: 'MoveEdge',
        cursor: `${name}-${index}`,
        node: { __typename: 'Move', name },
      })),
      pageInfo: { __typename: 'PageInfo', ...pageInfo },
    },
  };
}

function writeMove(cache: Cache, name: string, layer = cache.storage.baseLayer()): void {
  cache.write({
    selection: { fields: { __typename: TYPENAME, name: NAME_FIELD } },
    parent: `Move:${name}`,
    data: { __typename: 'Move', name },
    variables: {},
    layer,
  });
}

function readEdgeNames(
  cache: Cache,
  selection: SubscriptionSelection,
  variables: Record<string, unknown> = {},
): readonly string[] {
  const read = cache.read<{
    readonly moves?: { readonly edges?: readonly { readonly node?: { readonly name?: string } }[] };
  }>({
    selection,
    parent: ROOT,
    variables,
    mask: false,
  });
  return (read.data?.moves?.edges ?? []).map((edge) => edge.node?.name ?? '');
}

function readOffsetNames(
  cache: Cache,
  selection: SubscriptionSelection,
  variables: Record<string, unknown> = {},
): readonly string[] {
  const read = cache.read<{
    readonly moves?: readonly { readonly name?: string }[];
  }>({
    selection,
    parent: ROOT,
    variables,
    mask: false,
  });
  return (read.data?.moves ?? []).map((item) => item.name ?? '');
}

describe('paginated list insert boundaries (FLM-10)', () => {
  it('holds appends while hasNextPage is true on an Infinite connection, deduplicates server items, and flushes at the end', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });
    writeMove(cache, 'flamethrower');
    writeMove(cache, 'ember');
    writeMove(cache, 'scratch');

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:ember',
      cache.storage.baseLayer(),
    );
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:scratch',
      cache.storage.baseLayer(),
    );

    expect(readEdgeNames(cache, selection)).toEqual(['scratch', 'tackle', 'growl']);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['flamethrower'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(readEdgeNames(cache, selection)).toEqual(['scratch', 'tackle', 'growl', 'flamethrower']);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['vine-whip'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(readEdgeNames(cache, selection)).toEqual([
      'scratch',
      'tackle',
      'growl',
      'flamethrower',
      'vine-whip',
      'ember',
    ]);
  });

  it('holds multiple prepends while hasPreviousPage is true and preserves newer-first order when flushed', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['b', 'c'], { hasNextPage: false, hasPreviousPage: true }),
      variables: {},
    });
    writeMove(cache, 'x');
    writeMove(cache, 'y');

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:x',
      cache.storage.baseLayer(),
    );
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:y',
      cache.storage.baseLayer(),
    );

    expect(readEdgeNames(cache, selection)).toEqual(['b', 'c']);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['a'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['prepend'],
    });
    expect(readEdgeNames(cache, selection)).toEqual(['y', 'x', 'a', 'b', 'c']);
  });

  it('respects page boundaries for SinglePage cursor connections', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('SinglePage') },
    };

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: { first: 2, after: null },
    });
    writeMove(cache, 'flamethrower');
    writeMove(cache, 'scratch');

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    expect(readEdgeNames(cache, selection, { first: 2, after: null })).toEqual(['tackle', 'growl']);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['vine-whip'], { hasNextPage: false, hasPreviousPage: true }),
      variables: { first: 2, after: 'c1' },
    });
    expect(readEdgeNames(cache, selection, { first: 2, after: 'c1' })).toEqual([
      'vine-whip',
      'flamethrower',
    ]);

    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:scratch',
      cache.storage.baseLayer(),
    );
    expect(readEdgeNames(cache, selection, { first: 2, after: 'c1' })).toEqual([
      'vine-whip',
      'flamethrower',
    ]);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: { first: 2, after: null },
    });
    expect(readEdgeNames(cache, selection, { first: 2, after: null })).toEqual([
      'scratch',
      'tackle',
      'growl',
    ]);
  });

  it('respects page boundaries for Infinite and SinglePage offset-paginated lists', () => {
    const infiniteCache = new Cache(CONFIG);
    const infiniteSelection: SubscriptionSelection = {
      fields: { moves: offsetListField('Infinite') },
    };

    infiniteCache.write({
      selection: infiniteSelection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'tackle' },
          { __typename: 'Move', name: 'growl' },
        ],
      },
      variables: { limit: 2, offset: 0 },
    });
    writeMove(infiniteCache, 'flamethrower');

    infiniteCache.lists.apply(
      { action: 'insert', list: 'Offset_Moves', position: 'last' },
      'Move:flamethrower',
      infiniteCache.storage.baseLayer(),
    );
    expect(readOffsetNames(infiniteCache, infiniteSelection, { limit: 2, offset: 0 })).toEqual([
      'tackle',
      'growl',
    ]);

    infiniteCache.write({
      selection: infiniteSelection,
      parent: ROOT,
      data: {
        moves: [{ __typename: 'Move', name: 'ember' }],
      },
      variables: { limit: 2, offset: 2 },
      applyUpdates: ['append'],
    });
    expect(readOffsetNames(infiniteCache, infiniteSelection, { limit: 2, offset: 0 })).toEqual([
      'tackle',
      'growl',
      'ember',
      'flamethrower',
    ]);

    const singleCache = new Cache(CONFIG);
    const singleSelection: SubscriptionSelection = {
      fields: { moves: offsetListField('SinglePage') },
    };
    singleCache.write({
      selection: singleSelection,
      parent: ROOT,
      data: {
        moves: [{ __typename: 'Move', name: 'ember' }],
      },
      variables: { limit: 2, offset: 2 },
    });
    writeMove(singleCache, 'scratch');
    singleCache.lists.apply(
      { action: 'insert', list: 'Offset_Moves', position: 'first' },
      'Move:scratch',
      singleCache.storage.baseLayer(),
    );
    expect(readOffsetNames(singleCache, singleSelection, { limit: 2, offset: 2 })).toEqual([
      'ember',
    ]);

    singleCache.write({
      selection: singleSelection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'tackle' },
          { __typename: 'Move', name: 'growl' },
        ],
      },
      variables: { limit: 2, offset: 0 },
    });
    expect(readOffsetNames(singleCache, singleSelection, { limit: 2, offset: 0 })).toEqual([
      'scratch',
      'tackle',
      'growl',
    ]);
  });

  it('removes a held insert when its optimistic layer rolls back', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });

    const layer = cache.createLayer(true);
    writeMove(cache, 'flamethrower', layer);
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      layer,
    );
    expect(readEdgeNames(cache, selection)).toEqual(['tackle', 'growl']);

    cache.clearLayer(layer, { resolve: false });

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['ember'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(readEdgeNames(cache, selection)).toEqual(['tackle', 'growl', 'ember']);
  });

  it('shows the item immediately when insert: visible opt-in is set on the list or operation', () => {
    const listOptIn = new Cache(CONFIG);
    const visibleSelection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite', { insert: 'visible' }) },
    };
    listOptIn.write({
      selection: visibleSelection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });
    writeMove(listOptIn, 'flamethrower');

    listOptIn.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      listOptIn.storage.baseLayer(),
    );
    expect(readEdgeNames(listOptIn, visibleSelection)).toEqual(['tackle', 'growl', 'flamethrower']);

    const opOptIn = new Cache(CONFIG);
    const defaultSelection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };
    opOptIn.write({
      selection: defaultSelection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });
    writeMove(opOptIn, 'flamethrower');

    opOptIn.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last', insert: 'visible' },
      'Move:flamethrower',
      opOptIn.storage.baseLayer(),
    );
    expect(readEdgeNames(opOptIn, defaultSelection)).toEqual(['tackle', 'growl', 'flamethrower']);

    const handleOptIn = new Cache(CONFIG);
    handleOptIn.write({
      selection: defaultSelection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });
    writeMove(handleOptIn, 'flamethrower');
    handleOptIn.list('List_Moves').insert('Move:flamethrower', 'last', { insert: 'visible' });
    expect(readEdgeNames(handleOptIn, defaultSelection)).toEqual([
      'tackle',
      'growl',
      'flamethrower',
    ]);
  });

  it('applies the same page-boundary rule to subscription payloads carrying list inserts', async () => {
    let emit:
      ((response: { readonly data: Readonly<Record<string, unknown>> | null }) => void) | undefined;
    let opened: (() => void) | undefined;
    const ready = new Promise<void>((resolve) => {
      opened = resolve;
    });
    const client = createClient({
      fetch: async () => ({ data: null }),
      subscribe: (_request, handlers) => {
        emit = (response) => handlers.next(response);
        opened?.();
        return () => {};
      },
      keys: CONFIG.keys,
      defaultKeys: CONFIG.defaultKeys,
    });
    const listSelection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };
    client.cache.write({
      selection: listSelection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });

    const subscriptionArtifact: Artifact<'subscription'> = {
      name: 'MoveAdded',
      kind: 'subscription',
      hash: 'move-added-hash',
      raw: 'subscription MoveAdded { moveAdded { __typename name } }',
      rootType: 'Subscription',
      selection: {
        fields: {
          moveAdded: {
            type: 'Move',
            modifiers: 'Move!',
            keyRaw: 'moveAdded',
            visible: true,
            operations: [{ action: 'insert', list: 'List_Moves', position: 'last' }],
            selection: { fields: { __typename: TYPENAME, name: NAME_FIELD } },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const stop = client.subscribe(subscriptionArtifact, {}, { next: () => {} });
    await ready;
    emit?.({ data: { moveAdded: { __typename: 'Move', name: 'flamethrower' } } });

    expect(readEdgeNames(client.cache, listSelection)).toEqual(['tackle', 'growl']);

    client.cache.write({
      selection: listSelection,
      parent: ROOT,
      data: pageData(['ember'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(readEdgeNames(client.cache, listSelection)).toEqual([
      'tackle',
      'growl',
      'ember',
      'flamethrower',
    ]);
    stop();
  });

  it('preserves the untouched edge when appending or prepending in an Infinite offset window', () => {
    const cache = new Cache(CONFIG);
    const bidirectionalOffset: FieldSpec = {
      ...offsetListField('Infinite'),
      updates: ['append', 'prepend'],
      pagination: {
        path: ['moves'],
        method: 'offset',
        mode: 'Infinite',
        pageSize: 2,
        embedded: false,
        targetType: 'Query',
        paginated: true,
        direction: 'both',
        supportsForward: true,
        supportsBackward: true,
      },
    };
    const selection: SubscriptionSelection = { fields: { moves: bidirectionalOffset } };

    cache.write({
      selection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'm20' },
          { __typename: 'Move', name: 'm21' },
        ],
      },
      variables: { limit: 2, offset: 20 },
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: true,
      hasPreviousPage: true,
    });

    writeMove(cache, 'front-new');
    cache.lists.apply(
      { action: 'insert', list: 'Offset_Moves', position: 'first' },
      'Move:front-new',
      cache.storage.baseLayer(),
    );
    expect(cache.lists.pendingIds('Offset_Moves', 'first')).toEqual(['Move:front-new']);

    cache.write({
      selection,
      parent: ROOT,
      data: { moves: [{ __typename: 'Move', name: 'm22' }] },
      variables: { limit: 2, offset: 22 },
      applyUpdates: ['append'],
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(cache.lists.pendingIds('Offset_Moves', 'first')).toEqual(['Move:front-new']);

    cache.write({
      selection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'm18' },
          { __typename: 'Move', name: 'm19' },
        ],
      },
      variables: { limit: 2, offset: 18 },
      applyUpdates: ['prepend'],
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: false,
      hasPreviousPage: true,
    });

    cache.write({
      selection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'm0' },
          { __typename: 'Move', name: 'm1' },
        ],
      },
      variables: { limit: 2, offset: 0 },
      applyUpdates: ['prepend'],
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: false,
      hasPreviousPage: false,
    });
    expect(cache.lists.pendingIds('Offset_Moves', 'first')).toEqual([]);
    expect(cache.lists.ids('Offset_Moves')[0]).toBe('Move:front-new');
  });

  it('scopes offset boundary updates to the layer so rolling back an optimistic page write restores prior bounds', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = { fields: { moves: offsetListField('Infinite') } };

    cache.write({
      selection,
      parent: ROOT,
      data: {
        moves: [
          { __typename: 'Move', name: 'tackle' },
          { __typename: 'Move', name: 'growl' },
        ],
      },
      variables: { limit: 2, offset: 0 },
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const optimisticLayer = cache.createLayer(true);
    cache.write({
      selection,
      parent: ROOT,
      data: { moves: [{ __typename: 'Move', name: 'ember' }] },
      variables: { limit: 2, offset: 2 },
      applyUpdates: ['append'],
      layer: optimisticLayer,
    });
    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: false,
      hasPreviousPage: false,
    });

    cache.clearLayer(optimisticLayer, { resolve: false });

    expect(cache.lists.bounds('Offset_Moves')).toEqual({
      hasNextPage: true,
      hasPreviousPage: false,
    });
    writeMove(cache, 'flamethrower');
    cache.lists.apply(
      { action: 'insert', list: 'Offset_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    expect(cache.lists.ids('Offset_Moves')).toEqual(['Move:tackle', 'Move:growl']);
    expect(cache.lists.pendingIds('Offset_Moves', 'last')).toEqual(['Move:flamethrower']);
  });

  it('keeps pending inserts layer-owned so removing a lower optimistic layer does not leak its id into a surviving upper layer', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };
    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: false }),
      variables: {},
    });

    const layer1 = cache.createLayer(true);
    writeMove(cache, 'ember', layer1);
    cache.lists.apply({ action: 'insert', list: 'List_Moves', position: 'last' }, 'Move:ember', layer1);

    const layer2 = cache.createLayer(true);
    writeMove(cache, 'flamethrower', layer2);
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      layer2,
    );

    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual([
      'Move:ember',
      'Move:flamethrower',
    ]);

    const indexOfLayer1 = cache.storage.layers.indexOf(layer1);
    cache.storage.layers.splice(indexOfLayer1, 1);

    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:flamethrower']);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['water-gun'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(readEdgeNames(cache, selection)).toEqual([
      'tackle',
      'growl',
      'water-gun',
      'flamethrower',
    ]);
    expect(cache.lists.ids('List_Moves')).toEqual([
      'Move:tackle',
      'Move:growl',
      'Move:water-gun',
      'Move:flamethrower',
    ]);
  });

  it('remaps @optimisticKey staged pending inserts on mutation confirmation and reconciles on final page', async () => {
    const idConfig = { keys: { Move: ['id'] }, defaultKeys: ['id'] };
    let resolveMutation: ((value: { readonly data: Record<string, unknown> }) => void) | undefined;
    let markStarted: (() => void) | undefined;
    const fetchStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const client = createClient({
      fetch: async () =>
        new Promise<{ readonly data: Record<string, unknown> }>((resolve) => {
          resolveMutation = resolve;
          markStarted?.();
        }),
      keys: idConfig.keys,
      defaultKeys: idConfig.defaultKeys,
    });
    const idField: FieldSpec = {
      type: 'ID',
      modifiers: 'ID!',
      keyRaw: 'id',
      visible: true,
    };
    const connectionSelection: SubscriptionSelection = {
      fields: {
        moves: {
          ...cursorConnectionField('Infinite'),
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
                        fields: { __typename: TYPENAME, id: idField, name: NAME_FIELD },
                      },
                    },
                  },
                },
              },
              pageInfo: cursorConnectionField('Infinite').selection!.fields!['pageInfo']!,
            },
          },
        },
      },
    };

    client.cache.write({
      selection: connectionSelection,
      parent: ROOT,
      data: {
        moves: {
          __typename: 'MoveConnection',
          edges: [
            { __typename: 'MoveEdge', cursor: 'c1', node: { __typename: 'Move', id: '1', name: 'tackle' } },
          ],
          pageInfo: { __typename: 'PageInfo', hasNextPage: true, hasPreviousPage: false },
        },
      },
      variables: {},
    });

    const addMoveArtifact: Artifact<'mutation'> = {
      name: 'AddMove',
      kind: 'mutation',
      hash: 'add-move-opt-key',
      raw: 'mutation AddMove { addMove { __typename id name } }',
      rootType: 'Mutation',
      optimisticKeys: true,
      selection: {
        fields: {
          addMove: {
            type: 'Move',
            modifiers: 'Move!',
            keyRaw: 'addMove',
            visible: true,
            operations: [{ action: 'insert', list: 'List_Moves', position: 'last' }],
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { ...idField, optimisticKey: true },
                name: NAME_FIELD,
              },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const pendingMutation = client.mutate(addMoveArtifact, {
      variables: {},
      optimistic: { addMove: { __typename: 'Move', name: 'flamethrower' } },
    });
    await fetchStarted;

    const stagedOptimistic = client.cache.lists.pendingIds('List_Moves', 'last');
    expect(stagedOptimistic).toHaveLength(1);
    expect(stagedOptimistic[0]).toMatch(/^Move:@@optimistic:/);
    expect(stagedOptimistic[0]).not.toBe('Move:99');
    expect(client.cache.lists.ids('List_Moves')).toEqual(['Move:1']);

    resolveMutation?.({
      data: { addMove: { __typename: 'Move', id: '99', name: 'flamethrower' } },
    });
    await pendingMutation;

    expect(client.cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:99']);
    expect(client.cache.lists.ids('List_Moves')).toEqual(['Move:1']);

    client.cache.write({
      selection: connectionSelection,
      parent: ROOT,
      data: {
        moves: {
          __typename: 'MoveConnection',
          edges: [
            { __typename: 'MoveEdge', cursor: 'c2', node: { __typename: 'Move', id: '2', name: 'growl' } },
          ],
          pageInfo: { __typename: 'PageInfo', hasNextPage: false, hasPreviousPage: false },
        },
      },
      variables: {},
      applyUpdates: ['append'],
    });

    expect(client.cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);
    expect(client.cache.lists.ids('List_Moves')).toEqual(['Move:1', 'Move:2', 'Move:99']);
  });

  it('moves a lower-layer pending id between edges without duplicating on fold, rollback, resolve, or double-edge reconcile', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: { moves: cursorConnectionField('Infinite') },
    };
    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['tackle', 'growl'], { hasNextPage: true, hasPreviousPage: true }),
      variables: {},
    });

    writeMove(cache, 'flamethrower');
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'last' },
      'Move:flamethrower',
      cache.storage.baseLayer(),
    );
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:flamethrower']);
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual([]);

    const rollbackLayer = cache.createLayer(true);
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:flamethrower',
      rollbackLayer,
    );
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual(['Move:flamethrower']);
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);

    cache.clearLayer(rollbackLayer, { resolve: false });
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual([]);
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual(['Move:flamethrower']);

    const resolveLayer = cache.createLayer(true);
    cache.lists.apply(
      { action: 'insert', list: 'List_Moves', position: 'first' },
      'Move:flamethrower',
      resolveLayer,
    );
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual(['Move:flamethrower']);
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);

    cache.clearLayer(resolveLayer, { resolve: true });
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual(['Move:flamethrower']);
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);

    cache.write({
      selection,
      parent: ROOT,
      data: pageData(['ember'], { hasNextPage: false, hasPreviousPage: false }),
      variables: {},
      applyUpdates: ['append'],
    });
    expect(cache.lists.pendingIds('List_Moves', 'first')).toEqual([]);
    expect(cache.lists.pendingIds('List_Moves', 'last')).toEqual([]);
    expect(cache.lists.ids('List_Moves')).toEqual([
      'Move:flamethrower',
      'Move:tackle',
      'Move:growl',
      'Move:ember',
    ]);
    expect(readEdgeNames(cache, selection)).toEqual(['flamethrower', 'tackle', 'growl', 'ember']);
  });
});
