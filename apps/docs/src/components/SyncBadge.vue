<script setup lang="ts">
/**
 * The sync badge: what the local-first store is doing, in one line.
 *
 * `useSyncStatus` is `@flamme/vue`'s read of the store's status, so this component is the app's own
 * use of the same surface the offline proof asserts on: `online` (the platform's connectivity),
 * `pending` (writes the device has not delivered) and `syncing` (a delivery pass is running).
 */
import { useSyncStatus } from '@flamme/vue';
import { computed } from 'vue';

const { online, pending, syncing, lastSyncedAt } = useSyncStatus();

/**
 * What the store is doing, in one line. The status is the only input: `lastSyncedAt` is read so the
 * label recomputes when a queue drains, not because it changes the wording.
 */
const label = computed(() => {
  if (syncing.value) return `Syncing ${pending.value} write(s)`;
  if (!online.value) {
    return pending.value === 0 ? 'Offline, nothing queued' : `Offline, ${pending.value} queued`;
  }
  if (pending.value > 0) return `${pending.value} write(s) queued`;
  return lastSyncedAt.value === null ? 'Local-first, in sync' : 'Local-first, in sync';
});
</script>

<template>
  <span class="sync" :data-online="online" data-testid="sync-badge">{{ label }}</span>
</template>

<style scoped>
.sync {
  padding: 0.1rem 0.5rem;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  font-size: 0.78rem;
  color: var(--text-soft);
}
.sync[data-online='false'] {
  border-color: var(--warning);
  color: var(--warning);
}
</style>
