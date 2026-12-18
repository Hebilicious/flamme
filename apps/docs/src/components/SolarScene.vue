<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { mountOptics } from '../observatory.js';

const canvas = ref<HTMLCanvasElement>();
const owner = new AbortController();
const renderer = ref('');
const interactive = ref(false);
onMounted(() => {
  if (canvas.value && typeof IntersectionObserver !== 'undefined')
    mountOptics(canvas.value, false, owner, (name, canOrbit) => {
      renderer.value = name;
      interactive.value = canOrbit;
    });
});
onBeforeUnmount(() => owner.abort());
</script>

<template>
  <figure class="sun">
    <div v-if="!renderer || renderer === 'HTML'" class="eclipse" aria-hidden="true"></div>
    <canvas
      ref="canvas"
      :class="{ interactive }"
      :aria-label="
        interactive
          ? 'A turbulent sun suspended in metallic rings. Drag horizontally to orbit.'
          : 'A turbulent sun suspended in metallic rings.'
      "
    />
    <figcaption v-if="interactive && renderer && renderer !== 'HTML'">
      <svg
        width="23"
        height="15"
        viewBox="0 0 23 15"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="m16 6 3 3 3-3M4 9a8 4 0 1 1 15-1" />
        <circle cx="11" cy="7" r="2" />
      </svg>
      <span>Drag to orbit</span> {{ renderer }}
    </figcaption>
  </figure>
</template>

<style scoped>
.sun {
  position: relative;
  margin: 0;
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: pan-y;
  cursor: auto;
  mask-image:
    linear-gradient(90deg, transparent, #000 20%, #000 96%, transparent),
    linear-gradient(0deg, transparent, #000 12%, #000 91%, transparent);
  mask-composite: intersect;
}
canvas.interactive {
  cursor: grab;
}
canvas.interactive:active {
  cursor: grabbing;
}
canvas:not([data-gpu]) {
  opacity: 0;
}
.eclipse {
  position: absolute;
  width: 44%;
  aspect-ratio: 1;
  border-radius: 50%;
  left: 28%;
  top: 46%;
  transform: translateY(-50%);
  background: radial-gradient(circle at 48% 45%, #fffce2, #ffc643 56%, #ef5f1b 70%);
  box-shadow:
    0 0 28px #ff8e20,
    0 0 100px #ff610970;
}
.eclipse::before,
.eclipse::after {
  content: '';
  position: absolute;
  inset: 26% -35%;
  border: 3px solid var(--metal);
  border-radius: 50%;
  transform: rotate(-25deg);
}
.eclipse::after {
  transform: rotate(55deg);
  border-width: 1px;
}
figcaption {
  position: absolute;
  right: 8%;
  bottom: 4.5%;
  display: flex;
  align-items: center;
  gap: 0.7rem;
  color: var(--text-faint);
  font: 0.65rem var(--mono);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  pointer-events: none;
}
figcaption span {
  padding-right: 0.8rem;
  border-right: 1px solid var(--border-strong);
}
@media (prefers-reduced-motion: reduce) {
  figcaption {
    display: none;
  }
  canvas {
    cursor: auto;
  }
}
@media (max-width: 54rem) {
  figcaption {
    display: none;
  }
  canvas {
    mask-image: linear-gradient(0deg, transparent, #000 13%, #000 90%, transparent);
  }
}
</style>
