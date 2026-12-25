<script setup vapor lang="ts">
import { computed } from 'vue';
import { gameNames } from '../game-marks.js';
import GameMark from './GameMark.vue';

const props = defineProps<{
  readonly version: string;
  readonly iconsOnly?: boolean;
  readonly size?: number;
}>();
const games = computed(() => gameNames(props.version));
</script>

<template>
  <span class="editions">
    <span v-for="game in games" :key="game" class="edition" :title="game">
      <GameMark :name="game" :size="size ?? 16" />
      <span :class="{ 'visually-hidden': iconsOnly }">{{ game }}</span>
    </span>
  </span>
</template>

<style scoped>
.editions,
.edition {
  display: inline-flex;
  align-items: center;
  gap: var(--s1);
}
.editions {
  flex-wrap: wrap;
  gap: var(--s1) var(--s2);
}
.edition {
  white-space: nowrap;
  font: 600 0.8125rem/1.25 var(--body);
}
</style>
