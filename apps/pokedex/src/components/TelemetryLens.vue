<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, version, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSyncStatus } from '@flamme-graphql/vue';
import { deviceMessages } from '../device-message.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentSheet from './InstrumentSheet.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { status, online, syncing, pending, error, retry, lastSyncedAt } = useSyncStatus();
const {
  events,
  activeRequests,
  syncEvent,
  stream,
  totalRequests,
  cacheHits,
  localCacheReads,
  totalBytes,
} = useFlammeTelemetry();
const live = computed(() => ({
  events: events.value,
  active: activeRequests.value.map((request) => request.name).join(', '),
  stream: stream.value,
  syncEvent: syncEvent.value,
  wire: totalRequests.value,
  cache: cacheHits.value,
  local: localCacheReads.value,
  kb: (totalBytes.value / 1024).toFixed(1),
}));
const frozen = shallowRef<typeof live.value | null>(null);
const display = computed(() => frozen.value ?? live.value);
function clearHistory(): void {
  events.value = [];
  syncEvent.value = '';
  stream.value = '';
  if (frozen.value) frozen.value = { ...frozen.value, events: [], syncEvent: '', stream: '' };
}
const pinned = ref(false);
const compact = ref(false);
const phone = window.matchMedia?.('(max-width: 48rem)');
function unpin() {
  pinned.value = false;
  compact.value = false;
}
function checkFocus(event: FocusEvent) {
  if (!pinned.value || !(event.target instanceof HTMLElement)) return;
  const lens = document.querySelector('.telemetry');
  if (!lens || lens.contains(event.target)) return;
  const target = event.target.getBoundingClientRect();
  const box = lens.getBoundingClientRect();
  if (
    target.right > box.left &&
    target.left < box.right &&
    target.bottom > box.top &&
    target.top < box.bottom
  )
    compact.value = true;
}
function escape(event: KeyboardEvent) {
  if (
    pinned.value &&
    event.key === 'Escape' &&
    !event.isComposing &&
    !document.querySelector('dialog:modal')
  )
    emit('close');
}
watch(
  () => route.path,
  () => {
    if (!pinned.value) emit('close');
  },
);
onMounted(() => {
  document.addEventListener('focusin', checkFocus);
  document.addEventListener('keydown', escape);
  phone?.addEventListener('change', unpin);
});
onBeforeUnmount(() => {
  document.removeEventListener('focusin', checkFocus);
  document.removeEventListener('keydown', escape);
  phone?.removeEventListener('change', unpin);
});
</script>

<template>
  <button
    v-if="compact"
    type="button"
    class="pill rail"
    aria-label="Expand Telemetry Lens"
    @click="compact = false"
  >
    Wire {{ display.wire }} · Cache {{ display.cache }}
  </button>
  <InstrumentSheet
    v-else
    :key="String(pinned)"
    :modeless="pinned"
    title="Telemetry Lens"
    class="telemetry"
    @close="emit('close')"
  >
    <template #heading>
      <h2>Telemetry Lens</h2>
      <button type="button" class="icon-key pin" :aria-pressed="pinned" @click="pinned = !pinned">
        {{ pinned ? 'Unpin' : 'Pin' }}
      </button>
    </template>
    <div class="runtime">Vue {{ version }} · Vapor <b>{{ route.path }}</b></div>
    <div class="metrics">
      <span>Wire<b>{{ display.wire }}</b></span>
      <span>Cache hits<b>{{ display.cache }}</b></span>
      <span>Local lookups<b>{{ display.local }}</b></span>
      <span title="Estimated parsed JSON size in kilobytes">JSON KB ≈<b>{{ display.kb }}</b></span>
    </div>
    <p v-if="display.active" class="activity">In flight · {{ display.active }}</p>
    <p v-if="display.stream" class="activity">{{ display.stream }}</p>
    <p class="legend">Sync</p>
    <p>
      {{ online ? 'Online' : 'Offline' }} ·
      {{ status.durable ? 'Saved on device' : 'Session only' }} · {{ pending }}
      {{ syncing ? 'syncing' : 'queued' }}
    </p>
    <p v-if="display.syncEvent">{{ display.syncEvent }}</p>
    <p v-if="lastSyncedAt">Last sync {{ new Date(lastSyncedAt).toLocaleTimeString() }}</p>
    <p v-for="message in deviceMessages" :key="message.id">{{ message.text }}</p>
    <p v-if="error">{{ error.message }}</p>
    <button v-if="error" class="key" type="button" @click="retry()">Retry sync</button>
    <p class="legend">Transport history</p>
    <p v-if="!display.events.length">No recorded requests</p>
    <div v-for="item in display.events" :key="item.id" class="event">
      <strong>{{ item.operationName }}</strong><span>{{ item.durationMs }} ms</span>
      <small
        >{{ item.status }}{{ item.prefetch ? ' · prefetch' : ''
        }}{{ item.incremental ? ' · stream' : '' }}</small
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
.pill {
  position: fixed;
  z-index: 10;
  inset: auto 16px calc(var(--dock) + 16px) auto;
  padding-inline: 16px;
  min-height: 44px;
  border-radius: 22px;
  box-shadow: var(--float);
  font: 600 0.875rem var(--digits);
}
.activity {
  margin-top: 0.75rem;
}
.pin {
  margin-left: auto;
}
.telemetry {
  z-index: 10;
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
  grid-template-columns: repeat(2, minmax(0, 1fr));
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
  font-variant-numeric: tabular-nums;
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
  .pin {
    display: none;
  }
  .telemetry {
    width: 100%;
    margin: auto 0 0;
  }
  .telemetry :deep(.sheet-body) {
    max-height: 72dvh;
  }
}
</style>
