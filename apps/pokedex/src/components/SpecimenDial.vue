<script setup vapor lang="ts">
defineProps<{ readonly id: number }>();
</script>

<template>
  <div class="specimen-dial" aria-hidden="true">
    <svg viewBox="0 0 240 240" fill="none" stroke="currentColor">
      <circle cx="120" cy="120" r="112" stroke-dasharray="1 4.864" stroke-width="5" />
      <circle
        cx="120"
        cy="120"
        r="104"
        stroke-dasharray="136 27.36"
        transform="rotate(8 120 120)"
      />
      <circle cx="120" cy="120" r="87" opacity=".65" />
      <path d="M120 3v19m0 196v19M3 120h19m196 0h19" stroke-width="3" />
    </svg>
    <img :src="'/sprites/' + id + '.png'" width="96" height="96" alt="" />
  </div>
</template>

<style scoped>
.specimen-dial {
  position: relative;
  color: var(--accent-ink);
  width: 100%;
  aspect-ratio: 1;
  margin: auto;
  background: radial-gradient(
    circle closest-side,
    var(--scene-paper),
    var(--aura) 70%,
    transparent 71%
  );
}
svg,
img {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 100%;
  height: auto;
}
svg {
  opacity: 0.58;
}
img {
  image-rendering: pixelated;
  filter: drop-shadow(0 5px 2px #18112442);
}
</style>
