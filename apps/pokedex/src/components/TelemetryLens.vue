<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, version, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSyncStatus } from '@flamme-graphql/vue';
import { DEX_SIZE } from '../../shared/dex-search.js';
import { useOfflineMedia } from '../offline-media.js';
import { deviceMessages } from '../device-message.js';
import { useFlammeTelemetry } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { sprites, artwork, available, warming, incomplete, cacheAll, refresh } = useOfflineMedia();
const count = (value: number) => value.toLocaleString('en-US');
let mediaTimer: ReturnType<typeof setInterval>;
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
  void refresh();
  mediaTimer = setInterval(refresh, 4000);
  document.addEventListener('focusin', checkFocus);
  document.addEventListener('keydown', escape);
  phone?.addEventListener('change', unpin);
});
onBeforeUnmount(() => {
  clearInterval(mediaTimer);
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
      <h2><InstrumentIcon name="telemetry" :size="20" /> Telemetry Lens</h2>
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
    <div class="activity">
      <span>{{ display.active ? 'In flight · ' + display.active : 'Idle' }}</span>
      <span v-if="display.stream">{{ display.stream }}</span>
    </div>
    <section class="offline-media" aria-label="Offline media">
      <div class="sync">
        <span class="legend">Offline media</span>
        <button
          type="button"
          class="icon-key"
          :disabled="!available || !online || warming || sprites === DEX_SIZE"
          @click="cacheAll"
        >
          {{
            warming
              ? 'Caching…'
              : sprites === DEX_SIZE
                ? 'Sprites cached'
                : incomplete
                  ? 'Retry sprites'
                  : 'Cache all sprites'
          }}
        </button>
      </div>
      <div v-if="available" class="coverage">
        <span>Sprites <b>{{ count(sprites) }} / {{ count(DEX_SIZE) }}</b></span>
        <span>Artwork <b>{{ count(artwork) }}</b></span>
      </div>
      <span v-else>Cache storage unavailable</span>
      <progress
        v-if="available"
        :value="sprites"
        :max="DEX_SIZE"
        aria-label="Cached sprites"
      ></progress>
    </section>
    <div class="sync">
      <span class="legend">Sync</span>
      <time v-if="lastSyncedAt">{{ new Date(lastSyncedAt).toLocaleTimeString() }}</time>
    </div>
    <p>
      {{ online ? 'Online' : 'Offline' }} · {{ status.durable ? 'On device' : 'Session only' }} ·
      {{ pending }}
      {{ syncing ? 'syncing' : 'queued' }}
    </p>
    <p class="sync-event">{{ display.syncEvent }}</p>
    <p v-for="message in deviceMessages" :key="message.id">{{ message.text }}</p>
    <p v-if="error">{{ error.message }}</p>
    <button v-if="error" class="key" type="button" @click="retry()">Retry sync</button>
    <p class="legend">Requests</p>
    <p v-if="!display.events.length">No requests</p>
    <div v-for="(item, index) in display.events" :key="index" class="event">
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
h2 {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font: 700 1.25rem/1.5rem var(--display);
  margin: 0;
}
h2 svg,
.runtime b,
.pin[aria-pressed='true'],
.activity {
  color: var(--signal);
}
p {
  margin: 0;
}
.activity {
  display: grid;
  margin-block: 0.625rem;
  max-height: 4rem;
  overflow: auto;
}
.sync {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.offline-media {
  min-height: 5.5rem;
  border-block: 1px solid var(--divider);
  padding-block: 3px 10px;
}
.offline-media button {
  color: var(--contact);
  font: 600 0.8125rem var(--body);
  padding-inline: 6px;
}
.offline-media button:disabled {
  color: var(--rail-muted);
}
.coverage {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.coverage b {
  color: var(--signal);
}
progress {
  display: block;
  margin-top: 5px;
  accent-color: var(--contact);
  width: 100%;
  height: 5px;
}
.sync-event {
  min-height: 1.25rem;
  color: var(--rail-muted);
}
.pin {
  margin-left: auto;
  min-width: 3.5rem;
}
.telemetry :deep(.sheet-actions) .icon-key,
.pin {
  background: var(--ink-soft);
  box-shadow: var(--seam);
}
.telemetry :deep(.sheet-actions) .icon-key {
  flex: 1;
}
@media (hover: hover) and (pointer: fine) {
  .pill:hover,
  .telemetry :deep(.sheet-actions) .icon-key:hover,
  .pin:hover {
    color: var(--signal);
    box-shadow:
      inset 0 0 0 1px var(--signal),
      0 0 8px var(--glow);
  }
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
  height: 38rem;
  max-height: calc(100dvh - var(--crown) - var(--dock) - 32px);
}
.telemetry :deep(.sheet-content) {
  scrollbar-gutter: stable;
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
  gap: 6px;
  margin-top: 0.75rem;
}
.metrics span {
  padding: 0.5rem 0.25rem;
  background: var(--shell-deep);
  box-shadow:
    inset 0 2px 4px #0007,
    0 1px #fff3;
  text-align: center;
  border-radius: 4px;
  font-size: 0.75rem;
}
.metrics b {
  display: block;
  font-variant-numeric: tabular-nums;
  font-size: 1.375rem;
  line-height: 2rem;
  color: var(--signal);
}
.legend {
  color: var(--rail-muted);
  margin-block: 0.5rem;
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
