<script setup lang="ts">
/**
 * Flamme's hybrid multi-plane + WebGPU/WebGL2 `LivingPlate` hero visual for the docs landing page.
 *
 * Renders the immediate responsive `<picture>` during SSR/prerender and progressively enhances on
 * the client with multi-plane RGBA parallax and hardware-GPU solar radiance shaders while skipping
 * motion and GPU downloads under `prefers-reduced-motion: reduce`.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';

import { mountPlate } from '../../../../brand/hero/src/living-plate.ts';

const plateEl = ref<HTMLElement | null>(null);
let controller: AbortController | null = null;

onMounted(() => {
  if (plateEl.value === null) return;
  controller = new AbortController();
  mountPlate(plateEl.value, controller.signal, {
    cleanAvif: '/hero/clean.avif',
    cleanWebp: '/hero/clean.webp',
    data: '/hero/data.webp',
  });
});

onBeforeUnmount(() => {
  controller?.abort();
  controller = null;
});
</script>

<template>
  <figure class="living-plate-stage" data-testid="living-plate-hero">
    <div ref="plateEl" class="plate" data-plate>
      <picture>
        <source
          type="image/avif"
          media="(max-width: 960px)"
          srcset="/hero/phone-840.avif 840w, /hero/phone.avif 1560w, /hero/phone@2x.avif 3120w"
          sizes="100vw"
          data-phone
        />
        <source
          type="image/avif"
          srcset="/hero/plate.avif 2400w, /hero/plate@2x.avif 4800w"
          sizes="100vw"
        />
        <img
          class="plate-still"
          src="/hero/plate.webp"
          srcset="/hero/plate.webp 2400w, /hero/plate@2x.webp 4800w"
          sizes="100vw"
          width="2400"
          height="1028"
          alt="Flamme: an incandescent miniature Sun cradled in split obsidian orbital rings and sweeping iridescent dichroic crystal blades inside a futuristic carbon-and-champagne orbital sanctuary above a golden planetary horizon."
          fetchpriority="high"
        />
      </picture>
      <canvas class="plate-canvas" aria-hidden="true"></canvas>
      <img
        class="plane-mid"
        data-plane="mid"
        src="/hero/z-mid.webp"
        alt=""
        aria-hidden="true"
        width="2400"
        height="1028"
      />
      <img
        class="plane-near"
        data-plane="near"
        src="/hero/z-near.webp"
        alt=""
        aria-hidden="true"
        width="2400"
        height="1028"
      />
    </div>
  </figure>
</template>

<style scoped>
.living-plate-stage {
  position: absolute;
  inset: 0 0 auto;
  margin: 0;
  height: var(--art-height);
  overflow: hidden;
  mask-image: linear-gradient(
    black 0 51%,
    rgb(0 0 0/0.87) 62%,
    rgb(0 0 0/0.28) 81%,
    transparent 100%
  );
}
.plate {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #0a0b10;
}
.plate-still,
.plate-canvas,
.plane-mid,
.plane-near {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.plate-still,
.plane-mid,
.plane-near {
  object-fit: cover;
  object-position: 50% 50%;
}
.plate-still {
  z-index: 1;
}
.plate-canvas {
  z-index: 2;
  opacity: 0;
  transition: opacity 1.1s ease;
}
.plate.is-live .plate-canvas {
  opacity: 1;
}
.plane-mid {
  z-index: 3;
  pointer-events: none;
  will-change: transform;
}
.plane-near {
  z-index: 4;
  pointer-events: none;
  transform: scale(1.06);
  will-change: transform;
}
@media (max-width: 960px) {
  .plane-near {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .plane-mid,
  .plane-near {
    transform: none;
    will-change: auto;
  }
}
</style>
