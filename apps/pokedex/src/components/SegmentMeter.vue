<script setup vapor lang="ts">
defineProps<{ readonly value: number; readonly max: number }>();
</script>

<template>
  <span class="segment-meter" aria-hidden="true">
    <i :style="{ transform: 'scaleX(' + Math.max(0, Math.min(1, value / max)) + ')' }"></i>
  </span>
</template>

<style scoped>
.segment-meter {
  display: block;
  position: relative;
  background: var(--rail);
  border-radius: 4px;
  height: var(--meter-height, 12px);
  padding: 2px;
  box-shadow:
    inset 0 2px 3px #0004,
    0 1px #fff4;
}
.segment-meter::after {
  content: '';
  position: absolute;
  inset: 1px 2px;
  background: repeating-linear-gradient(90deg, transparent 0 calc(100% - 2px), var(--rail) 0 100%) 0
    0 / var(--step, 10px) 100%;
}
i {
  display: block;
  height: 100%;
  background: linear-gradient(#fff3, transparent 50%), var(--meter-color, var(--type-color));
  transform-origin: left;
  border-radius: 2px;
  transition: transform 120ms var(--snap);
}
@media (prefers-reduced-motion: reduce) {
  i {
    transition: none;
  }
}
</style>
