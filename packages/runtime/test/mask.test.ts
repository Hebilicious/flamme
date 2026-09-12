import { describe, expect, it } from 'vitest';

import { fragmentKey, hasFragment, isFragmentRef, markLoadingFrame } from '../src/index.js';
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

  it('is the key a masked read writes the references under, flat (D3)', () => {
    const marker: FragmentMarker = { SpriteInfo: reference };
    const parent: Record<string, FragmentMarker> = { [fragmentKey]: marker };

    expect(Object.keys(parent)).toEqual([' $fragments']);
    expect(parent[fragmentKey]).toBe(marker);
    expect(parent[' $fragments']?.['SpriteInfo']).toBe(reference);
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

describe('hasFragment', () => {
  const masked: Record<string, unknown> = { [fragmentKey]: { SpriteInfo: reference } };

  it('accepts a value whose marker holds this fragment’s reference', () => {
    expect(hasFragment(masked, 'SpriteInfo')).toBe(true);
    expect(
      hasFragment({ [fragmentKey]: { SpriteInfo: reference, SpeciesPreview: reference } }, 'SpriteInfo'),
    ).toBe(true);
  });

  it('accepts a loading frame, which keeps the references it was read with (§7.1)', () => {
    const frame = markLoadingFrame({ name: 'Bulbasaur', [fragmentKey]: { SpriteInfo: reference } });
    expect(hasFragment(frame, 'SpriteInfo')).toBe(true);
  });

  it('rejects a plain object with the right field names and no marker', () => {
    expect(hasFragment({ id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } }, 'SpriteInfo')).toBe(false);
  });

  it('rejects null, primitives, an array and a missing or non-object marker', () => {
    const values: readonly unknown[] = [
      null,
      undefined,
      0,
      'SpriteInfo',
      true,
      [],
      {},
      { [fragmentKey]: null },
      { [fragmentKey]: [] },
      { [fragmentKey]: 'SpriteInfo' },
    ];
    for (const value of values) {
      expect(hasFragment(value, 'SpriteInfo')).toBe(false);
    }
  });

  it('rejects a marker for a different fragment only (the wrong-fragment handoff)', () => {
    const other = { [fragmentKey]: { NameOnly: reference } };
    expect(hasFragment(other, 'SpriteInfo')).toBe(false);
    expect(hasFragment(other, 'NameOnly')).toBe(true);
  });

  it('rejects a marker entry that is not a `{ parent, variables }` reference', () => {
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: {} } }, 'SpriteInfo')).toBe(false);
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: { parent: 'Species:1' } } }, 'SpriteInfo')).toBe(false);
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: { variables: {} } } }, 'SpriteInfo')).toBe(false);
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: 'Species:1' } }, 'SpriteInfo')).toBe(false);
  });

  it('rejects the inlined shape a `@mask_disable` spread produces (documented: no marker is written)', () => {
    const inlined = { id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } };
    expect(hasFragment(inlined, 'SpriteInfo')).toBe(false);
  });

  it('is name-only: a marker entry validates whatever the spread’s `@when` condition says', () => {
    // `@when`/`@when_not` drops the spread's *fields*, never its reference, so the marker is there
    // either way and the fragment's own `$key` type requires it either way (§7.12, `cache/read.ts`).
    const conditionallySpread = { [fragmentKey]: { SpriteInfo: reference } };
    expect(hasFragment(conditionallySpread, 'SpriteInfo')).toBe(true);
  });

  it('never throws', () => {
    expect(() => {
      for (const value of NOT_A_REFERENCE) {
        hasFragment(value, 'SpriteInfo');
      }
    }).not.toThrow();
  });
});
