<script setup lang="ts">
/**
 * The evolution chain, as the three slots the original's right panel shows: a roman numeral over a
 * framed sprite slot, with the form's name on an LCD strip. A chain shorter than three forms pads
 * with `SpeciesPreviewPlaceholder`, so the row is always three slots wide and never reflows between
 * species.
 *
 * The chain arrives through an `@defer(label: "evolutionChain")` patch, so it is rendered inside a
 * `Deferred` boundary: until the patch lands the slots are skeletons, and a failed patch says so
 * instead of inventing an empty chain.
 *
 * The fallback is a **row of three**, in the same flex row the loaded chain uses. It used to be a
 * plain block, so the three skeleton slots stacked vertically: the chain's placeholder state was
 * 326px tall against the loaded chain's 132px, and when the patch landed everything below it moved
 * up by 194px — the layout shift a list → detail navigation recorded.
 *
 * ## A move between species never shows an empty chain
 *
 * The chain is a fragment read, so on a species → species move the boxes wait for the new species'
 * patch while the reader is looking at them. Two rules keep them painted throughout:
 *
 * - the slots **reserve their boxes** in every state (the placeholder is the loaded slot's own box),
 *   so the chain's geometry never depends on whether its data has landed;
 * - the previous species' forms stay painted in those boxes until the new chain's sprites are
 *   **decoded** ({@link decodeSprite}, the app's preloader), and only then does the boundary swap to
 *   the new forms. The swap is what unmounts the placeholders and mounts the real entries, so gating
 *   it on the bitmaps means the entries paint in the frame they mount rather than fading in over an
 *   empty plate. A cold load has no previous chain to keep and shows the skeletons it always did.
 *
 * The species screen warms the chain it is opening and the chains of its two neighbours
 * (`src/prefetch.ts`), so on the reader's own moves the gate is already satisfied and no stale form is
 * ever on screen.
 */
import { computed, shallowRef, watch } from 'vue';

import { Deferred, isPending, type DeferredSource } from '@flamme/vue';

import { decodedSprite, decodeSprite } from '../sprite-preload.js';
import { useSpriteUrl } from '../sprite-url.js';
import { EVOLUTION_SLOTS, type EvolutionForm, type InfoSpecies } from '../species-types.js';
import SpeciesPreview from './SpeciesPreview.vue';
import SpeciesPreviewPlaceholder from './SpeciesPreviewPlaceholder.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  /**
   * The page's query handle (or any `{ deferred, hasNext }` source): the boundary reads its
   * `@defer(label: "evolutionChain")` state.
   */
  readonly result: DeferredSource;
}>();

/** One rendered slot: the form it paints (or `null` for an empty box) and where it came from. */
interface Slot {
  readonly index: number;
  readonly form: EvolutionForm | null;
  /** `true` when this slot is painting the **previous** species' form, which is not a link. */
  readonly stale: boolean;
}

/**
 * The chain this species answered with, padded to `EVOLUTION_SLOTS`; a slot with no **form** in it is
 * `null`.
 *
 * The field is optional until the deferred patch lands, and a `@loading(count: 3)` document pre-fills
 * it with three **loading frames** in the meantime: those are the shape of the answer that is coming,
 * not forms, and a chain of them is not a chain to render, to warm or to swap to. They are filtered
 * out here, so a species whose chain is still in flight has the same three empty slots a species with
 * no chain has, and the previous species' forms stay painted in them.
 */
const forms = computed<readonly (EvolutionForm | null)[]>(() =>
  Array.from({ length: EVOLUTION_SLOTS }, (_, index) => {
    const form: EvolutionForm | undefined = props.species?.evolution_chain?.[index];
    return form === undefined || isPending(form) ? null : form;
  }),
);

/** `true` when the species on screen has answered its chain (as opposed to still deferring it). */
const complete = computed(() => forms.value.some((form) => form !== null));

/** The forms the boxes paint, and whether they are the previous species'. */
const shown = shallowRef<{ readonly forms: readonly (EvolutionForm | null)[]; readonly stale: boolean }>(
  { forms: [], stale: true },
);

/** The three slots the template renders, in order. */
const slots = computed<readonly Slot[]>(() =>
  Array.from({ length: EVOLUTION_SLOTS }, (_, index) => {
    const form = shown.value.forms[index] ?? null;
    return { index, form, stale: shown.value.stale && form !== null };
  }),
);

const spriteUrl = useSpriteUrl();

/** How many species changes have asked for a decode: a slower answer must not own the boxes. */
let generation = 0;

/**
 * The swap to the new chain, gated on its bitmaps.
 *
 * A chain whose sprites are all in the registry's decoded LRU (the reader's own moves: the screen
 * warmed them, `src/prefetch.ts`) swaps in the tick the patch lands. A chain that still has to be
 * fetched keeps the previous forms painted until the decode resolves, which is what makes the boxes
 * never empty: the previous forms are read from the cache, so painting them costs no request.
 */
watch(
  [forms, complete],
  ([next, ready]) => {
    generation += 1;
    const token = generation;
    if (!ready) {
      // the patch has not landed (or a new species has just cleared it): the boxes keep painting
      shown.value = { forms: shown.value.forms, stale: true };
      return;
    }
    const urls = next.flatMap((form) => {
      const url = form === null ? null : spriteUrl(form[' $fragments'].SpriteInfo);
      return url === null ? [] : [url];
    });
    // `every` over an empty list is true, which is right: a chain with no sprite URL to wait for is
    // one there is nothing to hold the boxes for
    if (urls.every((url) => decodedSprite(url))) {
      shown.value = { forms: next, stale: false };
      return;
    }
    shown.value = { forms: shown.value.forms, stale: true };
    void Promise.all(urls.map((url) => decodeSprite(url))).then(() => {
      if (token === generation) {
        shown.value = { forms: next, stale: false };
      }
      return true;
    });
  },
  { immediate: true },
);
</script>

<template>
  <div class="evolution" data-testid="evolution-chain">
    <Deferred :result="props.result" label="evolutionChain">
      <template #default>
        <template v-for="slot in slots" :key="slot.index">
          <SpeciesPreview v-if="slot.form && !slot.stale" :species="slot.form" :number="slot.index + 1" />
          <SpeciesPreviewPlaceholder
            v-else-if="slot.form"
            :number="slot.index + 1"
            :sprite="slot.form"
          />
          <SpeciesPreviewPlaceholder v-else :number="slot.index + 1" />
        </template>
      </template>
      <template #fallback="{ failed }">
        <span v-if="failed" class="warning" data-testid="evolution-chain-failed">
          the evolution chain could not be loaded
        </span>
        <!-- The chain is still in flight. The boxes are the loaded chain's own boxes, and a slot the
             **previous** species filled keeps painting that form's bitmap: a move never shows an
             empty chain. -->
        <div v-else class="evolution-fallback" data-testid="evolution-chain-fallback">
          <template v-for="slot in slots" :key="slot.index">
            <SpeciesPreviewPlaceholder
              v-if="slot.form"
              :number="slot.index + 1"
              :sprite="slot.form"
            />
            <SpeciesPreviewPlaceholder v-else :number="slot.index + 1" />
          </template>
        </div>
      </template>
    </Deferred>
  </div>
</template>

<style scoped>
.evolution {
  display: flex;
  gap: 0.4rem;
  flex: 0 0 auto;
}
.evolution > * {
  flex: 1 1 0;
  min-width: 0;
}
/* The fallback's own row: three slots side by side, exactly like the loaded chain. */
.evolution-fallback {
  display: flex;
  gap: 0.4rem;
  width: 100%;
}
.warning {
  color: var(--shell-deep);
  font-family: var(--readout);
  font-size: 1.2rem;
}
</style>
