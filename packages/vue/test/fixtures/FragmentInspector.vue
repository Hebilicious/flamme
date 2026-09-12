<script setup lang="ts">
import { useFragment } from '../../src/index.js';
import { SpeciesPreview } from '../fakes/artifacts.js';
import type { SpeciesPreview$key } from '../fakes/artifacts.js';

/**
 * Inspects a fragment handle: the test asserts on `data` and `pending` directly, and on the fact that
 * the masked data does not carry the fields of the fragments this component did not spread.
 */
const props = defineProps<{ species: SpeciesPreview$key | null }>();

const { data, pending } = useFragment(() => props.species, SpeciesPreview);

// exposed as functions: `wrapper.vm` unwraps refs, so a raw ref would be unreadable from a test
defineExpose({ snapshot: () => data.value, isPending: () => pending.value });
</script>

<template>
  <span data-testid="name">{{ data?.name ?? '-' }}</span>
  <span data-testid="dex">{{ data?.pokedexNumber ?? '-' }}</span>
  <span data-testid="pending">{{ String(pending) }}</span>
</template>
