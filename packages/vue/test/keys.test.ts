/** The two key helpers, including the branches only an unusual variables pair reaches. */
import { describe, expect, it } from 'vitest';

import {
  asVariables,
  isRecord,
  isVariables,
  sameVariables,
  stableStringify,
  storeKey,
} from '../src/keys.js';
import { Info } from './fakes/artifacts.js';

describe('sameVariables', () => {
  it('compares structurally and reports a differing key set', () => {
    expect(sameVariables({ id: 1 }, { id: 1 })).toBe(true);
    expect(sameVariables({ id: 1 }, { id: 2 })).toBe(false);
    expect(sameVariables({ id: 1 }, {})).toBe(false);
    expect(sameVariables({}, { id: 1 })).toBe(false);
    expect(
      sameVariables(
        { filter: { id: 1, tags: ['a', 'b'] } },
        { filter: { id: 1, tags: ['a', 'b'] } },
      ),
    ).toBe(true);
    expect(
      sameVariables({ filter: { id: 1, tags: ['a'] } }, { filter: { id: 1, tags: ['b'] } }),
    ).toBe(false);
    expect(sameVariables({ a: undefined }, { b: undefined })).toBe(false);
    expect(sameVariables({ at: new Date(1) }, { at: new Date(2) })).toBe(false);
  });
});

describe('storeKey', () => {
  it('isolates stores by context and case-insensitive headers without leaking header values', () => {
    expect(storeKey(Info, { id: 1 })).toBe(storeKey(Info, { id: 1 }));
    const authKey = storeKey(Info, { id: 1 }, undefined, {
      Authorization: 'Bearer super-secret-token',
    });
    const lowerAuthKey = storeKey(Info, { id: 1 }, undefined, {
      authorization: 'Bearer super-secret-token',
    });
    const otherAuthKey = storeKey(Info, { id: 1 }, undefined, {
      authorization: 'Bearer other-token',
    });
    expect(authKey).toBe(lowerAuthKey);
    expect(authKey).not.toBe(otherAuthKey);
    expect(authKey).not.toContain('Authorization');
    expect(authKey).not.toContain('authorization');
    expect(authKey).not.toContain('Bearer');
    expect(authKey).not.toContain('super-secret-token');
    expect(storeKey(Info, { id: 1 }, { tenant: 'a' })).not.toBe(
      storeKey(Info, { id: 1 }, { tenant: 'a' }),
    );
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
    expect(stableStringify({ at: new Date('2026-01-01T00:00:00.000Z') })).not.toBe(
      stableStringify({ at: new Date('2026-01-02T00:00:00.000Z') }),
    );
    expect(storeKey(Info, { at: new Date('2026-01-01T00:00:00.000Z') })).not.toBe(
      storeKey(Info, { at: new Date('2026-01-02T00:00:00.000Z') }),
    );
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
