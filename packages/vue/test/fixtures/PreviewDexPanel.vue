<script setup lang="ts">
import { computed, onUpdated } from 'vue';

import { useFragment } from '../../src/index.js';
import { SpeciesPreview } from '../fakes/artifacts.js';
import type { SpeciesPreview$key } from '../fakes/artifacts.js';

/**
 * Same fragment as {@link PreviewPanel}, but renders a `computed` selector instead of a field the
 * snapshot carries directly. That is the second line of the granularity contract (§6.5 rule 5): a
 * notification rebuilds the snapshot and the selector re-evaluates, but the component re-renders
 * only when the selector's *output* fails `Object.is`.
 */
const props = defineProps<{
  /** The parent's masked species object. */
  species: SpeciesPreview$key | null;
  /** The render counter the test owns. */
  counter: { count: number };
}>();

const { data } = useFragment(() => props.species, SpeciesPreview);

const pokedexNumber = computed(() => {
  const value = data.value?.pokedexNumber;
  return typeof value === 'number' ? String(value) : '-';
});

onUpdated(() => {
  props.counter.count += 1;
});
</script>

<template>
  <span data-testid="preview-dex">{{ pokedexNumber }}</span>
</template>
