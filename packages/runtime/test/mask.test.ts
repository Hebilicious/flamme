import { describe, expect, it } from 'vitest';

import { fragmentKey, isFragmentRef } from '../src/index.js';
import type { FragmentMarker, FragmentReference } from '../src/index.js';

const reference: FragmentReference = { parent: 'Species:1', variables: { id: 1 } };

const NOT_A_REFERENCE: readonly unknown[] = [
  null,
  undefined,
  0,
  1,
  'Species:1',
  '',
  true,
  Symbol('ref'),
  () => reference,
  [],
  [reference],
  {},
  { parent: 'Species:1' },
  { variables: {} },
  { parent: 1, variables: {} },
  { parent: 'Species:1', variables: null },
  { parent: 'Species:1', variables: undefined },
  new Map([['parent', 'Species:1']]),
];

describe('fragmentKey', () => {
  it('is the ` $fragments` marker key, leading space included (D2)', () => {
    expect(fragmentKey).toBe(' $fragments');
    expect(fragmentKey).toHaveLength(' $fragments'.length);
    expect(fragmentKey.startsWith(' ')).toBe(true);
    expect(fragmentKey).not.toBe('$fragments');
    expect(fragmentKey).not.toBe('$fragments ');
  });

  it('is the key a masked read writes the references under', () => {
    const marker: FragmentMarker = {
      loading: false,
      values: { SpriteInfo: reference },
    };
    const parent: Record<string, FragmentMarker> = { [fragmentKey]: marker };

    expect(Object.keys(parent)).toEqual([' $fragments']);
    expect(parent[fragmentKey]).toBe(marker);
    expect(parent[' $fragments']?.values['SpriteInfo']).toBe(reference);
  });
});

describe('isFragmentRef', () => {
  it('accepts a `{ parent, variables }` payload', () => {
    expect(isFragmentRef(reference)).toBe(true);
    expect(isFragmentRef({ parent: '_ROOT_', variables: {} })).toBe(true);
  });

  it('rejects everything that is not one', () => {
    for (const value of NOT_A_REFERENCE) {
      expect(isFragmentRef(value)).toBe(false);
    }
  });

  it('never throws', () => {
    expect(() => {
      for (const value of NOT_A_REFERENCE) {
        isFragmentRef(value);
      }
    }).not.toThrow();
  });
});
