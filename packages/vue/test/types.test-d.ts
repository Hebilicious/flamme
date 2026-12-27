/**
 * Behaviour 5 and the public type surface, checked by `vue-tsc` (the vitest `vue` project's
 * `typecheck.checker` and `moon run vue:typecheck` both run it over `test/**`).
 *
 * The handoff proof itself lives in `fixtures/TypeHandoffParent.vue` /
 * `fixtures/TypeHandoffChild.vue`: the parent passes the field's loaded-or-frame union to a child
 * whose prop is `SpriteInfo$key`, and the negative control is the `@ts-expect-error` there and below.
 */
import { mount } from '@vue/test-utils';
import { expect, expectTypeOf, test } from 'vitest';
import type { ComputedRef, PropType, ShallowRef } from 'vue';

import {
  isLoaded,
  isPending,
  useFragment,
  useMutation,
  useQuery,
  useSubscription,
  type Artifact,
  type FragmentHandle,
  type LoadingType,
  type MutationHandle,
  type PageInfo,
  type QueryHandle,
  type SubscriptionHandle,
  type ThenableFragmentHandle,
  type Variables,
} from '../src/index.js';
import {
  Info,
  SpeciesFavoriteToggled,
  SpeciesPreview,
  SpriteInfo,
  ToggleFavorite,
} from './fakes/artifacts.js';
import type {
  Info$result,
  LoadedSpecies,
  LoadingSpecies,
  SpeciesFavoriteToggled$result,
  SpeciesPreview$data,
  SpeciesPreview$key,
  SpriteInfo$data,
  SpriteInfo$key,
  ToggleFavorite$result,
} from './fakes/artifacts.js';
import { SpriteInfoProp } from './fakes/props.js';
import PropsHandoffChild from './fixtures/PropsHandoffChild.vue';
import TypeHandoffChild from './fixtures/TypeHandoffChild.vue';

test('the frame and the loaded branch are both `$key`s, a raw object is not', () => {
  expectTypeOf<LoadingSpecies>().toExtend<SpriteInfo$key>();
  expectTypeOf<LoadedSpecies>().toExtend<SpriteInfo$key>();
  expectTypeOf<LoadingSpecies>().not.toExtend<{ readonly ' $loadingFrame'?: undefined }>();
  expectTypeOf<{ id: number; name: string }>().not.toExtend<SpriteInfo$key>();
  expectTypeOf<Record<string, never>>().not.toExtend<SpriteInfo$key>();
});

test('a raw unmasked object cannot be handed to the fragment component', () => {
  const raw = { id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } };
  // @ts-expect-error the prop is the fragment `$key`, not an unmasked payload
  const wrapper = mount(TypeHandoffChild, { props: { species: raw } });
  expect(wrapper.get('[data-testid="sprite"]').text()).toBe('-');
  wrapper.unmount();
});

test('the generated runtime descriptor is checked by vue-tsc exactly like the type-only form', () => {
  const key: SpriteInfo$key = {
    ' $fragments': { SpriteInfo: { parent: 'Species:1', variables: {} } },
  };
  mount(PropsHandoffChild, { props: { species: key } });
  // @ts-expect-error the descriptor's prop is required and non-null, so `null` is not a `$key`
  mount(PropsHandoffChild, { props: { species: null } });
  const wrongMarker: SpriteInfo$key[' $fragments'] = {
    // @ts-expect-error a marker for another fragment only is not this fragment's `$key`
    NameOnly: { parent: 'Species:1', variables: {} },
  };
  const wrongFragment: SpriteInfo$key = { ' $fragments': wrongMarker };
  mount(PropsHandoffChild, { props: { species: wrongFragment } });
  // @ts-expect-error a raw object with the right field names is not a `$key`
  mount(PropsHandoffChild, { props: { species: { id: 1, name: 'Bulbasaur' } } });

  expectTypeOf(SpriteInfoProp.species.type).toExtend<PropType<SpriteInfo$key>>();
  expectTypeOf<typeof SpriteInfoProp.species.required>().toEqualTypeOf<true>();
  mount(TypeHandoffChild, { props: { species: key } });
});

const narrowLeaf = (value: number | LoadingType): number => (isPending(value) ? 0 : value);
const narrowBranch = (value: LoadedSpecies | LoadingSpecies): number =>
  isLoaded(value) ? value.pokedexNumber : 0;

test('isPending narrows a leaf, isLoaded narrows a branch', () => {
  const leaf = narrowLeaf;
  const branch = narrowBranch;
  expectTypeOf(leaf).returns.toEqualTypeOf<number>();
  expectTypeOf(branch).returns.toEqualTypeOf<number>();
});

test('useQuery returns the §8.3 handle over the artifact’s own data type', () => {
  const handle = useQuery(Info, () => ({ id: 1 }));
  expectTypeOf(handle).toEqualTypeOf<QueryHandle<Info$result>>();
  expectTypeOf(handle.data).toEqualTypeOf<ShallowRef<Info$result | null>>();
  expectTypeOf(handle.fetching).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.partial).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.stale).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(handle.variables).toEqualTypeOf<ShallowRef<Variables | null>>();
  expectTypeOf(handle.pageInfo).toEqualTypeOf<ComputedRef<PageInfo | null> | undefined>();
  expectTypeOf<QueryHandle<Info$result>['loadNextPage']>().returns.toEqualTypeOf<Promise<void>>();
  expectTypeOf<NonNullable<QueryHandle<Info$result>['loadPreviousPage']>>().returns.toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf<QueryHandle<Info$result>['refetch']>().returns.toEqualTypeOf<Promise<void>>();
});

test('useMutation and useSubscription are typed by their artifacts', () => {
  const mutation = useMutation(ToggleFavorite);
  expectTypeOf(mutation).toEqualTypeOf<MutationHandle<ToggleFavorite$result, { id: number }>>();
  expectTypeOf<MutationHandle<ToggleFavorite$result, { id: number }>['mutate']>()
    .parameter(0)
    .toHaveProperty('variables');
  expectTypeOf(mutation.pending).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf(mutation.fetching).toEqualTypeOf<ComputedRef<boolean>>();
  expectTypeOf<
    MutationHandle<ToggleFavorite$result, { id: number }>['mutate']
  >().returns.toEqualTypeOf<Promise<ToggleFavorite$result | null>>();

  const subscription = useSubscription(SpeciesFavoriteToggled, () => ({ id: 1 }));
  expectTypeOf(subscription).toEqualTypeOf<SubscriptionHandle<SpeciesFavoriteToggled$result>>();
  expectTypeOf(subscription.connected).toEqualTypeOf<ShallowRef<boolean>>();
  expectTypeOf<
    SubscriptionHandle<SpeciesFavoriteToggled$result>['close']
  >().returns.toEqualTypeOf<void>();
});

test('useMutation makes options and variables optional for zero-variable and all-optional mutations', () => {
  type ZeroVarArtifact = Artifact<'mutation', { readonly ok: boolean }, Record<string, never>>;
  type OptionalVarArtifact = Artifact<
    'mutation',
    { readonly ok: boolean },
    { readonly tag?: string }
  >;

  const zeroArtifact: ZeroVarArtifact = {
    name: 'Zero',
    kind: 'mutation',
    hash: 'h',
    raw: 'mutation Zero { ok }',
    rootType: 'Mutation',
    selection: { fields: {} },
    stripVariables: [],
    pluginData: {},
  };
  const zero = useMutation(zeroArtifact);
  expectTypeOf(zero.mutate()).toEqualTypeOf<Promise<{ readonly ok: boolean } | null>>();
  expectTypeOf(zero.mutate({ throwOnError: false })).toEqualTypeOf<
    Promise<{ readonly ok: boolean } | null>
  >();
  expectTypeOf(zero.mutate({ variables: {} })).toEqualTypeOf<
    Promise<{ readonly ok: boolean } | null>
  >();
  expectTypeOf(zero.mutateOutcome()).resolves.toHaveProperty('status');
  expectTypeOf(zero.mutateOutcome({ throwOnError: false })).resolves.toHaveProperty('status');

  const optionalArtifact: OptionalVarArtifact = {
    name: 'Optional',
    kind: 'mutation',
    hash: 'h2',
    raw: 'mutation Optional($tag: String) { ok }',
    rootType: 'Mutation',
    selection: { fields: {} },
    stripVariables: [],
    pluginData: {},
  };
  const optional = useMutation(optionalArtifact);
  expectTypeOf(optional.mutate()).toEqualTypeOf<Promise<{ readonly ok: boolean } | null>>();
  expectTypeOf(optional.mutate({ throwOnError: false })).toEqualTypeOf<
    Promise<{ readonly ok: boolean } | null>
  >();
  expectTypeOf(optional.mutate({ variables: { tag: 'a' } })).toEqualTypeOf<
    Promise<{ readonly ok: boolean } | null>
  >();
  expectTypeOf(optional.mutateOutcome()).resolves.toHaveProperty('status');
  // @ts-expect-error wrong variable type is rejected
  void optional.mutate({ variables: { tag: 123 } });

  const required = useMutation(ToggleFavorite);
  // @ts-expect-error required variables cannot omit options
  void required.mutate();
  // @ts-expect-error required variables cannot omit variables property
  void required.mutate({ throwOnError: false });
});

test('useFragment is typed by its artifact, including nested composition', () => {
  const fragment = useFragment(() => null as SpriteInfo$key | null, SpriteInfo);
  expectTypeOf(fragment).toEqualTypeOf<ThenableFragmentHandle<SpriteInfo$data>>();
  expectTypeOf(fragment).toExtend<FragmentHandle<SpriteInfo$data>>();
  expectTypeOf(fragment.data).toEqualTypeOf<ComputedRef<SpriteInfo$data | null>>();
  expectTypeOf(fragment.pending).toEqualTypeOf<ComputedRef<boolean>>();

  const nested = useFragment(() => null as SpeciesPreview$key | null, SpeciesPreview);
  expectTypeOf(nested.data).toEqualTypeOf<ComputedRef<SpeciesPreview$data | null>>();
  expectTypeOf<SpeciesPreview$data>().toExtend<SpriteInfo$key>();
});
