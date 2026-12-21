<script setup vapor lang="ts">
import Sprite from '../../../src/components/Sprite/Sprite.vue';
import { useSpecies } from '../use-species.js';

const props = defineProps<{ readonly id: number }>();
const species = useSpecies(() => props.id);
</script>

<template>
  <Sprite id="species-sprite" :species="species" />
</template>
