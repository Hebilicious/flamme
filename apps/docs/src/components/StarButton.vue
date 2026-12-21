<script setup vapor lang="ts">
defineProps<{ name: string; count: number; starred: boolean }>();
</script>

<template>
  <button type="button" :aria-label="'Star ' + name" :aria-pressed="starred">
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="m12 2 3 6.4 7 .9-5.2 5 1.4 7-6.2-3.4-6.2 3.4 1.4-7L2 9.3l7-.9Z" />
    </svg>
    {{ count }}
  </button>
</template>

<style scoped>
button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.46rem;
  width: 5.2rem;
  height: 2.1rem;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--glass);
  box-shadow: var(--glint);
  color: var(--text-soft);
  font: 600 0.8rem var(--mono);
}
svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linejoin: round;
}
button:is(:hover, [aria-pressed='true']) {
  color: var(--accent-strong);
  border-color: var(--accent-bright);
  background: linear-gradient(110deg, #ff7a002e, #ffbf4024 50%, #ff761309), var(--bg-raised);
  box-shadow:
    var(--glint),
    inset 0 0 12px #ff861415,
    0 0 14px #ff860018;
}
[aria-pressed='true'] svg {
  stroke: #ff961e;
  fill: #ffe67a;
  filter: drop-shadow(0 0 4px #ff8716);
  animation: spark 0.4s ease-out;
}
@keyframes spark {
  50% {
    transform: scale(1.38) rotate(16deg);
    filter: drop-shadow(0 0 7px #ff5616) brightness(1.5);
  }
}
</style>
