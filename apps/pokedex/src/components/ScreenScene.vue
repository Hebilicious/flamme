<script setup vapor lang="ts">
import HabitatLandscape from './HabitatLandscape.vue';

defineProps<{ readonly habitat?: string | null }>();
</script>

<template>
  <div class="screen-scene">
    <div class="horizon" aria-hidden="true">
      <HabitatLandscape :habitat="habitat ?? null" />
    </div>
    <div class="scene-view"><slot /></div>
  </div>
</template>

<style scoped>
.screen-scene {
  --paper: color-mix(in srgb, var(--scene-paper) var(--scene-cover), var(--type-color));
  --glass-face: color-mix(in srgb, var(--paper) 89%, transparent);
  position: relative;
  isolation: isolate;
  border-radius: 18px;
  background: var(--paper);
  min-width: 0;
  box-shadow: var(--lift);
  display: flex;
}
.scene-view {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  container: scene / inline-size;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  overflow-anchor: none;
  border-radius: inherit;
}
.scene-view > :slotted([tabindex='-1']:focus-visible) {
  outline: none;
  box-shadow: none;
}
.horizon,
.horizon::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.horizon {
  z-index: -1;
  overflow: clip;
  background:
    repeating-linear-gradient(0deg, #fff1 0 1px, transparent 1px 32px),
    repeating-linear-gradient(90deg, #fff1 0 1px, transparent 1px 32px),
    radial-gradient(ellipse at 30% 61%, var(--type-light), transparent 58%),
    radial-gradient(ellipse at 83% 18%, var(--secondary-light, var(--type-color)), transparent 60%);
}
.horizon::after {
  content: '';
  background:
    linear-gradient(
      115deg,
      var(--paper),
      color-mix(in srgb, var(--paper) 45%, transparent) 38%,
      var(--glass-face) 85%
    ),
    linear-gradient(0deg, var(--paper), transparent 35%);
  box-shadow:
    inset 0 1px #fff4,
    inset 0 0 0 1px var(--divider);
}
.landscape {
  position: absolute;
  bottom: 0;
  width: 100%;
  height: 70%;
  color: color-mix(in srgb, var(--scene-ridge) 75%, var(--type-deep));
  opacity: 0.6;
}
</style>
