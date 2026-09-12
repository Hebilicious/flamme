<script setup lang="ts">
import { onUpdated } from 'vue';

import { useFragment } from '../../src/index.js';
import { SpeciesPreview } from '../fakes/artifacts.js';
import type { SpeciesPreview$key } from '../fakes/artifacts.js';

/**
 * Renders one field of one fragment. `counter.count` is bumped on every re-render, so a test can
 * prove that a write outside this fragment's selection wakes nothing at all.
 */
const props = defineProps<{
  /** The parent's masked species object, or `null` while the parent has no frame for it. */
  species: SpeciesPreview$key | null;
  /** The render counter the test owns. */
  counter: { count: number };
}>();

const { data } = useFragment(() => props.species, SpeciesPreview);

onUpdated(() => {
  props.counter.count += 1;
});
</script>

<template>
  <span data-testid="preview-name">{{ data?.name ?? '-' }}</span>
</template>
