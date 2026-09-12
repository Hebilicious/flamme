/** The two key helpers, including the branches only an unusual variables pair reaches. */
import { describe, expect, it } from 'vitest';

import { asVariables, isRecord, isVariables, sameVariables, stableStringify } from '../src/keys.js';

describe('sameVariables', () => {
  it('compares shallowly and reports a differing key set', () => {
    expect(sameVariables({ id: 1 }, { id: 1 })).toBe(true);
    expect(sameVariables({ id: 1 }, { id: 2 })).toBe(false);
    expect(sameVariables({ id: 1 }, {})).toBe(false);
    expect(sameVariables({}, { id: 1 })).toBe(false);
  });
});

describe('stableStringify', () => {
  it('sorts keys so two spellings of the same object agree', () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(stableStringify({ a: 2, b: 1 })).toBe(stableStringify({ b: 1, a: 2 }));
  });

  it('walks arrays, nested objects and primitives', () => {
    expect(stableStringify({ list: [1, { z: true, a: null }], text: 'x' })).toBe(
      '{"list":[1,{"a":null,"z":true}],"text":"x"}',
    );
    expect(stableStringify(null)).toBe('null');
    expect(stableStringify(7)).toBe('7');
  });
});

describe('the guards', () => {
  it('accept variables records and reject everything else', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isVariables({ id: 1 })).toBe(true);
    expect(isVariables('id')).toBe(false);
    expect(asVariables({ id: 1 })).toEqual({ id: 1 });
    expect(asVariables(undefined)).toEqual({});
    expect(asVariables('nope')).toEqual({});
  });
});
