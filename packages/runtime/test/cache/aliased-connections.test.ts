/**
 * C3 (adversarial review §1.1, corpus `F08`): an aliased connection field must not read as empty.
 *
 * The compiler accepts `myEdges: edges { … } myPageInfo: pageInfo { … }` and keeps the response keys
 * in the selection, but the page helpers indexed the payload with the schema names `edges`/`pageInfo`
 * directly. The reader now finds the entry by field name and indexes it by its response key.
 */
import { describe, expect, it } from 'vitest';

import type { FieldSpec, SubscriptionSelection, Artifact, Variables } from '../../src/index.js';
import { Cache } from '../../src/index.js';
import { asRecord } from './assert.js';
import {
  CONFIG,
  connectionSelection,
  infoArtifact,
  movesField,
  speciesPayload,
  speciesField,
  speciesSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };

/** One fixture field under a different response key, keeping its schema name in `keyRaw`. */
function aliased(selection: SubscriptionSelection, key: string, keyRaw: string): FieldSpec {
  const field = selection.fields?.[key];
  if (field === undefined) {
    throw new Error(`fixture: no ${key} field`);
  }
  return { ...field, keyRaw };
}

/** `moves { myEdges: edges { cursor node { id … } } myPageInfo: pageInfo { … } }`. */
function aliasedConnectionSelection(): SubscriptionSelection {
  const edges = aliased(connectionSelection, 'edges', 'edges');
  const node = edges.selection?.fields?.['node'];
  if (node === undefined) {
    throw new Error('fixture: the edges selection has no node field');
  }
  return {
    fields: {
      ...connectionSelection.fields,
      // `@paginate` injects the node's key field, which is what makes `edges[].id` addressable
      myEdges: {
        ...edges,
        selection: {
          fields: {
            ...edges.selection?.fields,
            node: {
              ...node,
              selection: {
                fields: {
                  ...node.selection?.fields,
                  id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                },
              },
            },
          },
        },
      },
      myPageInfo: aliased(connectionSelection, 'pageInfo', 'pageInfo'),
    },
  };
}

/** The same object without the two schema-name keys, so the aliases are the only way in. */
function onlyAliases(selection: SubscriptionSelection): SubscriptionSelection {
  const fields: Record<string, FieldSpec> = {};
  for (const [name, field] of Object.entries(selection.fields ?? {})) {
    if (name !== 'edges' && name !== 'pageInfo') {
      fields[name] = field;
    }
  }
  return { fields };
}

/** The paginated `moves` field carrying the aliased connection, optionally as a `@list`. */
function aliasedMoves(options: { list: boolean }): FieldSpec {
  const base = movesField();
  const connection = onlyAliases(aliasedConnectionSelection());
  const list = options.list ? { name: 'Moves', connection: true, type: 'SpeciesMove' } : undefined;
  return {
    ...base,
    ...(list === undefined ? {} : { list }),
    selection: connection,
  };
}

/** The document selection carrying the aliased connection. */
function aliasedSpeciesSelection(options: { list: boolean }): SubscriptionSelection {
  const species = speciesField();
  return {
    fields: {
      species: {
        ...species,
        selection: {
          ...speciesSelection,
          fields: { ...speciesSelection.fields, moves: aliasedMoves(options) },
        },
      },
    },
  };
}

/** The `Info` artifact whose `moves` field reads through the aliases. */
function aliasedArtifact(options: { list: boolean }): Artifact<'query'> {
  return { ...infoArtifact(), selection: aliasedSpeciesSelection(options) };
}

/** One aliased connection page: the node carries the key field the compiler injects for `@paginate`. */
function aliasedMovesPayload(): Record<string, unknown> {
  return {
    __typename: 'SpeciesMoveConnection',
    myEdges: [
      {
        __typename: 'SpeciesMoveEdge',
        cursor: '0',
        node: {
          __typename: 'SpeciesMove',
          id: 1,
          learned_at: 1,
          method: 'level-up',
          move: { __typename: 'Move', name: 'tackle', power: 40 },
        },
      },
    ],
    myPageInfo: {
      __typename: 'PageInfo',
      startCursor: '0',
      endCursor: '0',
      hasNextPage: true,
      hasPreviousPage: false,
    },
  };
}

/** A cache holding one aliased connection page. */
function seeded(options: { list: boolean }): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: aliasedSpeciesSelection(options),
    data: { species: speciesPayload({ moves: aliasedMovesPayload() }) },
    variables: VARIABLES,
  });
  return cache;
}

describe('C3 — aliased connection fields (§6.8, §7.4)', () => {
  it('I1: `connection()` returns the aliased edges and pageInfo', () => {
    const cache = seeded({ list: false });
    const snapshot = cache.connection(aliasedArtifact({ list: false }), VARIABLES);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.edges).toEqual([{ cursor: '0', id: 'SpeciesMove:1' }]);
    expect(snapshot?.pageInfo).toEqual({
      startCursor: '0',
      endCursor: '0',
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(snapshot?.complete).toBe(true);
  });

  it('I2: `@list` membership is seeded from the aliased edges', () => {
    const cache = seeded({ list: true });
    expect(cache.list('Moves').ids()).toEqual(['SpeciesMove:1']);
  });

  it('reads the aliased edges through an unmasked read as well', () => {
    const cache = seeded({ list: false });
    const field = aliasedMoves({ list: false });
    const read = cache.read({ selection: { fields: { moves: field } }, parent: 'Species:1', variables: VARIABLES, mask: false });
    const connection = asRecord(asRecord(read.data)['moves']);
    expect(connection['myEdges']).toBeDefined();
    expect(connection['edges']).toBeUndefined();
  });
});
