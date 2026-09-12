import { beforeEach, describe, expect, it } from 'vitest';

import {
  Cache,
  FrozenSnapshotError,
  isFragmentRef,
  isPending,
  MaskedFieldReadError,
  PendingValue,
  type ReadResult,
  type Variables,
} from '../../src/index.js';
import { asArray, asRecord } from './assert.js';
import {
  CONFIG,
  connectionId,
  infoPayload,
  infoSelection,
  moveDisplaySelection,
  ROOT,
  speciesPreviewSelection,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES: string = 'Species:1';

/** A cache with the three fragments the `Info` document spreads registered, then `Info` written. */
function seededCache(): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.registerFragment('SpeciesPreview', speciesPreviewSelection);
  cache.registerFragment('MoveDisplay', moveDisplaySelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  return cache;
}

function read(
  cache: Cache,
  selection = speciesSelection,
  parent = SPECIES,
  extra: { mask?: boolean; variables?: Variables; previous?: unknown } = {},
): ReadResult<Record<string, unknown>> {
  return cache.read<Record<string, unknown>>({ selection, parent, variables: VARIABLES, ...extra });
}

describe('property 1 — a masked read returns the parent fields plus the marker (REQ-2.3)', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  it('returns the parent’s own visible fields and nothing else', () => {
    const { data, partial, hasData } = read(cache);

    expect(partial).toBe(false);
    expect(hasData).toBe(true);
    expect(data).not.toBeNull();
    expect(Object.keys(data ?? {}).toSorted()).toEqual([
      ' $fragments',
      'evolution_chain',
      'favorite',
      'flavor_text',
      'id',
      'moves',
      'name',
      'pokedexNumber',
    ]);
  });

  it('a sibling fragment’s fields are absent even though they are in the cache', () => {
    const parent = read(cache).data ?? {};
    // `sprites` is SpriteInfo’s field and is stored on the very same record…
    expect(parent['sprites']).toBeUndefined();
    expect(cache.storage.get(SPECIES, 'sprites')).toBeDefined();

    // …and the fragment itself reads it, masked to its own selection.
    const fragment = cache.read<Record<string, unknown>>({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: {},
    });
    expect(fragment.data?.['name']).toBe('Bulbasaur');
    // the fragment's own masked read hides its injected `back`, exactly like the parent's does
    expect(fragment.data?.['sprites']).toEqual({ front: 'front-1.png' });
  });

  it('carries the ` $fragments` marker with one evaluated reference per spread', () => {
    // Flat refs, no `{loading, values}` wrapper: `reference[' $fragments'][Name]` is the
    // documented access path (§8.4) and the generated `{ Name: FragmentRef }` type (§3.2).
    const marker = read(cache).data?.[' $fragments'];
    expect(marker).toEqual({
      SpriteInfo: { parent: SPECIES, variables: {} },
      SpeciesPreview: { parent: SPECIES, variables: {} },
    });
    expect(isFragmentRef(asRecord(marker)['SpriteInfo'])).toBe(true);
  });

  it('evaluates fragment arguments from the parent’s variables', () => {
    const selection = {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id, delay: 500)',
          visible: true,
          selection: {
            fields: { id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true } },
            fragments: { SpriteInfo: { arguments: { id: { kind: 'Variable' as const, name: 'id' } } } },
          },
        },
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: ROOT,
      variables: VARIABLES,
    });
    const species = asRecord(data?.['species']);
    const marker = asRecord(species[' $fragments']);
    expect(asRecord(marker['SpriteInfo'])['variables']).toEqual({ id: 1 });
  });

  it('an unmasked read adds the selection’s invisible fields, not another selection’s', () => {
    const { data } = read(cache, speciesSelection, SPECIES, { mask: false });
    // `__typename` is injected into this selection and is returned only when masking is off…
    expect(data?.['__typename']).toBe('Species');
    // …while `sprites` belongs to SpriteInfo and is not part of this selection at all
    expect(data?.['sprites']).toBeUndefined();
    expect(cache.storage.get(SPECIES, 'sprites')).toEqual({
      __typename: 'SpeciesSprites',
      front: 'front-1.png',
      back: 'back-1.png',
    });
  });

  it('a masked field read reports every field key it resolved', () => {
    const { readFields } = read(cache);
    expect(readFields).toContain('name');
    expect(readFields).toContain('favorite');
    expect(readFields).toContain('moves(first: 1, after: null, last: null, before: null)');
    expect(readFields).not.toContain('sprites');
  });
});

describe('§6.1/§4.5.1 — embedded types are inlined, keyed types become records', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  it('never assigns a record id to an embedded composite', () => {
    const records = [...cache.storage.records().keys()];
    expect(records).toContain(SPECIES);
    // a keyed composite nested inside an embedded one is inlined with it, so `Move:tackle` is not
    // a record here: the edge that holds it has no key of its own (§4.5.1)
    expect(records).not.toContain('Move:tackle');
    // every key-less composite is inlined in its parent
    expect(records.some((id) => id.startsWith('SpeciesSprites:'))).toBe(false);
    expect(records.some((id) => id.startsWith('SpeciesMove:'))).toBe(false);
    expect(records.some((id) => id.startsWith('PageInfo:'))).toBe(false);
    expect(cache.storage.get(SPECIES, 'sprites')).toEqual({
      __typename: 'SpeciesSprites',
      front: 'front-1.png',
      back: 'back-1.png',
    });
  });

  it('a keyed composite becomes a record and the parent holds a link to it', () => {
    const selection = {
      fields: {
        move: {
          type: 'Move',
          modifiers: 'Move',
          keyRaw: 'move',
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              power: { type: 'Int', modifiers: 'Int', keyRaw: 'power', visible: true },
            },
          },
        },
      },
    };
    cache.write({
      selection,
      data: { move: { __typename: 'Move', name: 'tackle', power: 40 } },
      parent: SPECIES,
      variables: {},
    });
    // `Move` is configured with keys: { keys: ['name'] }, so it is a record
    expect(cache.storage.records().has('Move:tackle')).toBe(true);
    expect(cache.storage.getLink(SPECIES, 'move')).toBe('Move:tackle');
    expect(cache.storage.get('Move:tackle', 'power')).toBe(40);
  });

  it('links a keyed composite and points the parent at the record', () => {
    expect(cache.storage.getLink(SPECIES, 'evolution_chain')).toEqual(['Species:1', 'Species:2']);
    expect(cache.storage.get('Species:2', 'name')).toBe('Ivysaur');
  });

  it('gives a paginated connection its own record even though its elements are embedded', () => {
    const keyRaw = 'moves(first: 1, after: null, last: null, before: null)';
    const id = connectionId(SPECIES, keyRaw);
    expect(cache.storage.getLink(SPECIES, keyRaw)).toBe(id);
    expect(cache.storage.get(id, '__typename')).toBe('SpeciesMoveConnection');
    // the connection’s own write does not create a record for `PageInfo` or the edge
    expect([...cache.storage.records().keys()].some((record) => record.includes('SpeciesMoveEdge'))).toBe(
      false,
    );
  });
});

describe('property 3 — structural sharing (§6.5)', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  it('reading the same fragment twice without a write returns reference-identical subtrees', () => {
    const first = read(cache, spriteInfoSelection, SPECIES, { variables: {} });
    const second = read(cache, spriteInfoSelection, SPECIES, {
      variables: {},
      previous: first.data,
    });
    expect(second.data).toBe(first.data);
    expect(second.data?.['sprites']).toBe(first.data?.['sprites']);
  });

  it('a write to one field keeps the identity of untouched subtrees (§6.5 rule 4)', () => {
    const before = read(cache, spriteInfoSelection, SPECIES, { variables: {} });

    // an unrelated write: `favorite` is not in SpriteInfo’s selection
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });

    const after = read(cache, spriteInfoSelection, SPECIES, {
      variables: {},
      previous: before.data,
    });
    expect(after.data).toBe(before.data);
  });

  it('rebuilds only the path to a changed leaf, reusing nested identities', () => {
    const before = read(cache, speciesSelection, SPECIES);
    // `favorite` is a field of the top selection only: `evolution_chain` and its elements are
    // Species records read through SpeciesPreview, which does not select it
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    const after = read(cache, speciesSelection, SPECIES, { previous: before.data });

    expect(after.data).not.toBe(before.data);
    expect(after.data?.['favorite']).toBe(false);
    // the untouched array and its elements keep their identity, only the container is rebuilt
    expect(after.data?.['evolution_chain']).toBe(before.data?.['evolution_chain']);
    expect(after.data?.['moves']).toBe(before.data?.['moves']);
  });

  it('an append produces a new array identity with reused element identities (§6.5 rule 2)', () => {
    const before = read(cache, speciesSelection, SPECIES);
    const chainBefore = asArray(before.data?.['evolution_chain']);

    cache.write({
      selection: speciesSelection,
      data: {
        __typename: 'Species',
        id: 1,
        evolution_chain: [
          { __typename: 'Species', id: 1, name: 'Bulbasaur', pokedexNumber: 1 },
          { __typename: 'Species', id: 2, name: 'Ivysaur', pokedexNumber: 2 },
          { __typename: 'Species', id: 3, name: 'Venusaur', pokedexNumber: 3 },
        ],
      },
      parent: SPECIES,
      variables: VARIABLES,
      applyUpdates: ['append'],
    });
    // a plain (non-`updates`) field is replaced, not appended; assert the array is a new identity
    const after = read(cache, speciesSelection, SPECIES, { previous: before.data });
    const chainAfter = asArray(after.data?.['evolution_chain']);
    expect(chainAfter).not.toBe(chainBefore);
    expect(chainAfter[0]).toBe(chainBefore[0]);
    expect(chainAfter).toHaveLength(3);
  });

  it('freezes every returned snapshot and every nested object (§6.5 rule 3)', () => {
    const { data } = read(cache);
    expect(Object.isFrozen(data)).toBe(true);
    expect(Object.isFrozen(data?.['evolution_chain'])).toBe(true);
    expect(Object.isFrozen(asArray(data?.['evolution_chain'])[0])).toBe(true);
    expect(Object.isFrozen(data?.['moves'])).toBe(true);
    expect(() => {
      if (data === null) {
        throw new Error('the read returned no data');
      }
      data['name'] = 'nope';
    }).toThrow(TypeError);
  });
});

describe('§6.4 — partial reads, masking of a missing field, staleness', () => {
  it('an empty cache reads as no data at all', () => {
    const cache = new Cache(CONFIG);
    const { data, partial, hasData } = cache.read<Record<string, unknown>>({
      selection: infoSelection,
      parent: ROOT,
      variables: VARIABLES,
    });
    expect(data).toBeNull();
    expect(partial).toBe(true);
    expect(hasData).toBe(false);
  });

  it('a missing field sets partial and is omitted when masked, null when unmasked', () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      parent: SPECIES,
      variables: VARIABLES,
    });

    const masked = read(cache);
    expect(masked.partial).toBe(true);
    expect(masked.data?.['favorite']).toBeUndefined();

    const unmasked = read(cache, speciesSelection, SPECIES, { mask: false });
    expect(unmasked.partial).toBe(true);
    expect(unmasked.data?.['favorite']).toBeNull();
  });

  it('a present null is not a partial read', () => {
    const cache = seededCache();
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: null },
      parent: SPECIES,
      variables: VARIABLES,
    });
    const { data, partial } = read(cache, speciesSelection, SPECIES, { mask: false });
    expect(partial).toBe(false);
    expect(data?.['favorite']).toBeNull();
  });

  it('@include/@skip are evaluated against the variables at read time', () => {
    const selection = {
      fields: {
        id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
        name: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'name',
          visible: true,
          directives: [
            { name: 'include', arguments: { if: { kind: 'Variable' as const, name: 'withName' } } },
          ],
        },
        flavor_text: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'flavor_text',
          visible: true,
          directives: [
            { name: 'skip', arguments: { if: { kind: 'BooleanValue' as const, value: true } } },
          ],
        },
      },
    };
    const cache = seededCache();
    const included = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: { withName: true },
    });
    expect(included.data?.['name']).toBe('Bulbasaur');
    expect(included.data?.['flavor_text']).toBeUndefined();

    const excluded = cache.read<Record<string, unknown>>({
      selection,
      parent: SPECIES,
      variables: { withName: false },
    });
    expect(excluded.data?.['name']).toBeUndefined();
  });

  it('a record marked stale makes the read stale; a later write clears it', () => {
    const cache = seededCache();
    expect(read(cache).stale).toBe(false);
    cache.markRecordStale(SPECIES);
    expect(read(cache).stale).toBe(true);

    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(read(cache).stale).toBe(false);
  });

  it('getFieldTime exposes the write time of a field', () => {
    const cache = seededCache();
    expect(cache.getFieldTime(SPECIES, 'name')).toBeTypeOf('number');
    expect(cache.getFieldTime(SPECIES, 'not-written')).toBeNull();
  });
});

describe('§6.4 — loading reads build frames (D3, §7.1)', () => {
  it('a frame carries Pending leaves, the loading marker and only loading spreads', () => {
    const cache = seededCache();
    const selection = {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id, delay: 500)',
          visible: true,
          loading: { kind: 'continue' as const },
          selection: {
            fields: {
              id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true, loading: { kind: 'value' as const } },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true, loading: { kind: 'value' as const } },
            },
            fragments: { SpriteInfo: { arguments: {}, loading: true } },
          },
        },
      },
    };
    const { data } = cache.read<Record<string, unknown>>({
      selection,
      parent: ROOT,
      variables: VARIABLES,
      loading: true,
    });
    const species = asRecord(data?.['species']);
    expect(Object.keys(species).toSorted()).toEqual([' $fragments', 'id', 'name']);
    expect(species['name']).toBe(PendingValue);
    expect(species[' $fragments']).toEqual({
      SpriteInfo: { parent: 'Species:1', variables: {} },
    });
    // the frame is marked with the runtime symbol, so `isPending` sees a placeholder at depth
    expect(isPending(species)).toBe(true);
  });
});

describe('MaskedFieldReadError / FrozenSnapshotError are part of the cache contract', () => {
  it('the two errors are exported and constructible with their code fields', () => {
    const masked = new MaskedFieldReadError('masked', 'sprites', SPECIES);
    expect(masked.code).toBe('FLM4007');
    expect(masked.field).toBe('sprites');
    expect(masked.recordId).toBe(SPECIES);
    const frozen = new FrozenSnapshotError('frozen', SPECIES);
    expect(frozen.code).toBe('FLM4008');
    expect(frozen.recordId).toBe(SPECIES);
  });
});

describe('the read boundary owns the values it hands out (M8)', () => {
  it('a caller mutating a selectionless array or object cannot rewrite the cache', () => {
    const cache = seededCache();
    const selection = {
      fields: {
        evolution_chain: {
          type: 'Species',
          modifiers: '[Species!]!',
          keyRaw: 'evolution_chain',
          visible: true,
        },
      },
    };
    const first = read(cache, selection);
    const chain: unknown = first.data?.['evolution_chain'];
    expect(Array.isArray(chain)).toBe(true);
    // the array handed to a component is frozen, so the mutation a real component would attempt
    // throws instead of silently rewriting the stored value
    expect(Object.isFrozen(chain)).toBe(true);
    expect(() => {
      if (Array.isArray(chain)) {
        chain.push('Fire');
      }
    }).toThrow(TypeError);

    const second = read(cache, selection);
    expect(second.data?.['evolution_chain']).toHaveLength(2);
    // structural sharing still works: a read that passes the previous snapshot reuses the
    // identical value, which is what keeps an unchanged row from re-rendering (§6.5 rule 1)
    expect(read(cache, selection, SPECIES, { previous: second.data }).data?.['evolution_chain']).toBe(
      second.data?.['evolution_chain'],
    );
  });

  it('a caller mutating a stored inline object cannot rewrite the cache', () => {
    const cache = seededCache();
    const selection = {
      fields: {
        sprites: {
          type: 'SpeciesSprites',
          modifiers: 'SpeciesSprites!',
          keyRaw: 'sprites',
          visible: true,
        },
      },
    };
    const first = read(cache, selection);
    const sprites: unknown = first.data?.['sprites'];
    expect(typeof sprites).toBe('object');
    expect(Object.isFrozen(sprites)).toBe(true);
    const second = read(cache, selection, SPECIES, { previous: first.data });
    expect(second.data?.['sprites']).toBe(sprites);
  });
});
