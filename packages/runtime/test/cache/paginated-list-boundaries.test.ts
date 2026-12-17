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
});
