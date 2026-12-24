import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createClient,
  createFragmentRef,
  fragmentKey,
  hasFragment,
  isFragmentRef,
  type Artifact,
  type FragmentMarker,
  type FragmentReference,
} from '../src/index.js';
import { markLoadingFrame } from '../src/loading.js';

afterEach(() => {
  vi.restoreAllMocks();
});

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
      hasFragment(
        { [fragmentKey]: { SpriteInfo: reference, SpeciesPreview: reference } },
        'SpriteInfo',
      ),
    ).toBe(true);
  });

  it('accepts a loading frame, which keeps the references it was read with (§7.1)', () => {
    const frame = markLoadingFrame({ name: 'Bulbasaur', [fragmentKey]: { SpriteInfo: reference } });
    expect(hasFragment(frame, 'SpriteInfo')).toBe(true);
  });

  it('rejects a plain object with the right field names and no marker', () => {
    expect(
      hasFragment({ id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } }, 'SpriteInfo'),
    ).toBe(false);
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
    expect(
      hasFragment({ [fragmentKey]: { SpriteInfo: { parent: 'Species:1' } } }, 'SpriteInfo'),
    ).toBe(false);
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: { variables: {} } } }, 'SpriteInfo')).toBe(
      false,
    );
    expect(hasFragment({ [fragmentKey]: { SpriteInfo: 'Species:1' } }, 'SpriteInfo')).toBe(false);
  });

  it('rejects the inlined shape a `@mask_disable` spread produces (documented: no marker is written)', () => {
    const inlined = { id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } };
    expect(hasFragment(inlined, 'SpriteInfo')).toBe(false);
  });

  it('is name-only: a marker entry validates whatever the spread’s `@when` condition says', () => {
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

describe('createFragmentRef', () => {
  const abilityArtifact: Artifact<
    'fragment',
    { readonly description: string },
    unknown,
    { readonly [fragmentKey]: { readonly AbilityDetail: FragmentReference } }
  > = {
    name: 'AbilityDetail',
    kind: 'fragment',
    hash: 'ability-detail-hash',
    raw: 'fragment AbilityDetail on Ability { description }',
    rootType: 'Ability',
    selection: {
      fields: {
        description: { type: 'String', modifiers: 'String!', keyRaw: 'description', visible: true },
      },
    },
    stripVariables: [],
    pluginData: {},
  };

  it('builds a typed masked key for scalar, numeric, and explicitly ordered composite keys', () => {
    const scalarRef = createFragmentRef(abilityArtifact, 'overgrow');
    expect(hasFragment(scalarRef, 'AbilityDetail')).toBe(true);
    expect(scalarRef[fragmentKey].AbilityDetail).toEqual({
      parent: 'Ability:overgrow',
      variables: {},
    });

    const numericRef = createFragmentRef(abilityArtifact, 25, { locale: 'fr' });
    expect(numericRef[fragmentKey].AbilityDetail).toEqual({
      parent: 'Ability:25',
      variables: { locale: 'fr' },
    });

    const compositeRef = createFragmentRef(abilityArtifact, ['flamme', 'core']);
    expect(compositeRef[fragmentKey].AbilityDetail).toEqual({
      parent: 'Ability:flamme__core',
      variables: {},
    });

    const reversedRef = createFragmentRef(abilityArtifact, ['core', 'flamme']);
    expect(reversedRef[fragmentKey].AbilityDetail).toEqual({
      parent: 'Ability:core__flamme',
      variables: {},
    });

    expect(() => createFragmentRef(abilityArtifact, [])).toThrow(/at least one key value/);
  });

  it('silently returns empty result for excluded @skip/@include fragment spreads without FLM4002 warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = createClient({
      keys: { Ability: ['slug'] },
      fetch: async () => ({ data: {} }),
    });
    const conditionalArtifact: Artifact<
      'fragment',
      { readonly description: string },
      unknown,
      { readonly [fragmentKey]: { readonly AbilityDetail: FragmentReference | undefined } }
    > = abilityArtifact;
    const excluded = { [fragmentKey]: { AbilityDetail: undefined } };

    const result = client.readFragment(conditionalArtifact, excluded);
    expect(result.data).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('works directly with client.readFragment and client.fetchMissingFields', async () => {
    const refetchArtifact: Artifact<'query'> = {
      name: 'AbilityDetail_Refetch_Query',
      kind: 'query',
      hash: 'ability-refetch-hash',
      raw: 'query AbilityDetail_Refetch_Query($slug: String!) { ability(slug: $slug) { slug description } }',
      rootType: 'Query',
      input: { fields: { slug: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
      refetchTarget: {
        field: 'ability',
        keyField: 'slug',
        argName: 'slug',
        argType: 'String!',
        targetType: 'Ability',
        inlineFragment: false,
      },
      selection: {
        fields: {
          ability: {
            type: 'Ability',
            modifiers: 'Ability',
            keyRaw: 'ability(slug: $slug)',
            visible: true,
            selection: {
              fields: {
                slug: { type: 'String', modifiers: 'String!', keyRaw: 'slug', visible: true },
                description: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'description',
                  visible: true,
                },
              },
            },
          },
        },
      },
      stripVariables: [],
      pluginData: {},
    };
    const artifactWithRefetch = { ...abilityArtifact, refetchArtifact };
    const client = createClient({
      keys: { Ability: ['slug'] },
      fetch: async () => ({
        data: {
          ability: { __typename: 'Ability', slug: 'overgrow', description: 'Boosts Grass moves.' },
        },
      }),
    });

    const ref = createFragmentRef(artifactWithRefetch, 'overgrow');
    expect(client.readFragment(artifactWithRefetch, ref).partial).toBe(true);

    await client.fetchMissingFields(artifactWithRefetch, ref);
    const loaded = client.readFragment(artifactWithRefetch, ref);
    expect(loaded.partial).toBe(false);
    expect(loaded.data).toEqual({ description: 'Boosts Grass moves.' });
  });
});
