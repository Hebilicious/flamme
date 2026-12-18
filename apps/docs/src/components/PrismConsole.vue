<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { mountOptics } from '../observatory.js';

const canvas = ref<HTMLCanvasElement>();
const owner = new AbortController();
const renderer = ref('HTML');
onMounted(() => {
  if (!canvas.value) return;
  mountOptics(canvas.value, true, owner, (backend) => {
    renderer.value = backend;
  });
});
onBeforeUnmount(() => owner.abort());
</script>

<template>
  <div class="glass instrument">
    <slot :renderer="renderer" />
    <canvas ref="canvas" content="drawable" layoutsubtree aria-hidden="true"
      ><div drawable><slot :renderer="renderer" /></div
    ></canvas>
  </div>
</template>

<style scoped>
.glass {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-color: var(--border-strong);
  box-shadow:
    var(--shadow),
    0 0 60px var(--wash);
}
.glass::before,
.glass::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}
.glass::before {
  background: linear-gradient(
    117deg,
    #fff1,
    transparent 27%,
    transparent 50%,
    #ffecc607 50.5%,
    transparent 88%
  );
  box-shadow:
    inset 0 1px #fff3,
    inset 0 -1px #ffb30050;
  border-radius: inherit;
}
.glass::after {
  height: 2px;
  background: var(--beam);
  left: 23%;
  right: 6%;
}
canvas {
  display: block;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  opacity: 0;
}
canvas[data-gpu] {
  opacity: 1;
}
canvas > div {
  width: 100%;
}
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .glass {
      animation: refract linear both;
      animation-timeline: view();
      animation-range: entry 0% entry 30%;
    }
    @keyframes refract {
      from {
        opacity: 0.25;
        filter: blur(2px);
        transform: perspective(75rem) rotateY(-9deg) translateY(3rem);
      }
    }
  }
}
</style>
