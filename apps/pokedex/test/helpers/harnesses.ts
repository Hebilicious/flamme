/**
 * Small query-backed harnesses for the fragment-consuming components.
 *
 * A fragment component cannot be mounted with a hand-written prop: its prop is the generated `$key`
 * brand, and only a real masked read carries one. Each harness therefore issues the same document the
 * app issues and hands the resulting masked object to the component under test, which is exactly the
 * parent/child handoff the app performs.
 */
import { computed, defineComponent, h, ref, type ComputedRef } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import { isLoaded, useQuery } from '@flamme/vue';
import { Favorites, Info } from '$flamme';

import { newestGeneration } from '../../shared/learnset.js';
import EvolutionChain from '../../src/components/EvolutionChain.vue';
import { selectedGeneration } from '../../src/generation-filter.js';
import FavoritePreview from '../../src/components/FavoritePreview.vue';
import MoveBrowser from '../../src/components/MoveBrowser.vue';
import MoveDisplay from '../../src/components/MoveDisplay.vue';
import SpeciesPanel from '../../src/components/SpeciesPanel.vue';
import SpeciesPreview from '../../src/components/SpeciesPreview.vue';
import Sprite from '../../src/components/Sprite.vue';
import type { Info$result } from '$flamme';

import type { EvolutionForm, InfoSpecies, MoveEntry } from '../../src/species-types.js';

/** The loaded `Info.species` of a harness's query, or `null` while it is a loading frame. */
export function useSpecies(getId: () => number): ComputedRef<InfoSpecies | null> {
  const { data } = useQuery(Info, () => ({ id: getId() }));
  return computed<InfoSpecies | null>(() => {
    const value = data.value?.species ?? null;
    return value !== null && isLoaded(value) ? value : null;
  });
}

/** Mounts `Sprite` with the masked species object. */
export const SpriteHarness = defineComponent({
  name: 'SpriteHarness',
  props: { id: { type: Number, required: true } },
  setup(props) {
    const species = useSpecies(() => props.id);
    return () => h(Sprite, { id: 'species-sprite', species: species.value });
  },
});

/** Mounts `SpeciesPreview` with the first evolution-chain entry. */
export const SpeciesPreviewHarness = defineComponent({
  name: 'SpeciesPreviewHarness',
  props: { id: { type: Number, required: true } },
  setup(props) {
    const species = useSpecies(() => props.id);
    // The chain is deferred (`@defer(label: "evolutionChain")`), so the generated field is optional;
    // this harness reads a species that already has it.
    const form = computed<EvolutionForm | null>(
      () => species.value?.evolution_chain?.[0] ?? null,
    );
    return () =>
      form.value === null
        ? h('div', { 'data-testid': 'no-form' })
        : h(SpeciesPreview, { species: form.value, number: 1 });
  },
});

/** Mounts `FavoritePreview` with the first favourites-list entry. */
export const FavoritePreviewHarness = defineComponent({
  name: 'FavoritePreviewHarness',
  setup() {
    const { data } = useQuery(Favorites);
    // A bare list loading frame is a `LoadingType`, not an array, so the harness narrows like the
    // component does before indexing the list.
    const favorite = computed(() => {
      const list = data.value?.favorites;
      return Array.isArray(list) ? (list[0] ?? null) : null;
    });
    return () =>
      favorite.value === null
        ? h('div', { 'data-testid': 'no-favorite' })
        : h(FavoritePreview, { species: favorite.value });
  },
});

/** Mounts `MoveDisplay` with the first edge's move node. */
export const MoveDisplayHarness = defineComponent({
  name: 'MoveDisplayHarness',
  setup() {
    const species = useSpecies(() => 1);
    const move = computed<MoveEntry | null>(() => species.value?.moves.edges[0]?.node ?? null);
    return () =>
      move.value === null
        ? h('div', { 'data-testid': 'pending-move' })
        : h(MoveDisplay, { move: move.value });
  },
});

/** Mounts `SpeciesPanel` with the query's species; the favourite machine's props are injectable. */
export const SpeciesPanelHarness = defineComponent({
  name: 'SpeciesPanelHarness',
  props: {
    id: { type: Number, required: true },
    /** The machine's `writing` state: the star disables itself while a write is on the wire. */
    favoriteBusy: { type: Boolean, default: false },
    /** The value the machine renders (`src/favorite-machine.ts`). */
    favorite: { type: Boolean, default: false },
  },
  setup(props) {
    const species = useSpecies(() => props.id);
    return () =>
      h(SpeciesPanel, {
        species: species.value,
        loading: species.value === null,
        favorite: props.favorite,
        favoriteBusy: props.favoriteBusy,
      });
  },
});

/**
 * Mounts the evolution chain with the query's species and the boundary state the page passes.
 *
 * The harness has no `Info` handle of its own: the mock transport answers in one part, so the page's
 * store would report every `@defer` label as `ready`. `deferred` is that state, and a test can set it
 * to `pending` to observe the skeletons.
 */
export const EvolutionChainHarness = defineComponent({
  name: 'EvolutionChainHarness',
  props: {
    id: { type: Number, required: true },
    /** `true` while the chain's patch has not landed. */
    pending: { type: Boolean, default: false },
    /** `false` (the default) is a stream that ended before the patch: the boundary reports `failed`. */
    hasNext: { type: Boolean, default: false },
  },
  setup(props) {
    const species = useSpecies(() => props.id);
    return () =>
      h(EvolutionChain, {
        species: species.value,
        result: {
          deferred: { evolutionChain: props.pending ? ('pending' as const) : ('ready' as const) },
          hasNext: props.hasNext,
        },
      });
  },
});

/**
 * Mounts `MoveBrowser` the way the species page does: the query's species, the whole learnset it
 * read, and a **local** index the arrows move.
 *
 * That is the component's contract now. It used to be handed the connection handle's paging flags and
 * call `loadNextPage`, which made every press a request; the harness holds the index itself exactly as
 * `src/pages/[[id]].vue` does.
 */
export const MoveBrowserHarness = defineComponent({
  name: 'MoveBrowserHarness',
  props: { id: { type: Number, required: true } },
  setup(props) {
    const handle = useQuery(Info, () => ({ id: props.id }));
    const species = computed<InfoSpecies | null>(() => {
      const value = handle.data.value?.species ?? null;
      return value !== null && isLoaded(value) ? value : null;
    });
    // The page's own rule, mirrored: the chips' generation, or the newest the species appears in.
    const learnset = computed(() =>
      (species.value?.moves.edges ?? []).flatMap((edge) => (edge.node === null ? [] : [edge.node])),
    );
    const generation = computed(
      () => selectedGeneration.value ?? newestGeneration(learnset.value),
    );
    const moves = computed(() =>
      learnset.value.filter((entry) => entry.generation === generation.value),
    );
    const index = ref(0);
    return () =>
      h(MoveBrowser, {
        id: props.id,
        move: moves.value[index.value] ?? null,
        position: Math.min(index.value + 1, Math.max(1, moves.value.length)),
        total: moves.value.length,
        loading: species.value === null && handle.fetching.value,
        onNext: () => {
          index.value = Math.min(index.value + 1, Math.max(0, moves.value.length - 1));
        },
        onPrevious: () => {
          index.value = Math.max(0, index.value - 1);
        },
      });
  },
});

/**
 * Renders the route's `Info` handle field by field, so a test can assert the whole `useQuery`
 * surface (data, fetching, partial, stale, pageInfo, refetch, paging) is what `useRouteQuery`
 * returns — and that the loader's own failed read arrives in `errors`.
 *
 * `rq-loader-errors` is the loader's failure on its own, which is what makes the merge observable
 * even when the store's own read reports the same document's error too.
 */
export const RouteQueryHarness = defineComponent({
  name: 'RouteQueryHarness',
  props: { fetchOnMount: { type: Boolean, default: true } },
  setup(props) {
    // the harness stands in for the page component, so it names that record's document
    const handle = usePageQuery<Info$result>({ fetchOnMount: props.fetchOnMount });
    const messages = computed(() => (handle.errors.value ?? []).map((error) => error.message));
    /** The loaded name, or `none`: a loading frame is not a name. */
    const name = computed(() => {
      const value = handle.data.value?.species?.name;
      return typeof value === 'string' ? value : 'none';
    });
    return () =>
      h('div', { 'data-testid': 'route-query' }, [
        h('span', { 'data-testid': 'rq-name' }, name.value),
        h('span', { 'data-testid': 'rq-fetching' }, String(handle.fetching.value)),
        h('span', { 'data-testid': 'rq-partial' }, String(handle.partial.value)),
        h('span', { 'data-testid': 'rq-stale' }, String(handle.stale.value)),
        h('span', { 'data-testid': 'rq-errors' }, messages.value.join('|')),
        h(
          'span',
          { 'data-testid': 'rq-loader-errors' },
          (handle.loaderError.value?.errors ?? []).map((error) => error.message).join('|'),
        ),
        h('span', { 'data-testid': 'rq-next' }, String(handle.pageInfo?.value?.hasNextPage ?? 'none')),
        h('span', { 'data-testid': 'rq-source' }, handle.source.value ?? 'none'),
        h(
          'button',
          {
            'data-testid': 'rq-refetch',
            onClick: () => {
              void handle.refetch();
            },
          },
          'refetch',
        ),
      ]);
  },
});
