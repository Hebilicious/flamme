/**
 * Edge-case tests for the cache slice: the guards, error paths and less common shapes that the
 * property suites do not reach. Every test here exists because the line it covers is a behaviour
 * (a degraded payload, an inline value, an unregistered fragment, a stale clock, a guard), not
 * because a coverage number asked for it.
 */
import { describe, expect, it } from 'vitest';

import { canonicalJSON, computeID, evaluateKey, fnv1a32 } from '../../src/cache/keys.js';
import { StaleManager } from '../../src/cache/stale.js';
import { InMemoryStorage } from '../../src/cache/storage.js';
import {
  Cache,
  writeDocument,
  GarbageCollector,
  isPending,
  PendingValue,
  type CacheLayer,
  type ListOperation,
  type RecordId,
  type SubscriptionSelection,
  type Variables,
} from '../../src/index.js';
import { asArray, asRecord } from './assert.js';
import { createFakeClient } from './fake-client.js';
import {
  CONFIG,
  connectionId,
  connectionSelection,
  favoritesSelection,
  infoArtifact,
  infoArtifactWithoutRefetch,
  infoPayload,
  infoSelection,
  movesField,
  movesPayload,
  speciesField,
  speciesPayload,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';
import { listRecordId, LIST_IDS_FIELD } from '../../src/cache/list-keys.js';
import { fromSerializedPage, toSerializedPage } from '../../src/cache/page-lite.js';
import {
  cursorHandlers,
  pageRequestVariables,
  rewriteCursorArgs,
  extractPageInfo,
} from '../../src/cache/pages.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

/** One visible field spec, so the tests never restate the four required members. */
function field(type: string, keyRaw: string, extra: Record<string, unknown> = {}) {
  return { type, modifiers: type, keyRaw, visible: true, ...extra };
}

/** A field *and* its response key, for a selection whose keys are not statically known. */
function fields(entries: Record<string, string>): Record<string, ReturnType<typeof field>> {
  return Object.fromEntries(Object.entries(entries).map(([key, type]) => [key, field(type, key)]));
}

/** The `evolution_chain` field spec of the fixture, which is a keyed list. */
function evolutionChainField() {
  const spec = speciesSelection.fields?.['evolution_chain'];
  if (spec === undefined) {
    throw new Error('fixture: speciesSelection has no evolution_chain field');
  }
  return spec;
}

function seeded(): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  return cache;
}

describe('read edges (§6.4)', () => {
  it('a record with nothing selected and no spread reads as no data', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: { fields: { count: field('Int', 'count') } },
      data: { count: 1 },
      parent: SPECIES,
      variables: {},
    });
    const { data, partial } = cache.read<Record<string, unknown>>({
      selection: {
        fields: { other: { type: 'String', modifiers: 'String', keyRaw: 'other', visible: true } },
      },
      parent: SPECIES,
      variables: {},
    });
    expect(data).toBeNull();
    expect(partial).toBe(true);
  });

  it('a composite stored as an explicit null reads as null, not as partial', () => {
    const cache = new Cache(CONFIG);
    const moves = movesField();
    cache.write({
      selection: { fields: { moves } },
      data: { moves: null },
      parent: SPECIES,
      variables: {},
    });
    const { data, partial } = cache.read<Record<string, unknown>>({
      selection: { fields: { moves } },
      parent: SPECIES,
      variables: {},
      mask: false,
    });
    expect(partial).toBe(false);
    expect(data?.['moves']).toBeNull();
  });

  it('a composite spec with no sub-selection is treated as a leaf on both sides', () => {
    const cache = new Cache(CONFIG);
    const bare = {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id, delay: 500)',
      visible: true,
    };
    cache.write({
      selection: { fields: { species: bare } },
      data: { species: speciesPayload() },
      variables: VARIABLES,
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection: { fields: { species: bare } },
      parent: '_ROOT_',
      variables: VARIABLES,
      mask: false,
    });
    expect(asRecord(data?.['species'])['name']).toBe('Bulbasaur');
    expect(cache.storage.get('_ROOT_', 'species(id: 1, delay: 500)')).toEqual(data?.['species']);
  });

  it('an inline array of primitives reads back verbatim', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        tags: {
          type: 'String',
          modifiers: '[String!]!',
          keyRaw: 'tags',
          visible: true,
          selection: {
            fields: { length: { type: 'Int', modifiers: 'Int', keyRaw: 'length', visible: true } },
          },
        },
      },
    };
    cache.write({ selection, data: { tags: ['a', 2, true] }, parent: SPECIES, variables: {} });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(data?.['tags']).toEqual(['a', 2, true]);
  });

  it('an inline object reports its missing fields and emits null when unmasked', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        sprites: {
          type: 'SpeciesSprites',
          modifiers: 'SpeciesSprites',
          keyRaw: 'sprites',
          visible: true,
          selection: {
            fields: fields({ front: 'String', back: 'String' }),
          },
        },
      },
    };
    cache.write({
      selection,
      data: { sprites: { __typename: 'SpeciesSprites', front: 'front-1.png' } },
      parent: SPECIES,
      variables: {},
    });

    const masked = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(masked.partial).toBe(true);
    expect(asRecord(masked.data?.['sprites'])['back']).toBeUndefined();

    const unmasked = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
      mask: false,
    });
    expect(asRecord(unmasked.data?.['sprites'])['back']).toBeNull();
  });

  it('an inline selection that matches nothing reads as an empty object', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        meta: {
          type: 'Meta',
          modifiers: 'Meta',
          keyRaw: 'meta',
          visible: true,
          selection: { fields: fields({ missing: 'String' }) },
        },
      },
    };
    cache.write({
      selection,
      data: { meta: { __typename: 'Meta', other: 1 } },
      parent: SPECIES,
      variables: {},
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
      mask: false,
    });
    expect(data?.['meta']).toEqual({});
  });

  it('reuses only when the previous snapshot has the same shape', () => {
    const cache = seeded();
    const first = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    const shorter = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
      previous: { id: 1 },
    });
    expect(shorter.data).not.toBe(first.data);
    const scalarPrevious = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
      previous: 'not-a-snapshot',
    });
    expect(scalarPrevious.data).not.toBeNull();
  });

  it('evaluates every GraphQL literal kind in a fragment argument map', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        species: {
          ...speciesField(),
          selection: {
            fields: fields({ id: 'ID' }),
            fragments: {
              SpriteInfo: {
                arguments: {
                  i: { kind: 'IntValue' as const, value: '1' },
                  f: { kind: 'FloatValue' as const, value: '1.5' },
                  s: { kind: 'StringValue' as const, value: 'x' },
                  e: { kind: 'EnumValue' as const, value: 'SinglePage' },
                  b: { kind: 'BooleanValue' as const, value: true },
                  n: { kind: 'NullValue' as const },
                  l: {
                    kind: 'ListValue' as const,
                    values: [{ kind: 'IntValue' as const, value: '2' }],
                  },
                  o: {
                    kind: 'ObjectValue' as const,
                    fields: { inner: { kind: 'Variable' as const, name: 'id' } },
                  },
                },
              },
            },
          },
        },
      },
    };
    cache.write({
      selection,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: VARIABLES,
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: VARIABLES,
    });
    const marker = asRecord(asRecord(data?.['species'])[' $fragments']);
    expect(asRecord(marker['SpriteInfo'])['variables']).toEqual({
      i: 1,
      f: 1.5,
      s: 'x',
      e: 'SinglePage',
      b: true,
      n: null,
      l: [2],
      o: { inner: 1 },
    });
  });

  it('ignores a directive whose `if` is not a boolean and one with no `if` at all', () => {
    const cache = seeded();
    const selection = {
      fields: {
        name: field('String', 'name', {
          directives: [
            { name: 'include', arguments: { if: { kind: 'StringValue' as const, value: 'yes' } } },
            { name: 'skip', arguments: {} },
          ],
        }),
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(data?.['name']).toBe('Bulbasaur');
  });

  it('merges an abstract branch into the base selection for the payload’s type', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: {
        node: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'node',
          visible: true,
          abstract: true,
          selection: { fields: fields({ __typename: 'String', id: 'ID' }) },
          abstractFields: {
            Species: { fields: fields({ name: 'String' }) },
            Move: { fields: fields({ power: 'Int' }) },
          },
        },
      },
    };
    cache.write({
      selection,
      data: { node: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      parent: SPECIES,
      variables: {},
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(data?.['node']).toEqual({ __typename: 'Species', id: 1, name: 'Bulbasaur' });
  });

  it('reads the base selection when no abstract branch matches the type', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: {
        node: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'node',
          visible: true,
          abstract: true,
          selection: { fields: fields({ __typename: 'String', id: 'ID' }) },
          abstractFields: { Move: { fields: fields({ power: 'Int' }) } },
        },
      },
    };
    cache.write({
      selection,
      data: { node: { __typename: 'Species', id: 1 } },
      parent: SPECIES,
      variables: {},
    });
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(data?.['node']).toEqual({ __typename: 'Species', id: 1 });
  });

  it('a fragment argument that changes rebuilds the marker instead of reusing it', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        species: {
          ...speciesField(),
          selection: {
            fields: fields({ id: 'ID' }),
            fragments: {
              SpriteInfo: { arguments: { page: { kind: 'Variable' as const, name: 'page' } } },
            },
          },
        },
      },
    };
    cache.write({
      selection,
      data: { species: { __typename: 'Species', id: 1 } },
      variables: VARIABLES,
    });
    const first = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: { id: 1, page: 1 },
    });
    const second = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: { id: 1, page: 2 },
      previous: first.data,
    });
    const marker = asRecord(asRecord(second.data?.['species'])[' $fragments']);
    expect(asRecord(marker['SpriteInfo'])['variables']).toEqual({ page: 2 });
  });
});

describe('loading frames (§7.2)', () => {
  it('a placeholder list is `depth` nested arrays of `count` sentinels', () => {
    const cache = seeded();
    const selection = {
      fields: {
        species: {
          ...speciesField(),
          loading: { kind: 'continue' as const },
          selection: {
            fields: {
              edges: {
                type: 'SpeciesMoveEdge',
                modifiers: '[SpeciesMoveEdge!]!',
                keyRaw: 'edges',
                visible: true,
                loading: { kind: 'value' as const, list: { depth: 2, count: 2 } },
              },
            },
          },
        },
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: VARIABLES,
      loading: true,
    });
    const edges = asArray(asRecord(data?.['species'])['edges']);
    expect(edges).toHaveLength(2);
    const inner = asArray(edges[0]);
    expect(inner).toEqual([PendingValue, PendingValue]);
    expect(isPending(edges)).toBe(true);
  });

  it('a `continue` placeholder list holds one frame per count', () => {
    const cache = seeded();
    const selection = {
      fields: {
        species: {
          ...speciesField(),
          loading: { kind: 'continue' as const },
          selection: {
            fields: {
              edges: {
                type: 'SpeciesMoveEdge',
                modifiers: '[SpeciesMoveEdge!]!',
                keyRaw: 'edges',
                visible: true,
                loading: { kind: 'continue' as const, list: { depth: 1, count: 2 } },
                selection: {
                  fields: {
                    cursor: {
                      type: 'String',
                      modifiers: 'String',
                      keyRaw: 'cursor',
                      visible: true,
                      loading: { kind: 'value' as const },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: VARIABLES,
      loading: true,
    });
    const edges = asArray(asRecord(data?.['species'])['edges']);
    expect(edges).toHaveLength(2);
    expect(asRecord(edges[0])['cursor']).toBe(PendingValue);
    expect(edges[1]).not.toBe(edges[0]);
  });

  it('a field outside the loading subtree keeps its stored value in the frame', () => {
    const cache = seeded();
    const selection = {
      fields: {
        species: {
          ...speciesField(),
          loading: { kind: 'continue' as const },
          selection: {
            fields: {
              name: field('String', 'name'),
              favorite: {
                type: 'Boolean',
                modifiers: 'Boolean!',
                keyRaw: 'favorite',
                visible: true,
                loading: { kind: 'value' as const },
              },
            },
          },
        },
      },
    };
    const { data, partial } = cache.read<Record<string, unknown>>({
      selection,
      parent: '_ROOT_',
      variables: VARIABLES,
      loading: true,
    });
    const species = asRecord(data?.['species']);
    expect(species['name']).toBe('Bulbasaur');
    expect(species['favorite']).toBe(PendingValue);
    expect(partial).toBe(false);
  });

  it('a frame with no fields and no spread is null', () => {
    const cache = seeded();
    const { data } = cache.read<Record<string, unknown>>({
      selection: { fields: {} },
      parent: SPECIES,
      variables: {},
      loading: true,
    });
    expect(data).toBeNull();
  });
});

describe('write edges (§6.4, §6.8)', () => {
  it('skips a spread whose fragment was never registered', () => {
    const cache = new Cache(CONFIG);
    const { records } = cache.write({
      selection: speciesSelection,
      data: { ...speciesPayload(), sprites: { __typename: 'SpeciesSprites', front: 'x' } },
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(cache.storage.has(SPECIES, 'sprites')).toBe(false);
    expect(records).toContain(SPECIES);
  });

  it('stores a composite payload that is not an object as a raw value', () => {
    const cache = new Cache(CONFIG);
    const bare = {
      type: movesField().type,
      modifiers: movesField().modifiers,
      keyRaw: 'moves',
      visible: true,
    };
    cache.write({
      selection: { fields: { moves: bare } },
      data: { moves: 'not-a-connection' },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.get(SPECIES, 'moves')).toBe('not-a-connection');
  });

  it('an empty array still resolves its element type to decide inline vs link', () => {
    const keyed = new Cache(CONFIG);
    keyed.write({
      selection: { fields: { evolution_chain: evolutionChainField() } },
      data: { evolution_chain: [] },
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(keyed.storage.getLink(SPECIES, 'evolution_chain')).toEqual([]);

    const embedded = new Cache(CONFIG);
    embedded.write({
      selection: {
        fields: {
          sprites: {
            type: 'SpeciesSprites',
            modifiers: '[SpeciesSprites!]!',
            keyRaw: 'sprites',
            visible: true,
            selection: { fields: fields({ front: 'String' }) },
          },
        },
      },
      data: { sprites: [] },
      parent: SPECIES,
      variables: {},
    });
    expect(embedded.storage.get(SPECIES, 'sprites')).toEqual([]);
  });

  it('an embedded array under @list is inlined and its membership is empty', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: {
        fields: {
          sprites: {
            type: 'SpeciesSprites',
            modifiers: '[SpeciesSprites!]!',
            keyRaw: 'sprites',
            visible: true,
            list: { name: 'AllSprites', connection: false, type: 'SpeciesSprites' },
            selection: { fields: fields({ front: 'String' }) },
          },
        },
      },
      data: { sprites: [{ __typename: 'SpeciesSprites', front: 'a' }] },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.list('AllSprites').ids()).toEqual([]);
    expect(cache.lists.snapshot('AllSprites')?.connection).toBe(false);
  });

  it('a connection list records one membership id per edge node', () => {
    const cache = new Cache(CONFIG);
    const list = { name: 'MoveList', connection: true, type: 'SpeciesMove' };
    cache.write({
      selection: {
        fields: {
          moves: { ...movesField(), list, selection: connectionSelection },
        },
      },
      data: { moves: movesPayload('0', { hasNextPage: false, hasPreviousPage: false }) },
      parent: SPECIES,
      variables: {},
    });
    const keyRaw = movesField().keyRaw;
    expect(cache.list('MoveList').ids()).toEqual([connectionId(SPECIES, keyRaw)]);
  });

  it('a connection list whose payload has no edges has no membership', () => {
    const cache = new Cache(CONFIG);
    const list = { name: 'MoveList', connection: true, type: 'SpeciesMove' };
    cache.write({
      selection: { fields: { moves: { ...movesField(), list, selection: connectionSelection } } },
      data: { moves: { __typename: 'SpeciesMoveConnection', edges: [], pageInfo: {} } },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.list('MoveList').ids()).toEqual([]);
  });

  it('a scalar unmarshal runs on read while storage keeps the JSON-safe wire value', () => {
    const cache = new Cache({
      ...CONFIG,
      scalars: { Int: { unmarshal: (value) => Number(value) * 2 } },
    });
    const selection = { fields: { pokedexNumber: field('Int', 'pokedexNumber') } };
    cache.write({
      selection,
      data: { pokedexNumber: 21 },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.get(SPECIES, 'pokedexNumber')).toBe(21);
    expect(
      cache.read<{ readonly pokedexNumber: number }>({ selection, parent: SPECIES }).data,
    ).toEqual({
      pokedexNumber: 42,
    });
  });

  it('applies a prepend merge to an array and keeps the older value for a prepended scalar', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        evolution_chain: { ...evolutionChainField(), updates: ['prepend'] as const },
        name: { ...field('String', 'name'), updates: ['prepend'] as const },
      },
    };
    cache.write({
      selection,
      data: {
        evolution_chain: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }],
        name: 'first',
      },
      parent: SPECIES,
      variables: VARIABLES,
    });
    cache.write({
      selection,
      data: {
        evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }],
        name: 'second',
      },
      parent: SPECIES,
      variables: VARIABLES,
      applyUpdates: ['prepend'],
    });
    expect(cache.storage.getLink(SPECIES, 'evolution_chain')).toEqual(['Species:2', 'Species:1']);
    expect(cache.storage.get(SPECIES, 'name')).toBe('first');
  });

  it('an append merge on a scalar takes the incoming value', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: { name: { ...field('String', 'name'), updates: ['append'] as const } },
    };
    cache.write({ selection, data: { name: 'first' }, parent: SPECIES, variables: {} });
    cache.write({
      selection,
      data: { name: 'second' },
      parent: SPECIES,
      variables: {},
      applyUpdates: ['append'],
    });
    expect(cache.storage.get(SPECIES, 'name')).toBe('second');
  });

  it('a merge with no previous value stores the incoming payload', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: { name: { ...field('String', 'name'), updates: ['append'] as const } },
    };
    cache.write({
      selection,
      data: { name: 'first' },
      parent: SPECIES,
      variables: {},
      applyUpdates: ['append'],
    });
    expect(cache.storage.get(SPECIES, 'name')).toBe('first');
  });

  it('writes an abstract payload under its concrete `__typename`', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: {
        fields: {
          node: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'node',
            visible: true,
            abstract: true,
            selection: { fields: fields({ id: 'ID' }) },
          },
        },
      },
      data: { node: { __typename: 'Species', id: 7, name: 'Bulbasaur' } },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.getLink(SPECIES, 'node')).toBe('Species:7');
  });

  it('a list field holding one connection object still gets a record', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: {
        fields: {
          moves: {
            ...movesField(),
            list: { name: 'MoveList', connection: false, type: 'SpeciesMove' },
          },
        },
      },
      data: { moves: movesPayload('0', { hasNextPage: false, hasPreviousPage: false }) },
      parent: SPECIES,
      variables: {},
    });
    const id = connectionId(SPECIES, movesField().keyRaw);
    expect(cache.storage.getLink(SPECIES, movesField().keyRaw)).toBe(id);
    expect(cache.storage.hasRecord(id)).toBe(true);
  });
});

describe('a keyed composite under an embedded ancestor (§4.5.1, §6.4)', () => {
  /** `fragment MoveInfo on Move { name power }`, spread on a keyed `move` of an embedded object. */
  const moveInfoSelection: SubscriptionSelection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      name: field('String', 'name'),
      power: field('Int', 'power'),
    },
  };

  /** `node { learned_at move { ...MoveInfo } }`, with `node` an embedded type and `move` keyed. */
  const nodeSelection: SubscriptionSelection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      node: field('SpeciesMove', 'node', {
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            learned_at: field('Int', 'learned_at'),
            move: field('Move', 'move', {
              selection: {
                fields: {
                  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                },
                fragments: { MoveInfo: { arguments: {} } },
              },
            }),
          },
        },
      }),
    },
  };

  function seededNode() {
    const cache = new Cache(CONFIG);
    cache.registerFragment('MoveInfo', moveInfoSelection);
    cache.write({
      selection: nodeSelection,
      data: {
        node: {
          __typename: 'SpeciesMove',
          learned_at: 1,
          move: { __typename: 'Move', name: 'tackle', power: 40 },
        },
      },
      parent: SPECIES,
      variables: {},
    });
    return cache;
  }

  it('writes the keyed composite as a record and links it from the inlined object', () => {
    const cache = seededNode();
    expect(cache.storage.records().has('Move:tackle')).toBe(true);
    expect(cache.storage.get('Move:tackle', 'power')).toBe(40);
    expect(cache.storage.get(SPECIES, 'node')).toEqual({
      __typename: 'SpeciesMove',
      learned_at: 1,
      move: 'Move:tackle',
    });
  });

  it('hands the spread a reference to that record, so the child reads its own fields', () => {
    const cache = seededNode();
    const read = cache.read<Record<string, unknown>>({
      selection: nodeSelection,
      parent: SPECIES,
      variables: {},
    });
    const node = asRecord(read.data?.['node']);
    expect(Object.hasOwn(node, ' $fragments')).toBe(false);
    const move = asRecord(node['move']);
    const marker = asRecord(move[' $fragments']);
    expect(asRecord(marker['MoveInfo'])['parent']).toBe('Move:tackle');
    expect(
      cache.read({ selection: moveInfoSelection, parent: 'Move:tackle', variables: {} }).data,
    ).toEqual({ name: 'tackle', power: 40 });
  });

  it('an inlined array of keyed elements holds links and reads back hydrated', () => {
    const cache = new Cache(CONFIG);
    const selection: SubscriptionSelection = {
      fields: {
        node: field('SpeciesMove', 'node', {
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              forms: field('Move', 'forms', {
                modifiers: '[Move!]!',
                selection: {
                  fields: {
                    __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                    name: field('String', 'name'),
                  },
                },
              }),
            },
          },
        }),
      },
    };
    cache.write({
      selection,
      data: {
        node: {
          __typename: 'SpeciesMove',
          forms: [
            { __typename: 'Move', name: 'tackle', power: 40 },
            { __typename: 'Move', name: 'growl', power: 0 },
          ],
        },
      },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.get(SPECIES, 'node')).toEqual({
      __typename: 'SpeciesMove',
      forms: ['Move:tackle', 'Move:growl'],
    });
    const read = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    const node = asRecord(read.data?.['node']);
    expect(asArray(node['forms'])).toEqual([{ name: 'tackle' }, { name: 'growl' }]);
  });
});

describe('list manager edges (§6.7)', () => {
  it('exposes registrations, snapshots and clearing', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    expect(cache.lists.has('FavoriteSpecies')).toBe(true);
    expect(cache.lists.spec('FavoriteSpecies')).toEqual({
      name: 'FavoriteSpecies',
      connection: false,
      type: 'Species',
    });
    expect(cache.lists.snapshot('Missing')).toBeNull();
    cache.lists.clear();
    expect(cache.lists.names).toEqual([]);
    expect(cache.lists.ids('FavoriteSpecies')).toEqual(['Species:1']);
  });

  it('applying an unknown operation is a no-op and a known one is logged on the layer', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    const layer = cache.createLayer(true);
    const modify: ListOperation = { action: 'modify', list: 'FavoriteSpecies' };
    cache.lists.apply(modify, 'Species:1', layer);
    const remove: ListOperation = { action: 'remove', list: 'FavoriteSpecies' };
    cache.lists.apply(remove, 'Species:1', layer);
    expect(cache.list('FavoriteSpecies').ids()).toEqual([]);
    expect(layer.operations).toEqual([modify, remove]);
  });

  it('remove() only touches lists that hold the record', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    cache.lists.remove('Species:9', cache.storage.topLayer());
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1']);
  });

  it('modify writes fields into the layer and reports them', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    const layer = cache.createLayer(true);
    cache.list('FavoriteSpecies').modify('Species:1', { name: 'Edited' }, { layer });
    expect(cache.storage.get('Species:1', 'name')).toBe('Edited');
    cache.clearLayer(layer, { resolve: false });
    expect(cache.storage.get('Species:1', 'name')).toBe('Bulbasaur');
  });
});

describe('pagination helpers (§6.8, §6.10)', () => {
  it('extractPageInfo walks through a non-object path step and a non-object pageInfo', () => {
    expect(extractPageInfo({ species: 1 }, ['species', 'moves'])).toEqual({
      startCursor: null,
      endCursor: null,
      hasNextPage: false,
      hasPreviousPage: false,
    });
    expect(extractPageInfo({ moves: { pageInfo: 'nope' } }, ['moves'])).toEqual({
      startCursor: null,
      endCursor: null,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });

  it('rewrites cursor arguments, appending the ones the key does not carry', () => {
    expect(
      rewriteCursorArgs('moves(first: 1)', { first: 1, after: '0', last: null, before: null }),
    ).toBe('moves(first: 1, after: "0", last: null, before: null)');
    expect(rewriteCursorArgs('moves', { first: 2, after: null, last: null, before: null })).toBe(
      'moves(first: 2, after: null, last: null, before: null)',
    );
    expect(
      rewriteCursorArgs('moves(filter: {a: 1, b: "x,y"}, first: 1)', {
        first: 3,
        after: null,
        last: null,
        before: null,
      }),
    ).toBe('moves(filter: {a: 1, b: "x,y"}, first: 3, after: null, last: null, before: null)');
    expect(
      rewriteCursorArgs('moves(label: "a \\" b", first: 1)', {
        first: 1,
        after: null,
        last: null,
        before: null,
      }),
    ).toBe('moves(label: "a \\" b", first: 1, after: null, last: null, before: null)');
  });

  it('pageRequestVariables layers the cursor arguments over the document variables', () => {
    expect(
      pageRequestVariables({ id: 1 }, { first: 1, after: '0', last: null, before: null }),
    ).toEqual({
      id: 1,
      first: 1,
      after: '0',
      last: null,
      before: null,
    });
  });

  it('the serialized page is the in-memory snapshot plus its mode, in both directions', () => {
    const page = {
      path: ['species', 'moves'],
      ids: [],
      edges: [{ cursor: '0', id: 'SpeciesMoveConnection:Species:1:moves' }],
      pageInfo: { startCursor: '0', endCursor: '0', hasNextPage: true, hasPreviousPage: false },
      complete: true,
    };
    const wire = toSerializedPage(page, 'Infinite');
    expect(wire.mode).toBe('Infinite');
    expect(fromSerializedPage(wire).ids).toEqual(['SpeciesMoveConnection:Species:1:moves']);
    expect(fromSerializedPage(wire).path).toEqual(['species', 'moves']);
  });

  it('nextCursor and previousCursor are null at the ends of the connection', () => {
    const cache = seeded();
    const client = createFakeClient(cache);
    const handlers = cursorHandlers(infoArtifact(), client);
    expect(handlers.nextCursor(VARIABLES)).toBe('0');
    expect(handlers.previousCursor(VARIABLES)).toBeNull();
  });

  it('a page request with nothing loaded yet does nothing', async () => {
    const cache = new Cache(CONFIG);
    const client = createFakeClient(cache);
    const handlers = cursorHandlers(infoArtifact(), client);
    await handlers.loadNextPage(VARIABLES);
    await handlers.loadPreviousPage(VARIABLES);
    expect(client.fetches).toHaveLength(0);
    expect(handlers.nextCursor(VARIABLES)).toBeNull();
  });

  it('locating a connection needs the refetch path, the field and a parent link', () => {
    const cache = seeded();
    expect(cache.pageKey(infoArtifactWithoutRefetch(), VARIABLES)).toBeNull();
    const artifact = infoArtifact();
    const refetch = artifact.refetch;
    if (refetch === undefined) {
      throw new Error('fixture: the artifact has no refetch spec');
    }
    const bogus = { ...artifact, refetch: { ...refetch, path: ['missing', 'field'] } };
    expect(cache.pageKey(bogus, VARIABLES)).toBeNull();
    expect(cache.connection(bogus, VARIABLES)).toBeNull();
  });

  it('an unwritten document captures no page', () => {
    const cache = new Cache(CONFIG);
    expect(cache.capturePage(infoArtifact(), VARIABLES)).toBeNull();
    expect(cache.connection(infoArtifact(), VARIABLES)).toBeNull();
    expect(cache.page('nothing')).toBeNull();
    expect(cache.pageMode('nothing')).toBeNull();
  });

  it('setPage, knownPages and pageMode record a page set', () => {
    const cache = new Cache(CONFIG);
    const page = {
      path: ['species', 'moves'],
      ids: ['SpeciesMoveConnection:Species:1:moves'],
      edges: [{ cursor: '0', id: 'SpeciesMoveConnection:Species:1:moves' }],
      pageInfo: { startCursor: '0', endCursor: '0', hasNextPage: true, hasPreviousPage: false },
      complete: true,
    };
    cache.setPage('Info.species.moves|root', page, 'SinglePage', { after: '0' });
    expect(cache.page('Info.species.moves|root')).toEqual(page);
    expect(cache.pageMode('Info.species.moves|root')).toBe('SinglePage');
    expect(cache.knownPages('Info.species.moves|root')).toEqual([page]);
  });
});

describe('cache lifecycle and hydration edges (§6.10, §6.11)', () => {
  it('reset and dispose empty every table', () => {
    const cache = seeded();
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    cache.capturePage(infoArtifact(), VARIABLES);
    cache.dispose();
    expect(cache.storage.records().size).toBe(0);
    expect(cache.lists.names).toEqual([]);
    expect(cache.subscriptions.size).toBe(0);
    expect(cache.page('Info.species.moves|species(id: 1, delay: 500)')).toBeNull();
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    expect(
      cache.read<Record<string, unknown>>({
        selection: infoSelection,
        parent: '_ROOT_',
        variables: VARIABLES,
      }).hasData,
    ).toBe(true);
  });

  it('hydrate keeps an Infinite page mode and derives ids from the edges', () => {
    const source = new Cache(CONFIG);
    source.registerFragment('SpriteInfo', spriteInfoSelection);
    source.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    source.capturePage(infoArtifact(), VARIABLES);
    const wire = source.serialize();
    const key = Object.keys(wire.pages)[0] ?? '';
    const page = wire.pages[key];
    if (page === undefined) {
      throw new Error('the seeded snapshot has no page');
    }
    const withoutIds = {
      ...wire,
      pages: { [key]: { ...page, ids: [], mode: 'Infinite' as const } },
    };

    const cache = new Cache(CONFIG);
    cache.hydrate(withoutIds);
    expect(cache.pageMode(key)).toBe('Infinite');
    expect(cache.page(key)?.ids).toEqual(page.edges.map((edge) => edge.id));
  });

  it('refresh accepts a list of records and a delete with a layer is contained', () => {
    const cache = seeded();
    const layer = cache.createLayer(true);
    cache.delete(SPECIES, { layer });
    expect(
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).data,
    ).toBeNull();
    cache.clearLayer(layer, { resolve: false });
    expect(
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).hasData,
    ).toBe(true);
    cache.refresh([SPECIES, 'Species:2']);
    expect(cache.getFieldTime(SPECIES, 'name')).toBeTypeOf('number');
  });

  it('serialize on an untouched cache stamps the clock', () => {
    let now = 5;
    const cache = new Cache(CONFIG, () => now);
    expect(cache.serialize().fetchedAt).toBe(5);
    now = 6;
    expect(cache.serialize().fetchedAt).toBe(6);
  });

  it('gc keeps a record a live subscription reads', () => {
    const cache = new Cache({ ...CONFIG, gc: { maxRecords: 2 } });
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    let calls = 0;
    cache.subscribe({
      key: `${SPECIES}::sprite-hash`,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {
        calls += 1;
      },
    });
    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload({ id: 5 }) },
      variables: VARIABLES,
    });
    cache.gc.collect();
    cache.flush();
    expect(cache.storage.records().has(SPECIES)).toBe(true);
    expect(calls).toBe(1);
  });
});

describe('storage and gc internals (§6.1, §6.11)', () => {
  it('a fresh storage can create and resolve layers', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    const layer = storage.createLayer(true);
    storage.setLink('Species:1', 'evolution_chain', ['Species:1'], layer);
    storage.set('Species:1', '__typename', 'Species', layer);
    expect(storage.hasRecord('Species:1')).toBe(true);
    expect(storage.links().get('Species:1')?.['evolution_chain']).toEqual(['Species:1']);
    expect([...(storage.typeIndex.get('Species') ?? [])]).toEqual(['Species:1']);

    storage.resolveLayer(layer);
    expect(storage.records(base).get('Species:1')).toEqual({ __typename: 'Species' });
    expect(() => storage.removeLayer(base)).toThrow(/LIFO|rollback/);
  });

  it('hasRecord is false for a deleted record and true again after a same-layer write', () => {
    const storage = new InMemoryStorage();
    const layer = storage.createLayer(true);
    storage.set('Species:1', 'name', 'x', storage.topLayer());
    storage.deleteRecord('Species:1', layer);
    expect(storage.hasRecord('Species:1')).toBe(false);
    storage.set('Species:1', 'name', 'y', layer);
    expect(storage.hasRecord('Species:1')).toBe(true);
  });

  it('operation logs are per layer and merge downward', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    const layer = storage.createLayer(true);
    const operation: ListOperation = { action: 'toggle', list: 'Favorites' };
    storage.recordOperation(layer, operation);
    expect(layer.operations).toEqual([operation]);
    storage.resolveLayer(layer);
    expect(base.operations).toEqual([operation]);
  });

  it('keeps a detached layer out of a new operation log after reset', () => {
    const storage = new InMemoryStorage();
    const detached = storage.createLayer(true);
    storage.reset();
    const current = storage.createLayer(true);
    const operation: ListOperation = { action: 'toggle', list: 'Favorites' };
    storage.recordOperation(detached, operation);
    expect(current.operations).toEqual([]);
    storage.recordOperation(current, operation);
    storage.resolveLayer(current);
    expect(storage.baseLayer().operations).toEqual([operation]);
  });

  it('knownRecords shrinks when a record is forgotten', () => {
    const storage = new InMemoryStorage();
    storage.set('Species:1', 'name', 'x', storage.topLayer());
    expect(storage.knownRecords().has('Species:1')).toBe(true);
    storage.forget('Species:1');
    expect(storage.knownRecords().has('Species:1')).toBe(false);
  });

  it('the GC exposes its budget and clears its bookkeeping', () => {
    const evicted: RecordId[][] = [];
    const collector = new GarbageCollector({
      maxRecords: 4,
      onEvict: (ids) => evicted.push([...ids]),
    });
    expect(collector.maxRecords).toBe(4);
    collector.touch('a');
    collector.forget('a');
    collector.collect();
    expect(collector.recordCount).toBe(0);
    collector.pin('b');
    collector.clear();
    expect(collector.recordCount).toBe(0);
    expect(evicted).toEqual([]);
  });
});

describe('stale manager internals (§6.9)', () => {
  it('honours an explicit field time and a numeric staleTime', () => {
    let now = 1_000;
    const stale = new StaleManager({ clock: () => now });
    stale.setFieldTime(SPECIES, 'name', 1_000);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(1_000);
    expect(stale.isStale(SPECIES, 'name', 500)).toBe(false);
    now = 1_600;
    expect(stale.isStale(SPECIES, 'name', 500)).toBe(true);
    expect(stale.getFieldTime('Species:9', 'name')).toBeNull();
    expect(stale.fetchedAt()).toBe(1_000);
  });

  it('keeps the last field time and the highest snapshot time across repeated writes and rollback', () => {
    const stale = new StaleManager({ clock: () => 30 });
    stale.setFieldTime(SPECIES, 'name', 20);
    stale.setFieldTime(SPECIES, 'name', 10);
    stale.markFresh(SPECIES, 'name', 1);
    expect(stale.fetchedAt()).toBe(30);
    stale.dropLayer(1);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(10);
    expect(stale.fetchedAt()).toBe(20);
  });

  it('drops interleaved writes without losing earlier or later timestamps', () => {
    let now = 0;
    const stale = new StaleManager({ clock: () => ++now });
    for (const layer of [0, 1, 2, 1, 3]) {
      stale.markFresh(SPECIES, 'name', layer);
    }
    stale.dropLayer(1);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(5);
    stale.dropLayer(3);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(3);
    stale.dropLayer(2);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(1);
    expect(stale.fetchedAt()).toBe(1);
  });

  it('dropLayer restores the lower layer’s time and forget removes every trace', () => {
    const stale = new StaleManager({ clock: () => 10 });
    stale.setFieldTime(SPECIES, 'name', 10);
    stale.markFresh(SPECIES, 'name', 1);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(10);
    stale.dropLayer(1);
    expect(stale.getFieldTime(SPECIES, 'name')).toBe(10);
    stale.markFieldStale(SPECIES, 'name');
    expect(stale.isStale(SPECIES, 'name', 'infinite')).toBe(true);
    stale.forget(SPECIES);
    expect(stale.isStale(SPECIES, 'name', 'infinite')).toBe(false);
  });

  it('markTypeStale ignores a type with no records', () => {
    const cache = seeded();
    cache.markTypeStale('NotAType');
    expect(
      cache.read<Record<string, unknown>>({
        selection: speciesSelection,
        parent: SPECIES,
        variables: VARIABLES,
      }).stale,
    ).toBe(false);
  });

  it('a stale manager with no type index is a no-op', () => {
    const stale = new StaleManager();
    stale.markTypeStale('Species');
    expect(stale.isStale(SPECIES, 'name', 'infinite')).toBe(false);
  });
});

describe('key maker edges (§6.3)', () => {
  it('a degraded payload id is stable and content-addressed', () => {
    const first = computeID(CONFIG, 'SpeciesSprites', { front: 'a' });
    const second = computeID(CONFIG, 'SpeciesSprites', { front: 'a' });
    expect(first).toBe(second);
    expect(fnv1a32('same input')).toBe(fnv1a32('same input'));
    expect(canonicalJSON({ b: 2, a: [1, 2] })).toBe('{"a":[1,2],"b":2}');
    expect(canonicalJSON(undefined)).toBe('null');
    expect(canonicalJSON('x')).toBe('"x"');
  });

  it('evaluateKey leaves a key with no variables untouched and substitutes a trailing variable', () => {
    expect(evaluateKey('name', {})).toBe('name');
    expect(evaluateKey('field(a: $a)', { a: 'x' })).toBe('field(a: "x")');
    expect(evaluateKey('field(a: $a)', { a: { nested: true } })).toBe('field(a: {"nested":true})');
  });

  it('the list synthetic record id and field are stable', () => {
    expect(listRecordId('Favorites')).toBe('List:Favorites');
    expect(LIST_IDS_FIELD).toBe('ids');
  });
});

describe('read options (§6.4)', () => {
  it('ReadOptions.layer scopes the resolution stack', () => {
    const cache = seeded();
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Layered' },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    const base: CacheLayer | undefined = cache.storage.layers[0];
    const scoped = cache.read<Record<string, unknown>>({
      selection: { fields: fields({ name: 'String' }) },
      parent: SPECIES,
      variables: VARIABLES,
      ...(base === undefined ? {} : { layer: base }),
    });
    expect(scoped.data?.['name']).toBe('Bulbasaur');
  });

  it('a read of an unknown record is partial with no data', () => {
    const cache = seeded();
    const result = cache.read<Record<string, unknown>>({
      selection: { fields: fields({ name: 'String' }) },
      parent: 'Species:404',
      variables: {},
    });
    expect(result.data).toBeNull();
    expect(result.partial).toBe(true);
    expect(result.hasData).toBe(false);
  });
});

describe('branch edges: writer, lists, pages, reader', () => {
  it('writes a composite field whose payload is a scalar as a raw value', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: { fields: { moves: movesField() } },
      data: { moves: 42 },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.get(SPECIES, movesField().keyRaw)).toBe(42);
  });

  it('a payload that is not a record writes nothing', () => {
    const cache = new Cache(CONFIG);
    const result = cache.write({
      selection: { fields: { moves: movesField() } },
      data: null,
      parent: SPECIES,
      variables: {},
    });
    expect(result.records).toEqual([]);
    expect(cache.storage.hasRecord(SPECIES)).toBe(false);
  });

  it('a list of embedded payload objects skips the non-object elements', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: {
        fields: {
          evolution_chain: {
            ...evolutionChainField(),
          },
        },
      },
      data: {
        evolution_chain: ['not-an-object', { __typename: 'Species', id: 3, name: 'Venusaur' }],
      },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.storage.getLink(SPECIES, 'evolution_chain')).toEqual(['Species:3']);
  });

  it('re-registering a list with a different element type keeps the first registration', () => {
    const cache = new Cache(CONFIG);
    cache.lists.register('Mixed', { name: 'Mixed', connection: false, type: 'Species' });
    cache.lists.register('Mixed', { name: 'Mixed', connection: true, type: 'Move' });
    expect(cache.lists.spec('Mixed')?.type).toBe('Species');
    expect(cache.lists.spec('Mixed')?.connection).toBe(false);
  });

  it('applies insert, upsert, toggle and delete operations from a payload', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: favoritesSelection,
      data: { favorites: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      variables: {},
    });
    const layer = cache.createLayer(true);
    const list = cache.list('FavoriteSpecies');
    cache.lists.apply(
      { action: 'insert', list: 'FavoriteSpecies', position: 'first' },
      'Species:2',
      layer,
    );
    expect(list.ids()).toEqual(['Species:2', 'Species:1']);
    cache.lists.apply({ action: 'upsert', list: 'FavoriteSpecies' }, 'Species:2', layer);
    expect(list.ids()).toEqual(['Species:2', 'Species:1']);
    cache.lists.apply({ action: 'toggle', list: 'FavoriteSpecies' }, 'Species:2', layer);
    expect(list.ids()).toEqual(['Species:1']);
    cache.lists.apply({ action: 'delete', list: 'FavoriteSpecies' }, 'Species:1', layer);
    expect(list.ids()).toEqual([]);
    expect(cache.storage.hasRecord('Species:1')).toBe(false);
  });

  it('a page key needs a non-empty refetch path', () => {
    const cache = new Cache(CONFIG);
    const artifact = infoArtifact();
    const refetch = artifact.refetch;
    if (refetch === undefined) {
      throw new Error('fixture: the artifact has no refetch spec');
    }
    expect(cache.pageKey({ ...artifact, refetch: { ...refetch, path: [] } }, VARIABLES)).toBeNull();
    expect(
      cache.connection({ ...artifact, refetch: { ...refetch, path: [] } }, VARIABLES),
    ).toBeNull();
  });

  it('locating a connection needs every path step to be selectable and linked', () => {
    const cache = seeded();
    const artifact = infoArtifact();
    const refetch = artifact.refetch;
    if (refetch === undefined) {
      throw new Error('fixture: the artifact has no refetch spec');
    }
    expect(
      cache.connection(
        { ...artifact, refetch: { ...refetch, path: ['species', 'missing'] } },
        VARIABLES,
      ),
    ).toBeNull();
    expect(
      cache.connection(
        {
          ...artifact,
          selection: {
            fields: {
              species: {
                ...speciesField(),
                selection: {
                  ...speciesSelection,
                  fields: { ...speciesSelection.fields, nope: field('Species', 'nope') },
                },
              },
            },
          },
          refetch: { ...refetch, path: ['species', 'nope'] },
        },
        VARIABLES,
      ),
    ).toBeNull();
  });

  it('a connection with no edges array or an edge without a node still snapshots', () => {
    const cache = seeded();
    cache.write({
      selection: { fields: { moves: movesField() } },
      data: { moves: { __typename: 'SpeciesMoveConnection', edges: null, pageInfo: {} } },
      parent: SPECIES,
      variables: {},
    });
    expect(cache.capturePage(infoArtifact(), VARIABLES)?.edges).toEqual([]);

    cache.write({
      selection: { fields: { moves: movesField() } },
      data: {
        moves: { __typename: 'SpeciesMoveConnection', edges: [null, { cursor: 7 }], pageInfo: {} },
      },
      parent: SPECIES,
      variables: {},
    });
    const second = cache.capturePage(infoArtifact(), VARIABLES);
    if (second === null) {
      throw new Error('the connection should have been captured');
    }
    expect(second.edges).toEqual([{ cursor: null, id: second.ids[0] ?? '' }]);
    expect(second.pageInfo.hasNextPage).toBe(false);
  });

  it('a literal page argument that is an object or an array is JSON-encoded', () => {
    expect(
      rewriteCursorArgs('moves', {
        first: { limit: 2 },
        after: null,
        last: null,
        before: [1, 2],
      }),
    ).toBe('moves(first: {"limit":2}, after: null, last: null, before: [1,2])');
  });

  it('an inlined object carries no marker: it is not addressable as a record (K1)', () => {
    const cache = seeded();
    const selection = {
      fields: {
        sprites: {
          type: 'SpeciesSprites',
          modifiers: 'SpeciesSprites',
          keyRaw: 'sprites',
          visible: true,
          selection: {
            fields: fields({ front: 'String' }),
            fragments: { SpriteInfo: { arguments: {} } },
          },
        },
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: {},
    });
    expect(Object.hasOwn(asRecord(data?.['sprites']), ' $fragments')).toBe(false);
  });

  it('a frame read does not require the record to exist: the values are placeholders anyway', () => {
    const cache = seeded();
    const result = cache.read<Record<string, unknown>>({
      selection: {
        fields: {
          species: {
            ...speciesField(),
            loading: { kind: 'value' as const },
          },
        },
      },
      parent: '_ROOT_',
      variables: VARIABLES,
      loading: true,
    });
    expect(result.partial).toBe(false);
    expect(isPending(result.data)).toBe(true);
  });

  it('a keyed list field with a null link reads as partial', () => {
    const cache = new Cache(CONFIG);
    const listField = {
      ...evolutionChainField(),
      list: { name: 'Chain', connection: false, type: 'Species' },
    };
    cache.write({
      selection: { fields: { evolution_chain: listField } },
      data: { evolution_chain: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }] },
      parent: SPECIES,
      variables: {},
    });
    const read = cache.read<Record<string, unknown>>({
      selection: { fields: { evolution_chain: listField } },
      parent: SPECIES,
      variables: {},
    });
    expect(asArray(read.data?.['evolution_chain'])).toHaveLength(1);
    cache.storage.deleteRecord('Species:1', cache.storage.baseLayer());
    const partial = cache.read<Record<string, unknown>>({
      selection: { fields: { evolution_chain: listField } },
      parent: SPECIES,
      variables: {},
    });
    expect(partial.partial).toBe(true);
  });
});

it('matches generic scalar traversal for masked, missing and updated fields', () => {
  const generic = {
    fields: {
      id: field('ID', 'id', { visible: false }),
      tags: field('String', 'tags'),
      name: field('String', 'name'),
    },
  };
  const compiled = { ...generic, scalarKeys: Object.keys(generic.fields) };
  const reference = new Cache(CONFIG);
  const actual = new Cache(CONFIG);
  for (const data of [{ id: '1', tags: ['a'] }, { name: null }, { name: 'new' }]) {
    expect(actual.write({ selection: compiled, data })).toEqual(
      reference.write({ selection: generic, data }),
    );
    for (const mask of [true, false]) {
      const result = actual.read({ selection: compiled, mask });
      expect(result).toEqual(reference.read({ selection: generic, mask }));
      expect(actual.read({ selection: compiled, mask, previous: result.data }).data).toBe(
        result.data,
      );
    }
  }
});

describe('SSR snapshot transport', () => {
  it('restores the same base snapshot as plain JSON across row layouts and scalar values', () => {
    const values = [null, true, false, -3, 1.25, '', 'é\n</script>', '🧊'];
    for (let width = 1; width <= values.length; width++) {
      for (let height = 0; height <= values.length; height++) {
        const source = new Cache({}, () => 1234);
        const base = source.storage.baseLayer();
        const ids = Array.from({ length: height }, (_, i) => 'Item:' + i);
        for (const [index, id] of ids.entries()) {
          for (let j = 0; j < width; j++) {
            const col = index % 2 ? width - 1 - j : j;
            source.storage.set(id, 'field' + col, values[(col + index) % values.length], base);
          }
        }
        source.storage.setLink('_ROOT_', 'items', ids, base);
        source.storage.set('Item:0', 'field0', 'pending', source.createLayer(true));
        const restored = new Cache({}, () => 9999);
        const packed = source.serializeJSON();
        expect(Array.isArray(JSON.parse(packed))).toBe(height >= 2);
        restored.hydrateJSON(packed);
        expect(restored.serialize()).toEqual(source.serialize());
        source.storage.set('Item:0', 'extra', { nested: true }, base);
        expect(source.serializeJSON()).toBe(JSON.stringify(source.serialize()));
        restored.hydrateJSON(source.serializeJSON(), { merge: 'replace' });
        expect(restored.serialize()).toEqual(source.serialize());
      }
    }
  });

  it('rejects inconsistent tables and foreign versions before changing any records', () => {
    const cache = new Cache({}, () => 5678);
    cache.storage.set('A', 'name', 'original', cache.storage.baseLayer());
    const before = cache.serialize();
    const metadata = { ...before, records: undefined };
    for (const invalid of [
      [['x', 'x'], [], metadata],
      [['x'], [['A']], metadata],
      [
        ['x'],
        [
          ['A', 1],
          ['A', 2],
        ],
        metadata,
      ],
      [['x'], [['A', 1]], { ...metadata, v: 1 }],
    ]) {
      expect(() => cache.hydrateJSON(JSON.stringify(invalid))).toThrow(/Cannot hydrate/);
      expect(cache.serialize()).toEqual(before);
    }
  });
});

it('writes compiled scalar records both directly and through an embedded parent', () => {
  const cache = new Cache(CONFIG);
  const leaf = {
    ...speciesField(),
    keyRaw: 'species',
    selection: {
      fields: {
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      },
      scalarKeys: ['id', 'name'],
    },
  };
  const rootFields = {
    species: leaf,
    result: {
      type: 'Result',
      modifiers: 'Result!',
      keyRaw: 'result',
      selection: { fields: { species: leaf } },
    },
  };
  writeDocument(
    cache,
    { ...infoArtifactWithoutRefetch(), selection: { fields: rootFields } },
    {
      species: { id: 1, name: 'direct' },
      result: { species: { id: 2, name: 'embedded' } },
    },
    {},
  );
  expect(cache.storage.get('Species:1', 'name')).toBe('direct');
  expect(cache.storage.get('Species:2', 'name')).toBe('embedded');
});

it('returns deduplicated readFields for scalar, missing, and loading reads', () => {
  const cache = new Cache(CONFIG);
  const scalarSelection = {
    fields: {
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    },
    scalarKeys: ['id', 'name'],
  };

  const missing = cache.read({
    selection: scalarSelection,
    parent: SPECIES,
    variables: {},
  });
  expect(missing.readFields).toEqual(['id', 'name']);

  cache.write({
    selection: scalarSelection,
    data: { id: 1, name: 'Bulbasaur' },
    parent: SPECIES,
    variables: {},
  });
  const present = cache.read({
    selection: scalarSelection,
    parent: SPECIES,
    variables: {},
  });
  expect(present.readFields).toEqual(['id', 'name']);

  const loadingSelection = {
    fields: {
      id: {
        type: 'ID',
        modifiers: 'ID!',
        keyRaw: 'id',
        visible: true,
        loading: { kind: 'value' as const },
      },
      name: {
        type: 'String',
        modifiers: 'String!',
        keyRaw: 'name',
        visible: true,
        loading: { kind: 'value' as const },
      },
    },
    scalarKeys: ['id', 'name'],
    fragments: {
      Extra: {
        arguments: {},
        selection: {
          fields: {
            id: {
              type: 'ID',
              modifiers: 'ID!',
              keyRaw: 'id',
              visible: true,
              loading: { kind: 'value' as const },
            },
          },
        },
      },
    },
  };
  const loading = cache.read({
    selection: loadingSelection,
    parent: SPECIES,
    variables: {},
    loading: true,
  });
  expect(loading.readFields).toEqual([...new Set(loading.readFields)]);
});
