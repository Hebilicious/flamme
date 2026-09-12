<script setup lang="ts">
import FragmentInspector from './FragmentInspector.vue';
import type { SpeciesPreview$key } from '../fakes/artifacts.js';

/** Hands a fragment reference to the inspector so a test can remove the subtree while the app lives. */
defineProps<{ species: SpeciesPreview$key | null }>();
</script>

<template>
  <FragmentInspector v-if="species" :species="species" />
</template>
