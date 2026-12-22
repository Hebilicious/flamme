<script setup vapor lang="ts">
import { computed } from 'vue';
import { gameMarks } from '../game-marks.js';

const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 16 });
const mark = computed(() => gameMarks[props.name]);
</script>

<template>
  <svg
    v-if="mark"
    class="game-mark"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    :style="{ color: 'var(--game-' + mark[0] + ')' }"
    aria-hidden="true"
    stroke-linejoin="round"
  >
    <path :d="mark[1]" stroke="var(--game-outline)" stroke-width="2" fill="currentColor" />
    <path
      :d="mark[2]"
      fill-rule="evenodd"
      :fill="mark[0] === 'snow' ? 'var(--game-coal)' : 'var(--scene-light)'"
    />
  </svg>
</template>

<style scoped>
.game-mark {
  flex: none;
  vertical-align: middle;
}
</style>
