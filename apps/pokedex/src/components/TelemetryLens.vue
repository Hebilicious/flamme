<script setup vapor lang="ts">
import { computed, shallowRef, version } from 'vue';
import { useRoute } from 'vue-router';
import { useSyncStatus } from '@flamme-graphql/vue';
import { deviceMessages } from '../device-message.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentSheet from './InstrumentSheet.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { status, online, syncing, pending, error, retry, lastSyncedAt } = useSyncStatus();
const { events, totalRequests, localCacheReads, totalBytes } = useFlammeTelemetry();
const live = computed(() => ({
  events: events.value,
  wire: totalRequests.value,
  local: localCacheReads.value,
  kb: (totalBytes.value / 1024).toFixed(1),
}));
const frozen = shallowRef<typeof live.value | null>(null);
const display = computed(() => frozen.value ?? live.value);
function clearHistory(): void {
  events.value = [];
  if (frozen.value) frozen.value = { ...frozen.value, events: [] };
}
</script>

<template>
  <InstrumentSheet title="Telemetry Lens" class="telemetry" @close="emit('close')">
    <div class="runtime">Vue {{ version }} · Vapor <b>{{ route.path }}</b></div>
    <div class="metrics">
      <span>Wire<b>{{ display.wire }}</b></span>
      <span>Local lookups<b>{{ display.local }}</b></span>
      <span title="Estimated parsed JSON size in kilobytes">JSON KB ≈<b>{{ display.kb }}</b></span>
    </div>
    <p class="legend">Sync</p>
    <p>
      {{ online ? 'Online' : 'Offline' }} ·
      {{ status.durable ? 'Saved on device' : 'Session only' }} · {{ pending }}
      {{ syncing ? 'syncing' : 'queued' }}
    </p>
    <p v-if="lastSyncedAt">Last sync {{ new Date(lastSyncedAt).toLocaleTimeString() }}</p>
    <p v-for="message in deviceMessages" :key="message.id">{{ message.text }}</p>
    <p v-if="error">{{ error.message }}</p>
    <button v-if="error" class="key" type="button" @click="retry()">Retry sync</button>
    <p class="legend">Transport history</p>
    <p v-if="!display.events.length">No recorded requests</p>
    <div v-for="item in display.events" :key="item.id" class="event">
      <strong>{{ item.operationName }}</strong><span>{{ item.durationMs }} ms</span>
      <small>{{ item.status }}</small
      ><small>{{ item.bytes ? '≈ ' + item.bytes + ' B' : '—' }}</small>
    </div>
    <template #actions>
      <button type="button" class="icon-key" @click="frozen = frozen ? null : live">
        {{ frozen ? 'Resume' : 'Pause display' }}
      </button>
      <button type="button" class="icon-key" @click="clearHistory">Clear history</button>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.telemetry {
  width: 22.25rem;
  margin: calc(var(--crown) + 16px) 16px auto auto;
  color: var(--on-rail);
  background: var(--rail);
  --ring: var(--contact);
  --ring-gap: var(--rail);
  --divider: color-mix(in srgb, var(--on-rail) 20%, var(--rail));
  font: 500 0.75rem/1.25rem var(--digits);
  overflow-wrap: anywhere;
}
.telemetry :deep(.sheet-body) {
  max-height: calc(100dvh - var(--crown) - var(--dock) - 32px);
}
.telemetry::backdrop {
  background: #03091544;
}
.runtime {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-top: 0.75rem;
}
.metrics span {
  padding: 0.5rem 0.25rem;
  background: var(--ink-soft);
  text-align: center;
  border-radius: 4px;
  font-size: 0.6875rem;
}
.metrics b {
  display: block;
  font-size: 1.125rem;
  line-height: 2rem;
  color: var(--contact);
}
.legend {
  color: var(--rail-muted);
  margin-top: 1.5rem;
}
.event {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  justify-content: space-between;
  gap: 0 0.5rem;
  border-top: 1px solid var(--divider);
  padding-block: 0.5rem;
}
.event :nth-child(even) {
  text-align: right;
}
.event small {
  color: var(--rail-muted);
  font-size: 0.75rem;
}
@media (max-width: 48rem) {
  .telemetry {
    width: 100%;
    margin: auto 0 0;
  }
  .telemetry :deep(.sheet-body) {
    max-height: 72dvh;
  }
}
</style>
