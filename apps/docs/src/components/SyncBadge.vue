<script setup vapor lang="ts">
/**
 * The sync badge: what the local-first store is doing, in one line.
 *
 * `useSyncStatus` is `@flamme-graphql/vue`'s read of the store's status, so this component is the app's own
 * use of the same surface the offline proof asserts on: `online` (the platform's connectivity),
 * `pending` (writes the device has not delivered) and `syncing` (a delivery pass is running).
 */
import { useSyncStatus } from '@flamme-graphql/vue';
import { computed, onMounted, ref } from 'vue';

const { online, pending, syncing } = useSyncStatus();
const mounted = ref(false);

onMounted(() => {
  mounted.value = true;
});

const label = computed(() => {
  if (!mounted.value) return 'Local-first';
  if (syncing.value) return `Syncing ${pending.value} write(s)`;
  if (!online.value) {
    return pending.value === 0 ? 'Offline, nothing queued' : `Offline, ${pending.value} queued`;
  }
  if (pending.value > 0) return `${pending.value} write(s) queued`;
  return 'Local-first, in sync';
});
</script>

<template>
  <span class="sync" :data-online="mounted ? online : undefined" data-testid="sync-badge">{{
    label
  }}</span>
</template>

<style scoped>
.sync {
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
  font-family: var(--mono);
  padding: 0.55rem 0.85rem;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--facet);
  font-size: 0.78rem;
  color: var(--text-soft);
}
.sync::before {
  content: '';
  height: 0.45rem;
  width: 0.45rem;
  background: currentColor;
  box-shadow: 0 0 9px currentColor;
  border-radius: 50%;
}
.sync::after {
  content: '';
  height: 0.85rem;
  width: 1.8rem;
  background: repeating-linear-gradient(90deg, currentColor 0 2px, transparent 2px 4px);
  clip-path: polygon(
    0 80%,
    20% 50%,
    30% 70%,
    45% 5%,
    60% 55%,
    80% 15%,
    100% 50%,
    100% 100%,
    0 100%
  );
}
.sync[data-online='true']::before,
.sync[data-online='true']::after {
  animation: telemetry 2.4s ease-in-out alternate infinite;
  color: var(--ok);
}
.sync[data-online='false'] {
  border-color: var(--warning);
  color: var(--warning);
}
@keyframes telemetry {
  from {
    opacity: 0.55;
  }
  to {
    opacity: 1;
  }
}
</style>
