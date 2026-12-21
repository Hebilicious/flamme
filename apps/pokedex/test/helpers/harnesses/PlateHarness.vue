<script setup vapor lang="ts">
import { computed } from 'vue';

import Sprite from '../../../src/components/Sprite/Sprite.vue';
import { useSpecies } from '../use-species.js';

const props = withDefaults(defineProps<{ readonly pendingSrc?: string }>(), { pendingSrc: '' });
const species = useSpecies(() => 1);
const pending = computed(() =>
  props.pendingSrc === '' ? null : { src: props.pendingSrc, alt: 'the species before' },
);
</script>

<template>
  <Sprite id="species-sprite" :eager="true" :species="species" :pending="pending" />
</template>
