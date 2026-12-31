import { describe, expect, it, vi } from 'vitest';

import {
  computeID,
  computeKey,
  evaluateKey,
  keyFieldsForType,
  recordIdFor,
} from '../../src/cache/keys.js';
import { Cache, type CacheConfig, type GraphQLValue } from '../../src/index.js';
import { CONFIG } from './fixture.js';

const variable = (name: string): GraphQLValue => ({ kind: 'Variable', name });
const int = (value: string): GraphQLValue => ({ kind: 'IntValue', value });
const str = (value: string): GraphQLValue => ({ kind: 'StringValue', value });
const nul: GraphQLValue = { kind: 'NullValue' };

describe('computeKey (§6.3)', () => {
  it('builds the field key from the name and its arguments, argument names sorted', () => {
    expect(computeKey('species', { id: variable('id'), delay: int('500') })).toBe(
      'species(delay: 500, id: $id)',
    );
    expect(computeKey('species', { delay: int('500'), id: variable('id') })).toBe(
      computeKey('species', { id: variable('id'), delay: int('500') }),
    );
  });

  it('a field with no arguments is its own key, and an empty argument map is not a call', () => {
    expect(computeKey('name')).toBe('name');
    expect(computeKey('name', {})).toBe('name');
  });

  it('stringifies every GraphQL literal kind, an enum as the JSON string a variable would key', () => {
    expect(
      computeKey('moves', {
        first: int('1'),
        after: nul,
        last: nul,
        before: nul,
      }),
    ).toBe('moves(after: null, before: null, first: 1, last: null)');

    expect(computeKey('f', { s: str('a "b"') })).toBe('f(s: "a \\"b\\"")');
    expect(computeKey('f', { e: { kind: 'EnumValue', value: 'SinglePage' } })).toBe(
      'f(e: "SinglePage")',
    );
    expect(computeKey('f', { b: { kind: 'BooleanValue', value: false } })).toBe('f(b: false)');
    expect(computeKey('f', { n: { kind: 'FloatValue', value: '1.5' } })).toBe('f(n: 1.5)');
    expect(computeKey('f', { l: { kind: 'ListValue', values: [int('1'), str('a')] } })).toBe(
      'f(l: [1, "a"])',
    );
    expect(
      computeKey('f', { o: { kind: 'ObjectValue', fields: { b: int('2'), a: int('1') } } }),
    ).toBe('f(o: {a: 1, b: 2})');
  });
});

describe('evaluateKey (§6.3)', () => {
  it('interpolates `$var` with the same value rules the writer uses', () => {
    expect(evaluateKey('species(id: $id, delay: 500)', { id: 1 })).toBe(
      'species(id: 1, delay: 500)',
    );
    expect(evaluateKey('species(id: $id)', { id: 'abc' })).toBe('species(id: "abc")');
    expect(evaluateKey('field(a: $a, b: $b)', { a: true, b: null })).toBe(
      'field(a: true, b: null)',
    );
  });

  it('a missing variable evaluates to null rather than throwing', () => {
    expect(evaluateKey('species(id: $id)', {})).toBe('species(id: null)');
    expect(evaluateKey('species(id: $id)', {})).toBe('species(id: null)');
  });

  it('leaves a `$` inside a quoted string alone (string state is tracked)', () => {
    expect(evaluateKey('f(a: "cost $5", b: $b)', { b: 'x' })).toBe('f(a: "cost $5", b: "x")');
    expect(evaluateKey('f(a: "a \\" $x", b: $b)', { b: 1 })).toBe('f(a: "a \\" $x", b: 1)');
  });

  it('is idempotent for a key with no variables (the fast path)', () => {
    expect(evaluateKey('moves(first: 1, after: null)', {})).toBe('moves(first: 1, after: null)');
  });
});

describe('keyFieldsForType (§6.3)', () => {
  it('resolves config.keys[type] → config.defaultKeys → [id]', () => {
    expect(keyFieldsForType(CONFIG, 'Species')).toEqual(['id']);
    expect(keyFieldsForType(CONFIG, 'Move')).toEqual(['name']);
    expect(keyFieldsForType(CONFIG, 'Unlisted')).toEqual(['id']);
    expect(keyFieldsForType({ defaultKeys: ['uuid'] }, 'Unlisted')).toEqual(['uuid']);
    expect(keyFieldsForType({}, 'Unlisted')).toEqual(['id']);
  });

  it('an explicitly empty key set is preserved: that type is embedded', () => {
    const config: CacheConfig = { keys: { PageInfo: [] }, defaultKeys: ['id'] };
    expect(keyFieldsForType(config, 'PageInfo')).toEqual([]);
  });
});

describe('computeID (§6.3)', () => {
  it('joins the key field values with `__`, without the type prefix', () => {
    expect(computeID(CONFIG, 'Species', { id: 1 })).toBe('1');
    expect(computeID(CONFIG, 'Move', { name: 'tackle' })).toBe('tackle');
  });

  it('supports non-id and composite key sets (D4, §6.3)', () => {
    const config: CacheConfig = { keys: { SpeciesMove: ['name', 'method'] }, defaultKeys: ['id'] };
    expect(computeID(config, 'SpeciesMove', { name: 'tackle', method: 'level-up' })).toBe(
      'tackle__level-up',
    );
    const multi: CacheConfig = { defaultKeys: ['id', 'name'] };
    expect(computeID(multi, 'Species', { id: 1, name: 'Bulbasaur' })).toBe('1__Bulbasaur');
  });

  it('takes the third form for a connection field whose element type is embedded', () => {
    const keyRaw = 'moves(first: 1, after: null, last: null, before: null)';
    expect(computeID(CONFIG, 'SpeciesMoveConnection', { parent: 'Species:1', keyRaw })).toBe(
      `SpeciesMoveConnection:Species:1:${keyRaw}`,
    );
  });

  it('warns with FLM4001 in dev and falls back to an embedded payload when a configured key field is null or missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fallbackId = computeID(CONFIG, 'Species', { id: undefined, name: 'MissingNo' });
      expect(fallbackId).toMatch(/^Species-[0-9a-f]{8}$/);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('FLM4001'));

      warn.mockClear();
      expect(recordIdFor(CONFIG, 'Species', { id: null, name: 'MissingNo' })).toBeNull();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('FLM4001'));

      const cache = new Cache(CONFIG);
      const selection = {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species',
            visible: true,
            selection: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
            },
          },
        },
      };
      cache.write({
        selection,
        data: { species: { __typename: 'Species', id: null, name: 'MissingNo' } },
      });
      const read = cache.read<{ species: { id: null; name: string } }>({
        selection,
        parent: '_ROOT_',
      });
      expect(read.data).toEqual({ species: { id: null, name: 'MissingNo' } });
    } finally {
      warn.mockRestore();
    }
  });

  it('a key-less payload under the default keys degrades to a stable payload id (§6.3)', () => {
    const first = computeID(CONFIG, 'SpeciesSprites', { front: 'a', back: 'b' });
    const second = computeID(CONFIG, 'SpeciesSprites', { back: 'b', front: 'a' });
    expect(first).toBe(second);
    expect(first).toMatch(/^SpeciesSprites-[0-9a-f]{8}$/);
  });
});
