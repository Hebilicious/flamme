/**
 * The `@optimisticKey` helpers of §7.14, unit-tested directly.
 *
 * `client/optimistic-key.test.ts` covers the behaviour through a mutation; this file covers the walk
 * itself, which is where the shapes a payload can take live: an absent key, `null`, an empty string,
 * a list of created records, an abstract field's branches, and a document that marks nothing (which
 * must be returned untouched, so a project that never uses the directive pays nothing).
 */
import { beforeEach, describe, expect, it } from 'vitest';

import type { Artifact, SubscriptionSelection } from '../src/index.js';
import {
  hasOptimisticKeys,
  isOptimisticId,
  nextOptimisticId,
  OPTIMISTIC_ID_PREFIX,
  optimisticRecordId,
  resetOptimisticIds,
  stampOptimisticKeys,
  valueAtPath,
} from '../src/optimistic.js';

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;

/** `id` marked `@optimisticKey`, plus a name. */
const markedSelection = (extra: Record<string, unknown> = {}): SubscriptionSelection => ({
  fields: {
    __typename: TYPENAME,
    id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true, optimisticKey: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    ...extra,
  },
});

function artifactWith(selection: SubscriptionSelection, flagged = false): Artifact {
  return {
    name: 'Create',
    kind: 'mutation',
    hash: 'hash',
    raw: 'mutation Create { create { id name } }',
    rootType: 'Mutation',
    selection,
    stripVariables: [],
    pluginData: {},
    ...(flagged ? { optimisticKeys: true } : {}),
  };
}

/** `create { id name }`: the record the directive is about. */
function createArtifact(flagged = false): Artifact {
  return artifactWith(
    {
      fields: {
        create: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'create',
          visible: true,
          selection: markedSelection(),
        },
      },
    },
    flagged,
  );
}

beforeEach(() => {
  resetOptimisticIds();
});

describe('optimistic ids', () => {
  it('are recognisable and namespaced', () => {
    expect(OPTIMISTIC_ID_PREFIX).toBe('@@optimistic:');
    expect(isOptimisticId(nextOptimisticId())).toBe(true);
    expect(isOptimisticId(1)).toBe(false);
    expect(isOptimisticId(null)).toBe(false);
    expect(isOptimisticId('Species:1')).toBe(false);
  });

  it('are handed out one at a time', () => {
    expect(nextOptimisticId()).toBe('@@optimistic:1');
    expect(nextOptimisticId()).toBe('@@optimistic:2');
    expect(optimisticRecordId({ path: [], type: 'Species', value: '@@optimistic:2' })).toBe(
      'Species:@@optimistic:2',
    );
  });
});

describe('stampOptimisticKeys', () => {
  it('returns the payload untouched when the document marks no field', () => {
    const data = { create: { id: 4, name: 'Bulbasaur' } };
    const plain: Artifact = {
      ...createArtifact(),
      selection: {
        fields: {
          create: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'create',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
              },
            },
          },
        },
      },
    };

    const stamped = stampOptimisticKeys(plain, data);
    // identity, not a copy: a project that never uses the directive pays nothing
    expect(stamped.data).toBe(data);
    expect(stamped.sites).toEqual([]);
    expect(hasOptimisticKeys(plain)).toBe(false);
  });

  it('detects the directive on a field and on the artifact flag', () => {
    const nested = artifactWith({
      fields: {
        outer: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'outer',
          visible: true,
          selection: markedSelection(),
        },
      },
    });
    expect(hasOptimisticKeys(nested)).toBe(true);
    expect(hasOptimisticKeys(createArtifact(true))).toBe(true);
  });

  it('stamps an absent key, a null key and an empty string, and leaves a real value alone', () => {
    const artifact = createArtifact();
    const stamped = stampOptimisticKeys(artifact, {
      create: { name: 'no id at all' },
    });
    expect(stamped.data).toEqual({ create: { name: 'no id at all', id: '@@optimistic:1' } });
    expect(stamped.sites).toEqual([{ path: ['create'], type: 'Species', value: '@@optimistic:1' }]);

    resetOptimisticIds();
    expect(stampOptimisticKeys(artifact, { create: { id: null, name: 'null' } }).sites).toHaveLength(1);
    resetOptimisticIds();
    expect(stampOptimisticKeys(artifact, { create: { id: '', name: 'empty' } }).sites).toHaveLength(1);
    resetOptimisticIds();
    expect(stampOptimisticKeys(artifact, { create: { id: 9, name: 'given' } }).sites).toEqual([]);
  });

  it('stamps every element of a list of created records', () => {
    const artifact = artifactWith({
      fields: {
        createMany: {
          type: 'Species',
          modifiers: '[Species!]!',
          keyRaw: 'createMany',
          visible: true,
          selection: markedSelection(),
        },
      },
    });

    const stamped = stampOptimisticKeys(artifact, {
      createMany: [{ name: 'one' }, { name: 'two' }],
    });

    expect(stamped.sites.map((site) => site.path)).toEqual([
      ['createMany', 0],
      ['createMany', 1],
    ]);
    expect(stamped.data).toEqual({
      createMany: [
        { name: 'one', id: '@@optimistic:1' },
        { name: 'two', id: '@@optimistic:2' },
      ],
    });
  });

  it('walks the branches of an abstract field', () => {
    const artifact = artifactWith({
      fields: {
        node: {
          type: 'Node',
          modifiers: 'Node',
          keyRaw: 'node',
          visible: true,
          abstractFields: { Species: markedSelection() },
        },
      },
    });

    const stamped = stampOptimisticKeys(artifact, {
      node: { __typename: 'Species', name: 'Bulbasaur' },
    });

    expect(stamped.sites).toEqual([{ path: ['node'], type: 'Species', value: '@@optimistic:1' }]);
  });

  it('walks past a value that is not a record at all', () => {
    const artifact = createArtifact();
    const stamped = stampOptimisticKeys(artifact, { create: null, other: 3 });
    expect(stamped.data).toEqual({ create: null, other: 3 });
    expect(stamped.sites).toEqual([]);
  });

  it('valueAtPath reads indices, stops at a missing step and tolerates a scalar root', () => {
    const data = { a: { b: [{ c: 1 }] } };
    expect(valueAtPath(data, ['a', 'b', 0, 'c'])).toBe(1);
    expect(valueAtPath(data, ['a', 'b', 5, 'c'])).toBeUndefined();
    expect(valueAtPath(data, ['a', 'nope', 'c'])).toBeUndefined();
    expect(valueAtPath(3, ['a'])).toBeUndefined();
    expect(valueAtPath([1, 2], [1])).toBe(2);
    expect(valueAtPath([1, 2], ['a'])).toBeUndefined();
  });
});
