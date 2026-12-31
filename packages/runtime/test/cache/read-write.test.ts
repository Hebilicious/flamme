import { beforeEach, describe, expect, it } from 'vitest';

import {
  Cache,
  isFragmentRef,
  isPending,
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
    expect(parent['sprites']).toBeUndefined();
    expect(cache.storage.get(SPECIES, 'sprites')).toBeDefined();

    const fragment = cache.read<Record<string, unknown>>({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: {},
    });
    expect(fragment.data?.['name']).toBe('Bulbasaur');
    expect(fragment.data?.['sprites']).toEqual({ front: 'front-1.png' });
  });

  it('carries the ` $fragments` marker with one evaluated reference per spread', () => {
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
            fragments: {
              SpriteInfo: { arguments: { id: { kind: 'Variable' as const, name: 'id' } } },
            },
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
    expect(data?.['__typename']).toBe('Species');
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
    expect(records.some((id) => id.startsWith('SpeciesSprites:'))).toBe(false);
    expect(records.some((id) => id.startsWith('SpeciesMove:'))).toBe(false);
    expect(records.some((id) => id.startsWith('PageInfo:'))).toBe(false);
    expect(cache.storage.get(SPECIES, 'sprites')).toEqual({
      __typename: 'SpeciesSprites',
      front: 'front-1.png',
      back: 'back-1.png',
    });
  });

  it('a keyed composite under an embedded ancestor is a record, linked from the inlined object', () => {
    const keyRaw = 'moves(first: 1, after: null, last: null, before: null)';
    const connection = cache.storage.get(connectionId(SPECIES, keyRaw), 'edges');
    expect(asArray(connection)[0]).toEqual({
      __typename: 'SpeciesMoveEdge',
      cursor: '0',
      node: {
        __typename: 'SpeciesMove',
        learned_at: 1,
        method: 'level-up',
        move: 'Move:tackle',
      },
    });
    expect(cache.storage.get('Move:tackle', 'power')).toBe(40);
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
    expect(
      [...cache.storage.records().keys()].some((record) => record.includes('SpeciesMoveEdge')),
    ).toBe(false);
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
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    const after = read(cache, speciesSelection, SPECIES, { previous: before.data });

    expect(after.data).not.toBe(before.data);
    expect(after.data?.['favorite']).toBe(false);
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

  it('returns unfrozen clones for opaque custom scalar objects/arrays without mutating cache internals while keeping GraphQL object selections frozen', () => {
    const META_TAG = Symbol('metaTag');
    class TagMeta {
      readonly tag: string;
      readonly detail: { priority: number };
      readonly [META_TAG]: { scope: string };
      constructor(tag: string, priority: number, scope: string) {
        this.tag = tag;
        this.detail = { priority };
        this[META_TAG] = { scope };
      }
      label(): string {
        return `#${this.tag}:${this.detail.priority}:${this[META_TAG].scope}`;
      }
    }

    const customScalarSelection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
        payload: { type: 'JSON', modifiers: 'JSON', keyRaw: 'payload', visible: true },
        items: { type: 'JSON', modifiers: '[JSON!]', keyRaw: 'items', visible: true },
        meta: { type: 'OpaqueMeta', modifiers: 'OpaqueMeta', keyRaw: 'meta', visible: true },
        bytes: { type: 'Bytes', modifiers: 'Bytes', keyRaw: 'bytes', visible: true },
        rawBuffer: { type: 'Buffer', modifiers: 'Buffer', keyRaw: 'rawBuffer', visible: true },
        view: { type: 'View', modifiers: 'View', keyRaw: 'view', visible: true },
        entries: { type: 'OpaqueMap', modifiers: 'OpaqueMap', keyRaw: 'entries', visible: true },
        tags: { type: 'OpaqueSet', modifiers: 'OpaqueSet', keyRaw: 'tags', visible: true },
        nested: {
          type: 'Detail',
          modifiers: 'Detail',
          keyRaw: 'nested',
          visible: true,
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              title: { type: 'String', modifiers: 'String!', keyRaw: 'title', visible: true },
            },
          },
        },
      },
    };

    const jsonWithProto: unknown = JSON.parse(
      '{"__proto__":{"polluted":true},"top":"a","deep":{"count":1}}',
    );
    const sourceBuffer = new Uint8Array([4, 5, 6]).buffer;
    const sourceView = new DataView(new Uint8Array([7, 8]).buffer);
    const scalarCache = new Cache({ keys: { Ticket: ['id'] }, defaultKeys: ['id'] });
    scalarCache.write({
      selection: customScalarSelection,
      data: {
        __typename: 'Ticket',
        id: 1,
        payload: jsonWithProto,
        items: [{ key: 'x' }, 'y'],
        meta: new TagMeta('urgent', 1, 'ops'),
        bytes: new Uint8Array([1, 2, 3]),
        rawBuffer: sourceBuffer,
        view: sourceView,
        entries: new Map([[{ k: 1 }, { v: 'ok' }]]),
        tags: new Set(['alpha', 'beta']),
        nested: { __typename: 'Detail', title: 'Frozen selection' },
      },
      parent: 'Ticket:1',
    });

    interface TicketRow {
      readonly payload: Record<string, unknown> & {
        top: string;
        deep: { count: number };
        added?: boolean;
      };
      readonly items: unknown[];
      readonly meta: TagMeta;
      readonly bytes: Uint8Array;
      readonly rawBuffer: ArrayBuffer;
      readonly view: DataView;
      readonly entries: Map<{ k: number }, { v: string }>;
      readonly tags: Set<string>;
      readonly nested: { readonly title: string };
    }

    const first = scalarCache.read<TicketRow>({
      selection: customScalarSelection,
      parent: 'Ticket:1',
    });
    expect(Object.isFrozen(first.data)).toBe(true);
    expect(Object.isFrozen(first.data?.nested)).toBe(true);
    if (first.data === null) {
      throw new Error('expected ticket data');
    }

    const { payload, items, meta, bytes, rawBuffer, view, entries, tags } = first.data;

    expect(Object.isFrozen(payload)).toBe(false);
    expect(Object.isFrozen(payload.deep)).toBe(false);
    expect(Object.getPrototypeOf(payload)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(payload, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(payload, '__proto__')?.value).toEqual({
      polluted: true,
    });
    expect(Object.isFrozen(items)).toBe(false);
    expect(Object.isFrozen(meta)).toBe(false);
    expect(meta).toBeInstanceOf(TagMeta);
    expect(meta.label()).toBe('#urgent:1:ops');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(rawBuffer).toBeInstanceOf(ArrayBuffer);
    expect(Array.from(new Uint8Array(rawBuffer))).toEqual([4, 5, 6]);
    expect(view).toBeInstanceOf(DataView);
    expect(view.getUint8(0)).toBe(7);
    expect(entries).toBeInstanceOf(Map);
    expect(tags).toBeInstanceOf(Set);

    const secondSame = scalarCache.read<TicketRow>({
      selection: customScalarSelection,
      parent: 'Ticket:1',
      previous: first.data,
    });
    expect(secondSame.data?.payload).toBe(payload);
    expect(secondSame.data?.items).toBe(items);
    expect(secondSame.data?.meta).toBe(meta);
    expect(secondSame.data?.bytes).toBe(bytes);
    expect(secondSame.data?.rawBuffer).toBe(rawBuffer);
    expect(secondSame.data?.view).toBe(view);
    expect(secondSame.data?.entries).toBe(entries);
    expect(secondSame.data?.tags).toBe(tags);

    payload.top = 'mutated';
    payload.added = true;
    payload.deep.count = 999;
    items.push('extra');
    meta.detail.priority = 99;
    meta[META_TAG].scope = 'mutated';
    bytes[0] = 42;
    new Uint8Array(rawBuffer)[0] = 99;
    view.setUint8(0, 88);
    const [[mapKey, mapVal] = []] = Array.from(entries.entries());
    if (mapKey !== undefined && mapVal !== undefined) {
      mapKey.k = 999;
      mapVal.v = 'mutated';
    }
    tags.add('gamma');

    const afterMutate = scalarCache.read<TicketRow>({
      selection: customScalarSelection,
      parent: 'Ticket:1',
      previous: first.data,
    });
    expect(afterMutate.data?.payload).toEqual(jsonWithProto);
    expect(afterMutate.data?.payload.added).toBeUndefined();
    expect(Object.keys(afterMutate.data?.payload ?? {}).toSorted()).toEqual([
      '__proto__',
      'deep',
      'top',
    ]);
    expect(afterMutate.data?.items).toEqual([{ key: 'x' }, 'y']);
    expect(afterMutate.data?.meta.label()).toBe('#urgent:1:ops');
    expect(Array.from(afterMutate.data?.bytes ?? [])).toEqual([1, 2, 3]);
    expect(Array.from(new Uint8Array(afterMutate.data?.rawBuffer ?? new ArrayBuffer(0)))).toEqual([
      4, 5, 6,
    ]);
    expect(afterMutate.data?.view.getUint8(0)).toBe(7);
    expect(Array.from(afterMutate.data?.entries.entries() ?? [])).toEqual([
      [{ k: 1 }, { v: 'ok' }],
    ]);
    expect(Array.from(afterMutate.data?.tags.values() ?? [])).toEqual(['alpha', 'beta']);
    expect(afterMutate.data?.payload).not.toBe(payload);
    expect(afterMutate.data?.items).not.toBe(items);
    expect(afterMutate.data?.meta).not.toBe(meta);
    expect(afterMutate.data?.bytes).not.toBe(bytes);
    expect(afterMutate.data?.rawBuffer).not.toBe(rawBuffer);
    expect(afterMutate.data?.view).not.toBe(view);
    expect(afterMutate.data?.entries).not.toBe(entries);
    expect(afterMutate.data?.tags).not.toBe(tags);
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
              id: {
                type: 'ID',
                modifiers: 'Int!',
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
    expect(isPending(species)).toBe(true);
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
    expect(Object.isFrozen(chain)).toBe(false);
    if (Array.isArray(chain)) {
      chain.push('Fire');
    }

    const second = read(cache, selection);
    expect(second.data?.['evolution_chain']).toHaveLength(2);
    expect(
      read(cache, selection, SPECIES, { previous: second.data }).data?.['evolution_chain'],
    ).toBe(second.data?.['evolution_chain']);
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
    expect(Object.isFrozen(sprites)).toBe(false);
    const second = read(cache, selection, SPECIES, { previous: first.data });
    expect(second.data?.['sprites']).toBe(sprites);
    if (sprites !== null && typeof sprites === 'object') {
      Reflect.set(sprites, 'front', 'mutated.png');
    }
    const third = read(cache, selection, SPECIES, { previous: first.data });
    const thirdSprites = asRecord(third.data?.['sprites']);
    expect(thirdSprites).not.toBe(sprites);
    expect(thirdSprites['front']).not.toBe('mutated.png');
  });
});

describe('Cache.fieldRefs — document ownership includes fragment fields', () => {
  it('includes masked fragment fields and registered spreads with bound arguments', () => {
    const cache = seededCache();
    cache.registerFragment('LocalizedLabel', {
      fields: {
        label: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'label(locale: $locale)',
          visible: true,
        },
      },
    });
    cache.storage.set(SPECIES, 'favorite', true, cache.storage.baseLayer());
    cache.storage.set(SPECIES, 'label(locale: "fr")', 'Bulbizarre', cache.storage.baseLayer());

    const selection = {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id, delay: 500)',
          visible: true,
          selection: {
            fields: {
              id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
              favorite: {
                type: 'Boolean',
                modifiers: 'Boolean!',
                keyRaw: 'favorite',
                visible: false,
              },
            },
            fragments: {
              LocalizedLabel: {
                arguments: { locale: { kind: 'StringValue' as const, value: 'fr' } },
              },
            },
          },
        },
      },
    };

    const refs = cache.fieldRefs({ selection, parent: ROOT, variables: VARIABLES });
    expect(refs).toContainEqual([SPECIES, 'id']);
    expect(refs).toContainEqual([SPECIES, 'favorite']);
    expect(refs).toContainEqual([SPECIES, 'label(locale: "fr")']);
  });
});

describe('nullable link arrays — preserve null slots in place (FLM-160)', () => {
  const nullableChainSelection = {
    fields: {
      evolution_chain: {
        type: 'Species',
        modifiers: '[Species]',
        keyRaw: 'evolution_chain',
        visible: true,
        selection: {
          fields: {
            __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
            id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          },
        },
      },
    },
  };

  it('preserves null slots through write, read, serialize, hydrate, and subscriptions', async () => {
    const cache = new Cache(CONFIG);
    cache.write({
      selection: nullableChainSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: {
        evolution_chain: [
          { __typename: 'Species', id: 1, name: 'Bulbasaur' },
          null,
          { __typename: 'Species', id: 2, name: 'Ivysaur' },
        ],
      },
    });

    expect(cache.storage.getLink(SPECIES, 'evolution_chain')).toEqual([
      'Species:1',
      null,
      'Species:2',
    ]);

    const first = cache.read<Record<string, unknown>>({
      selection: nullableChainSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(first.partial).toBe(false);
    expect(first.data?.['evolution_chain']).toEqual([
      { id: 1, name: 'Bulbasaur' },
      null,
      { id: 2, name: 'Ivysaur' },
    ]);

    const updates: unknown[] = [];
    const unsubscribe = cache.subscribe({
      key: `${SPECIES}::nullable-chain`,
      rootType: 'Species',
      selection: nullableChainSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: (message) => {
        if (message.kind === 'update') {
          updates.push(message.data);
        }
      },
    });

    cache.write({
      selection: {
        fields: {
          id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'Species:2',
      variables: VARIABLES,
      data: { id: 2, name: 'Venusaur' },
    });
    await Promise.resolve();
    unsubscribe();

    expect(updates).toHaveLength(1);
    expect(asRecord(updates[0])['evolution_chain']).toEqual([
      { id: 1, name: 'Bulbasaur' },
      null,
      { id: 2, name: 'Venusaur' },
    ]);

    const snapshot = cache.serialize();
    expect(snapshot.links[SPECIES]?.['evolution_chain']).toEqual(['Species:1', null, 'Species:2']);

    const restored = new Cache(CONFIG);
    restored.hydrate(snapshot);
    expect(restored.storage.getLink(SPECIES, 'evolution_chain')).toEqual([
      'Species:1',
      null,
      'Species:2',
    ]);
    const hydratedRead = restored.read<Record<string, unknown>>({
      selection: nullableChainSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(hydratedRead.partial).toBe(false);
    expect(hydratedRead.data?.['evolution_chain']).toEqual([
      { id: 1, name: 'Bulbasaur' },
      null,
      { id: 2, name: 'Venusaur' },
    ]);
  });

  it('preserves null slots during append link merges while keeping @list membership id-only', () => {
    const cache = new Cache(CONFIG);
    const listFieldSelection = {
      fields: {
        evolution_chain: {
          type: 'Species',
          modifiers: '[Species]',
          keyRaw: 'evolution_chain',
          visible: true,
          updates: ['append'] as const,
          list: { name: 'Evo_Chain', type: 'Species', connection: false },
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
        },
      },
    };

    cache.write({
      selection: listFieldSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: {
        evolution_chain: [{ __typename: 'Species', id: 1, name: 'Bulbasaur' }, null],
      },
    });
    cache.write({
      selection: listFieldSelection,
      parent: SPECIES,
      variables: VARIABLES,
      applyUpdates: ['append'],
      data: {
        evolution_chain: [null, { __typename: 'Species', id: 2, name: 'Ivysaur' }],
      },
    });

    expect(cache.storage.getLink(SPECIES, 'evolution_chain')).toEqual([
      'Species:1',
      null,
      null,
      'Species:2',
    ]);
    expect(cache.lists.ids('Evo_Chain')).toEqual(['Species:1', 'Species:2']);
  });
});
