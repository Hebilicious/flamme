<fragment lang="graphql">
fragment LatestEntry on Species {
  id
  flavor_text
  flavorEntries {
    version
    text
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import { SWIPE_THRESHOLD } from '../use-swipe.js';
import GameBadges from './GameBadges.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import Shimmer from './Shimmer.vue';

const props = defineProps<{ readonly species: LatestEntry$key | null }>();
const { data: species } = useFragment(() => props.species, LatestEntry);
const emit = defineEmits<{ entries: [smooth: boolean] }>();
const index = ref(0);
const count = computed(() => species.value?.flavorEntries.length ?? 0);
const entry = computed(() => species.value?.flavorEntries[index.value]);
const copy = shallowRef<HTMLElement | null>(null);

function turn(direction: number) {
  if (count.value > 1) index.value = (index.value + count.value + direction) % count.value;
}

let origin: Touch | undefined;
let started = 0;
function release() {
  origin = undefined;
  if (copy.value) {
    copy.value.style.transform = '';
    copy.value.style.transition = '';
  }
}
function start(event: TouchEvent) {
  release();
  if (count.value < 2 || event.touches.length !== 1) return;
  origin = event.touches[0];
  started = event.timeStamp;
}
function move(event: TouchEvent) {
  const point = event.touches[0];
  if (!origin || !point || !copy.value) return;
  const dx = point.clientX - origin.clientX;
  if (Math.abs(point.clientY - origin.clientY) > Math.abs(dx)) {
    release();
    return;
  }
  copy.value.style.transition = 'none';
  copy.value.style.transform = 'translateX(' + dx + 'px)';
}
function finish(event: TouchEvent) {
  const point = event.changedTouches[0];
  if (origin && point) {
    const dx = point.clientX - origin.clientX;
    const distance = Math.abs(dx);
    const velocity = distance / Math.max(1, event.timeStamp - started);
    if (
      distance > Math.abs(point.clientY - origin.clientY) * 1.5 &&
      (distance >= SWIPE_THRESHOLD || (distance > 16 && velocity > 0.5))
    ) {
      turn(dx < 0 ? 1 : -1);
    }
  }
  release();
}
watch(
  () => species.value?.id,
  () => {
    index.value = 0;
    release();
  },
);
</script>

<template>
  <section
    class="entry"
    aria-label="Pokédex entry"
    tabindex="0"
    @keydown.left.stop.prevent="turn(-1)"
    @keydown.right.stop.prevent="turn(1)"
    @touchstart.stop.passive="start"
    @touchmove.passive="move"
    @touchcancel.stop="release"
    @touchend.stop="finish"
  >
    <div class="entry-head">
      <button
        v-if="count > 1"
        type="button"
        class="archive-link"
        aria-controls="entries"
        @click="emit('entries', $event.detail > 0)"
      >
        All {{ count }} entries →
      </button>
      <span v-else class="eyebrow">Pokédex entry</span>
      <div v-if="count > 1" class="paging">
        <button type="button" aria-label="Previous entry" @click="turn(-1)">
          <InstrumentIcon name="chevron-left" :size="18" />
        </button>
        <span>{{ String(index + 1).padStart(2, '0') }} / {{ count }}</span>
        <button type="button" aria-label="Next entry" @click="turn(1)">
          <InstrumentIcon name="chevron-right" :size="18" />
        </button>
      </div>
    </div>
    <div class="reader-window" aria-live="polite" aria-atomic="true">
      <div class="entry-copy" ref="copy">
        <template v-if="species">
          <GameBadges :version="entry?.version ?? 'Pokédex'" />
          <p class="flavor-text" data-testid="flavor-text">
            {{ entry?.text ?? species.flavor_text }}
          </p>
        </template>
        <Shimmer v-else width="90%" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.entry {
  min-width: 0;
  flex: 1;
  margin-block: clamp(12px, 2cqh, 24px) 8px;
  border-top: 1px solid color-mix(in srgb, var(--ink) 21%, transparent);
  touch-action: pan-y pinch-zoom;
  --ring-offset: 3px;
}
.entry-head,
.paging,
.paging button {
  display: flex;
  align-items: center;
}
.entry-head {
  height: 52px;
  justify-content: space-between;
}
.paging {
  font: 600 0.75rem/1 var(--digits);
  white-space: nowrap;
  gap: 2px;
}
.entry-head button {
  min-height: var(--hit);
  color: var(--ink);
  border-radius: 50%;
}
.entry-head .archive-link {
  border-radius: var(--radius);
  font: 600 0.8125rem/1.25 var(--body);
  color: var(--accent-ink);
}
.paging button {
  position: relative;
  width: var(--hit);
  justify-content: center;
}
.paging button::before {
  content: '';
  position: absolute;
  inset: 5px;
  border-radius: 50%;
  box-shadow:
    var(--seam),
    inset 0 0 0 1px color-mix(in srgb, var(--ink) 25%, transparent);
  background: color-mix(in srgb, var(--panel) 75%, transparent);
}
.paging button svg {
  position: relative;
}
@media (hover: hover) and (pointer: fine) {
  .paging button:hover::before {
    background: var(--type-color);
  }
  .paging button:hover {
    color: var(--chip-ink);
  }
  .archive-link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
.reader-window {
  overflow: clip;
}
.entry-copy {
  transition: transform 180ms var(--snap);
}
.entry :deep(.editions) {
  display: block;
  color: var(--muted);
  font: 600 0.8125rem/1.45 var(--body);
}
.entry :deep(.edition) {
  display: inline-flex;
  vertical-align: middle;
  white-space: nowrap;
  background: none;
  box-shadow: none;
  color: inherit;
  padding: 0;
  font: inherit;
  margin-inline-end: 10px;
}
.entry .flavor-text {
  margin-top: 10px;
  font: 400 0.9375rem/1.5 var(--body);
  text-wrap: pretty;
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .entry .flavor-text {
    font-size: 1rem;
  }
}
@media (min-width: 48.01rem) and (max-height: 52rem), (48rem < width < 62rem) {
  .entry {
    margin-block: 6px;
  }
  .entry-head {
    height: 44px;
  }
  .entry .flavor-text {
    margin-top: 6px;
    line-height: 1.4;
  }
}
@media (max-width: 48rem) {
  .entry {
    order: 3;
    margin: 12px 16px 0;
    min-height: 14rem;
  }
}
@media (max-width: 23rem) {
  .entry {
    min-height: 16.5rem;
  }
}
@media (48rem < width < 62rem) and (height <= 52rem) {
  .entry {
    margin-block: 2px;
  }
}
</style>
