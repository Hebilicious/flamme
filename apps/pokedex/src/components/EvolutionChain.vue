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
 */
import { computed } from 'vue';

import { Deferred, type DeferredSource } from '@flamme/vue';

import { EVOLUTION_SLOTS, type InfoSpecies } from '../species-types.js';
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

/**
 * The chain padded to `EVOLUTION_SLOTS`; a missing form renders as a placeholder. Only the boundary's
 * default slot calls this, so it reads a chain the defer has already delivered — the optional field
 * cannot be `undefined` there, and `?? null` keeps the padding honest if a form is genuinely absent.
 */
const forms = computed(() =>
  Array.from(
    { length: EVOLUTION_SLOTS },
    (_, index) => props.species?.evolution_chain?.[index] ?? null,
  ),
);
</script>

<template>
  <div class="evolution" data-testid="evolution-chain">
    <Deferred :result="props.result" label="evolutionChain">
      <template #default>
        <template v-for="(form, index) in forms" :key="index">
          <SpeciesPreview v-if="form" :species="form" :number="index + 1" />
          <SpeciesPreviewPlaceholder v-else :number="index + 1" />
        </template>
      </template>
      <template #fallback="{ failed }">
        <span v-if="failed" class="warning" data-testid="evolution-chain-failed">
          the evolution chain could not be loaded
        </span>
        <div v-else class="evolution-fallback" data-testid="evolution-chain-fallback">
          <SpeciesPreviewPlaceholder v-for="index in EVOLUTION_SLOTS" :key="index" :number="index" />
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
