<script setup lang="ts">
import { useFragment } from '../../src/index.js';
import { SpeciesPreview } from '../fakes/artifacts.js';
import type { SpeciesPreview$key } from '../fakes/artifacts.js';
import SpriteLeaf from './SpriteLeaf.vue';

/**
 * Fragment composition: the parent's own fragment read carries the ` $fragments` marker for the
 * fragment *it* spread, so the nested component reads one level down from `data` directly. The
 * handoff typechecks because `SpeciesPreview$data` carries `{ SpriteInfo: FragmentRef }`.
 */
const props = defineProps<{ species: SpeciesPreview$key | null }>();

const { data, pending } = useFragment(() => props.species, SpeciesPreview);

defineExpose({ data, pending });
</script>

<template>
  <span data-testid="preview">{{ data?.name ?? '-' }}</span>
  <SpriteLeaf :sprite="data" />
</template>
