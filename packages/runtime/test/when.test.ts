/**
 * `@when` / `@when_not` at runtime: the artifact's `when` metadata (on the spread's `fragments`
 * entry and on every field the spread contributes) gates both halves of the cache walk. A write
 * with the variable false never stores the spread's fields, and a read with the variable false
 * returns them absent (not null).
 *
 * The ` $fragments` marker stays unconditional on purpose: the reference points at the parent
 * record, which exists either way, and the child's `$key` type is a required-property shape. A
 * child read of an excluded spread therefore reports `partial: true` with the fields absent.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  readDocument,
  writeDocument,
  type Artifact,
  type DirectiveSpec,
  type FieldSpec,
  type SubscriptionSelection,
  type Variables,
} from '../src/index.js';
import { asRecord } from './cache/assert.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const ID: FieldSpec = { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true };
const NAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true };
const FRONT: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: 'front', visible: true };

/** `@when(argument: "isLoggedIn")` / `@when_not(argument: "isLoggedIn")` as the artifact records it. */
function whenDirective(variable: string, polarity: boolean): DirectiveSpec {
  return {
    name: polarity ? 'when' : 'when_not',
    arguments: { argument: { kind: 'StringValue', value: variable } },
  };
}

/** The child fragment `fragment SpriteInfo on Species { name sprites { front } }`. */
const SPRITE_INFO: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: ID,
    name: NAME,
    sprites: {
      type: 'SpeciesSprites',
      modifiers: 'SpeciesSprites!',
      keyRaw: 'sprites',
      visible: true,
      selection: { fields: { __typename: TYPENAME, front: FRONT } },
    },
  },
};

/**
 * `species(id: $id) { id ...SpriteInfo @when(argument: "isLoggedIn") }`: the spread's fields are
 * masked (`visible: false`, so the parent's own result does not carry them) and conditional.
 */
function speciesSelection(options: { visible?: boolean; polarity?: boolean } = {}): SubscriptionSelection {
  const variable = 'isLoggedIn';
  const polarity = options.polarity ?? true;
  return {
    fields: {
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: ID,
            name: {
              ...NAME,
              visible: options.visible ?? false,
              directives: [whenDirective(variable, polarity)],
            },
            sprites: {
              type: 'SpeciesSprites',
              modifiers: 'SpeciesSprites!',
              keyRaw: 'sprites',
              visible: options.visible ?? false,
              directives: [whenDirective(variable, polarity)],
              selection: { fields: { __typename: TYPENAME, front: FRONT } },
            },
          },
          fragments: {
            SpriteInfo: {
              arguments: {},
              when: [{ variable, polarity }],
            },
          },
        },
      },
    },
  };
}

/** The `species` field spec of the fixture selection (throws when the fixture is edited wrong). */
function speciesField(options: { visible?: boolean; polarity?: boolean } = {}): FieldSpec {
  const field = speciesSelection(options).fields?.['species'];
  if (field === undefined) {
    throw new Error('fixture: the species selection has no species field');
  }
  return field;
}

const PAYLOAD = {
  species: {
    __typename: 'Species',
    id: 1,
    name: 'Bulbasaur',
    sprites: { __typename: 'SpeciesSprites', front: 'front-1.png' },
  },
};

const SPECIES = 'Species:1';

function seeded(selection: SubscriptionSelection, variables: Variables): Cache {
  const cache = new Cache({ defaultKeys: ['id'] });
  cache.registerFragment('SpriteInfo', SPRITE_INFO);
  cache.write({ selection, data: PAYLOAD, variables });
  return cache;
}

describe('@when — the write path stores the spread only when the variable says so', () => {
  it('drops the spread fields (and their nested fields) when the condition is false', () => {
    const selection = speciesSelection();
    const cache = seeded(selection, { id: 1, isLoggedIn: false });
    expect(cache.storage.get(SPECIES, 'id')).toBe(1);
    expect(cache.storage.get(SPECIES, 'name')).toBeUndefined();
    expect(cache.storage.get(SPECIES, 'sprites')).toBeUndefined();
  });

  it('stores them when the condition is true', () => {
    const selection = speciesSelection();
    const cache = seeded(selection, { id: 1, isLoggedIn: true });
    expect(cache.storage.get(SPECIES, 'name')).toBe('Bulbasaur');
    expect(cache.storage.get(SPECIES, 'sprites')).toEqual({
      __typename: 'SpeciesSprites',
      front: 'front-1.png',
    });
  });

  it('inverts the condition for @when_not', () => {
    const selection = speciesSelection({ polarity: false });
    const off = seeded(selection, { id: 1, isLoggedIn: false });
    expect(off.storage.get(SPECIES, 'name')).toBe('Bulbasaur');
    const on = seeded(selection, { id: 1, isLoggedIn: true });
    expect(on.storage.get(SPECIES, 'name')).toBeUndefined();
  });

  it('skips the conditionally spread fragment through the fragments map', () => {
    // the parent's own inline fields are unconditional here, so only the `fragments` map entry
    // (and its `when`) can keep the child fragment's fields out of the cache
    const selection: SubscriptionSelection = {
      fields: {
        species: {
          ...speciesField(),
          selection: {
            fields: { __typename: TYPENAME, id: ID },
            fragments: { SpriteInfo: { arguments: {}, when: [{ variable: 'isLoggedIn', polarity: true }] } },
          },
        },
      },
    };
    const cache = seeded(selection, { id: 1, isLoggedIn: false });
    expect(cache.storage.get(SPECIES, 'name')).toBeUndefined();
  });
});

describe('@when — the read path returns the fields absent, not null', () => {
  it('omits an invisible conditional field from the parent read and marker entry', () => {
    const selection = speciesSelection();
    const cache = seeded(selection, { id: 1, isLoggedIn: false });
    const read = cache.read<Record<string, unknown>>({ selection, variables: { id: 1, isLoggedIn: false } });
    const species = asRecord(read.data?.['species']);
    expect('name' in species).toBe(false);
    expect(species['name']).toBeUndefined();
    expect(species['id']).toBe(1);
    // the reference is unconditional: it points at a record that exists either way
    expect(Object.keys(asRecord(species[' $fragments']))).toEqual(['SpriteInfo']);
  });

  it('omits a visible conditional field from the parent result', () => {
    const selection = speciesSelection({ visible: true });
    const off = seeded(selection, { id: 1, isLoggedIn: false });
    const offRead = off.read<Record<string, unknown>>({
      selection,
      variables: { id: 1, isLoggedIn: false },
    });
    expect('name' in asRecord(offRead.data?.['species'])).toBe(false);
    // written with the variable true, the same artifact read with it true carries the field
    const on = seeded(selection, { id: 1, isLoggedIn: true });
    const onRead = on.read<Record<string, unknown>>({
      selection,
      variables: { id: 1, isLoggedIn: true },
    });
    expect(asRecord(onRead.data?.['species'])['name']).toBe('Bulbasaur');
  });

  it('reports the child fragment read as partial when the condition excluded its fields', () => {
    const selection = speciesSelection();
    const cache = seeded(selection, { id: 1, isLoggedIn: false });
    const child = cache.read<Record<string, unknown>>({
      selection: SPRITE_INFO,
      parent: SPECIES,
      variables: { id: 1, isLoggedIn: false },
    });
    expect(child.partial).toBe(true);
    expect(child.data?.['name']).toBeUndefined();
    expect(child.data?.['id']).toBe(1);
  });
});

describe('@when — writeDocument honours the same gate', () => {
  it('does not write the conditional fields of a payload it was handed', () => {
    const selection = speciesSelection();
    const artifact: Artifact<'query', Record<string, unknown>> = {
      name: 'Q',
      kind: 'query',
      hash: 'q-hash',
      raw: 'query Q($id: Int!) { species(id: $id) { id } }',
      rootType: 'Query',
      selection,
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
    };
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.registerFragment('SpriteInfo', SPRITE_INFO);
    writeDocument(cache, artifact, PAYLOAD, { id: 1, isLoggedIn: false });
    expect(cache.storage.get(SPECIES, 'name')).toBeUndefined();
    const read = readDocument(cache, artifact, { id: 1, isLoggedIn: false });
    const species = asRecord(read.data?.['species']);
    expect('name' in species).toBe(false);
  });
});
