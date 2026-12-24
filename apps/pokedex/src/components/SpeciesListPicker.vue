<script setup vapor lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useId, watch } from 'vue';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import type { DexNode } from '../dex-types.js';
import { formatDexNumber } from '../../shared/dex-search.js';
import { inFavorites } from '../favorite-machine.js';
import { useFavoriteWrite } from '../favorite-write.js';
import { useFlammeTelemetry } from '../telemetry.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import InstrumentIcon from './InstrumentIcon.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly ids: readonly number[];
  readonly species: readonly DexNode[];
  readonly replacing?: boolean;
}>();
const emit = defineEmits<{ choose: [id: number]; highlight: [id: number | null] }>();
const favorite = useFavoriteWrite();
const search = ref('');
const favorites = ref(false);
const input = shallowRef<HTMLInputElement | null>(null);
const finePointer = window.matchMedia?.('(pointer: fine)');
const container = shallowRef<HTMLElement | null>(null);
const listId = 'roster-' + useId();
const index = computed(() => props.species.map(indexSpecies));
const results = computed(() => {
  const rank = speciesRanker(search.value);
  return index.value
    .filter(({ node }) => !favorites.value || inFavorites(node.id))
    .map((entry) => ({ node: entry.node, rank: rank(entry) }))
    .filter((entry) => entry.rank >= 0)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ node }) => node);
});
const rowHeight = 72;
const cursor = ref(-1);
const active = computed(() => results.value[cursor.value]);
const virtual = useVirtualWindow({
  container,
  count: computed(() => results.value.length),
  rowHeight,
});
const visible = computed(() => results.value.slice(virtual.start.value, virtual.end.value));
const activeId = computed(() =>
  active.value && cursor.value >= virtual.start.value && cursor.value < virtual.end.value
    ? listId + '-' + active.value.id
    : undefined,
);
function highlight(start: number, direction: number, scroll = true) {
  let at = start;
  while (results.value[at] && props.ids.includes(results.value[at]!.id)) at += direction;
  if (!results.value[at]) return;
  cursor.value = at;
  if (scroll) virtual.scrollToIndex(at);
}
function reset() {
  cursor.value = -1;
  if (container.value) container.value.scrollTop = 0;
  virtual.update();
  highlight(0, 1);
}
function followScroll() {
  const list = container.value;
  if (!list || !list.clientHeight || !results.value.length) return;
  const first = Math.ceil(list.scrollTop / rowHeight);
  const last = Math.floor((list.scrollTop + list.clientHeight) / rowHeight) - 1;
  if (cursor.value < first) highlight(first, 1, false);
  else if (cursor.value > last) highlight(last, -1, false);
  if (cursor.value < first || cursor.value > last) cursor.value = -1;
}
const telemetry = useFlammeTelemetry();
watch([search, favorites], () => telemetry.recordLocalRead());
watch(results, reset, { immediate: true, flush: 'post' });
watch(active, (node) => emit('highlight', node?.id ?? null), { immediate: true });
watch(
  () => props.ids,
  () => {
    if (!active.value || !props.ids.includes(active.value.id)) return;
    search.value = '';
    reset();
  },
  { flush: 'post' },
);
onMounted(() => {
  if (finePointer?.matches) input.value?.focus({ preventScroll: true });
  reset();
});
function choose(id: number) {
  if (props.ids.includes(id)) return;
  emit('choose', id);
  if (finePointer?.matches) void nextTick(() => input.value?.focus({ preventScroll: true }));
}
function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!event.repeat && active.value) choose(active.value.id);
    return;
  }
  const last = results.value.length - 1;
  const page = Math.max(1, Math.floor((container.value?.clientHeight ?? 0) / rowHeight));
  const steps: Record<string, number> = {
    ArrowDown: cursor.value + 1,
    ArrowUp: cursor.value - 1,
    PageDown: cursor.value + page,
    PageUp: cursor.value - page,
    Home: 0,
    End: last,
  };
  const target = steps[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const at = Math.max(0, Math.min(last, target));
  highlight(at, at === 0 ? 1 : at === last || at < cursor.value ? -1 : 1);
}
</script>

<template>
  <div class="picker">
    <label class="field">
      <InstrumentIcon name="search" :size="18" />
      <input
        ref="input"
        v-model="search"
        type="search"
        :autofocus="finePointer?.matches"
        autocomplete="off"
        aria-label="Search species"
        placeholder="Name or #"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-haspopup="grid"
        :aria-controls="listId"
        :aria-activedescendant="activeId"
        @keydown="onKey"
      />
    </label>
    <button type="button" class="key" :aria-pressed="favorites" @click="favorites = !favorites">
      Favorites
    </button>
    <div class="feedback">
      <span role="status"
        >{{ results.length.toLocaleString('en-US') }}
        {{ search.trim() || favorites ? 'matching' : 'species' }}</span
      >
      <span class="hint">↑ ↓ Move · ↵ {{ replacing ? 'Replace' : 'Add' }} · Esc Close</span>
    </div>
  </div>
  <div
    :id="listId"
    ref="container"
    role="grid"
    class="picker-window"
    aria-label="Pokémon"
    @scroll.passive="followScroll"
    :aria-rowcount="results.length"
  >
    <p v-if="!results.length" class="tool-empty">No matching species</p>
    <div
      role="presentation"
      :style="{
        height: virtual.totalHeight.value + 'px',
        paddingTop: virtual.start.value * rowHeight + 'px',
      }"
    >
      <div
        v-for="(s, i) in visible"
        :key="s.id + '/' + (virtual.start.value + i)"
        role="row"
        :id="listId + '-' + s.id"
        :aria-rowindex="virtual.start.value + i + 1"
        :aria-selected="active?.id === s.id"
        :aria-label="
          s.name +
          ', ' +
          s.types.join(' and ') +
          ', ' +
          (virtual.start.value + i + 1) +
          ' of ' +
          results.length
        "
        :style="{ height: rowHeight + 'px' }"
        class="option"
        @pointermove="
          $event.pointerType === 'mouse' &&
          !ids.includes(s.id) &&
          highlight(virtual.start.value + i, 1, false)
        "
      >
        <div role="gridcell">
          <button
            type="button"
            :aria-label="'Choose ' + s.name"
            :disabled="ids.includes(s.id)"
            tabindex="-1"
            @click="choose(s.id)"
          >
            <img
              class="sprite-icon"
              :src="'/sprites/' + s.id + '.png'"
              alt=""
              width="60"
              height="60"
            />
            <span>
              <small>{{ formatDexNumber(s.id) }}</small> {{ s.name }}
              <span class="type-line"
                ><TypeBadge v-for="type in s.types" :key="type" :type="type"
              /></span>
            </span>
            <InstrumentIcon v-if="ids.includes(s.id)" name="check" :size="18" />
            <InstrumentIcon v-else-if="active?.id === s.id" name="chevron-right" :size="18" />
          </button>
        </div>
        <div role="gridcell">
          <button
            type="button"
            class="icon-key"
            :aria-label="'Favorite ' + s.name"
            :aria-pressed="inFavorites(s.id)"
            :tabindex="active?.id === s.id ? 0 : -1"
            @click="favorite.write(s.id, !inFavorites(s.id))"
          >
            <InstrumentIcon name="star" :filled="inFavorites(s.id)" :size="20" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  padding: 10px 4px 8px;
}
.feedback {
  grid-column: 1/-1;
  display: flex;
  justify-content: space-between;
  font: 500 0.75rem/1.4 var(--digits);
  color: var(--muted);
}
.picker-window {
  position: relative;
  flex: 1 0 9rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  overflow-anchor: none;
}
.option {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  border-radius: 12px;
  background: var(--glass-face, var(--panel));
  box-shadow: inset 0 -1px var(--divider);
  --ring-offset: -3px;
}
.option [role='gridcell']:first-child button {
  width: 100%;
  display: grid;
  grid-template-columns: 60px minmax(0, 1fr) 18px;
  align-items: center;
  padding-inline: 6px;
  text-align: start;
  height: 70px;
  font-weight: 600;
}
.option [role='gridcell']:first-child button:hover:not(:focus-visible) {
  outline: none;
}
.option[aria-selected='true'] {
  color: var(--on-rail);
  background: linear-gradient(120deg, var(--ink-soft), var(--rail));
  box-shadow:
    inset 4px 0 var(--signal),
    var(--seam);
  --ring: var(--contact);
}
.option[aria-selected='true'] small,
.option[aria-selected='true'] .instrument {
  color: var(--signal);
}
.option img {
  image-rendering: pixelated;
}
.option small {
  font: 500 0.75rem var(--digits);
}
.option .type-line {
  display: flex;
  gap: 3px;
  margin-block-start: 4px;
}
.option button:disabled {
  color: var(--muted);
  opacity: 1;
}
.option .icon-key[aria-pressed='true'] {
  color: var(--key);
}
@media (pointer: coarse) and (hover: none) {
  .hint {
    display: none;
  }
}
@media (max-width: 25rem) {
  .feedback {
    font-size: 0.6875rem;
  }
  .option [role='gridcell']:first-child button {
    grid-template-columns: 48px minmax(0, 1fr) 16px;
    padding-inline: 2px;
    font-size: 0.875rem;
  }
  .option img {
    width: 100%;
    height: auto;
  }
  .option :deep(.type-badge) {
    padding-inline: 2px;
    gap: 1px;
  }
  .hint {
    font-family: var(--body);
  }
}
</style>
