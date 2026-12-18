<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { mountOptics } from '../observatory.js';

const canvas = ref<HTMLCanvasElement>();
const owner = new AbortController();
onMounted(() => {
  if (canvas.value) mountOptics(canvas.value, false, owner);
});
onBeforeUnmount(() => owner.abort());
</script>

<template>
  <div class="sky" aria-hidden="true"><canvas ref="canvas" /></div>
</template>

<style scoped>
.sky {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(
      ellipse 72% 10% at 18% 22%,
      transparent 97%,
      var(--wash) 97.16%,
      transparent 97.35%
    ),
    radial-gradient(
      ellipse 86% 17% at 90% 58%,
      transparent 96%,
      var(--wash) 96.1%,
      transparent 96.23%
    );
}
canvas {
  display: block;
  position: sticky;
  top: 0;
  width: 100%;
  height: 100vh;
  opacity: 0.8;
}
</style>
