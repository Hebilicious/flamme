<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { usePendingNavigation } from '@flamme-graphql/router';
import { useRoute, useRouter } from 'vue-router';

import { formatDexNumber } from '../../shared/dex-search.js';
import { indexSpecies, selectSpecies } from '../dex-index.js';
import {
  changeOrder,
  dexFilterFromQuery,
  dexQueryFromFilter,
  emptyFacets,
  orderLabel,
  sortColumns,
  type DexView,
  type SortKey,
} from '../dex-query.js';
import { rememberDexPosition, rememberedDexPosition } from '../dex-scroll.js';
import type { DexNode } from '../dex-types.js';
import { canWarmSpecies, useSpeciesWarm } from '../prefetch.js';
import { sameQuery } from '../query-value.js';
import { preloadRest, preloadWindow } from '../sprite-preload.js';
import { SPRITE_SLOT_NAME, spriteSlotSource, spriteSlotTarget } from '../sprite-slot.js';
import { useTeams } from '../teams.js';
import { useFlammeTelemetry } from '../telemetry.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import DexFacets from './DexFacets.vue';
import DexRow from './DexRow/DexRow.vue';
import DexSort from './DexSort.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import { useSheets } from '../sheet.js';
import InstrumentSheet from './InstrumentSheet.vue';
import Shimmer from './Shimmer.vue';
import { useSpriteUrl } from './Sprite/sprite-url.js';

const props = defineProps<{
  readonly nodes: readonly DexNode[];
  readonly types: readonly string[];
  readonly total: number;
  readonly loading?: boolean | undefined;
  readonly favoritePopping?: ((id: number) => boolean) | undefined;
}>();
const emit = defineEmits<{
  readonly toggle: [id: number, favorite: boolean];
  readonly remove: [id: number];
  readonly select: [id: number];
}>();

const PRELOAD_REACH = 250;
const SETTLE_MS = 160;
const route = useRoute();
const router = useRouter();
const pending = usePendingNavigation();
const { partyIds, arrange } = useTeams();
const replacement = ref<number | null>(null);
const sheets = useSheets();
const sortOpen = computed(() => sheets.sheet.value === 'sort');
const filtersOpen = computed(() => sheets.sheet.value === 'filters');
const activeIndex = ref(0);
const speciesIndex = computed(() => props.nodes.map(indexSpecies));
const generations = computed(() => [...new Set(props.nodes.map((node) => node.generation))]);
const query = computed(() =>
  pending.value?.path === route.path ? pending.value.query : route.query,
);
const filter = computed(() =>
  dexFilterFromQuery(query.value, { types: props.types, generations: generations.value }),
);
const grid = computed(() => filter.value.view === 'grid');
const rows = computed(() =>
  selectSpecies(speciesIndex.value, filter.value, filter.value.party ? partyIds.value : []),
);
const facetCount = computed(() => {
  const f = filter.value;
  return [f.type, f.type2, f.generation, f.fav, f.party].filter(Boolean).length + f.flags.length;
});
const filtered = computed(() => facetCount.value > 0 || filter.value.search.trim() !== '');
const summary = computed(() => orderLabel(filter.value.sort));
const headings = computed(() =>
  sortColumns.map((column) => {
    const index = filter.value.sort.findIndex((term) => term.key === column.key);
    const term = filter.value.sort[index];
    return {
      key: column.key,
      label: column.label,
      index,
      direction: term?.desc ? '↓' : '↑',
      ariaSort:
        index === 0 ? (term?.desc ? ('descending' as const) : ('ascending' as const)) : undefined,
    };
  }),
);

const telemetry = useFlammeTelemetry();

function commit(change: Partial<DexView>, mode: 'push' | 'replace' = 'push'): void {
  const next = dexQueryFromFilter(query.value, { ...filter.value, ...change });
  if (sameQuery(query.value, next)) return;
  const navigation =
    mode === 'replace' ? router.replace({ query: next }) : router.push({ query: next });
  void navigation.then((failure) => {
    if (!failure && props.nodes.length && change.view === undefined) telemetry.recordLocalRead();
    return failure;
  });
}

function clearFilter(): void {
  commit({ ...emptyFacets, search: '' });
}

function sortBy(key: SortKey, event: MouseEvent): void {
  commit({ sort: changeOrder(filter.value.sort, key, event.shiftKey) });
}

function replaceMember(id: number): void {
  const added = replacement.value;
  if (added !== null)
    void arrange(partyIds.value.map((member) => (member === id ? added : member)));
  replacement.value = null;
}

const results = shallowRef<HTMLElement | null>(null);
const toolbar = shallowRef<HTMLElement | null>(null);
const scrollRef = shallowRef<HTMLElement | null>(null);
const searchRef = shallowRef<HTMLInputElement | null>(null);
const measurements = shallowRef({
  width: 1024,
  rem: 16,
  toolbar: 0,
  phone: false,
  tablet: false,
  wide: false,
  narrow: false,
});
const geometry = computed(() => {
  const { width, rem, phone, tablet, wide, narrow } = measurements.value;
  const gap = narrow ? 8 : wide ? 16 : 12;
  const minimum = narrow ? 134 : phone ? 152 : tablet ? 176 : wide ? 196 : 184;
  const cap = wide ? 7 : 6;
  const columns = grid.value
    ? Math.max(1, Math.min(cap, Math.floor((width + gap) / ((minimum * rem) / 16 + gap))))
    : 1;
  const cardHeight = phone ? 196 : wide ? 238 : 212;
  const pitch = grid.value ? (cardHeight * rem) / 16 + gap : (width < 34 * rem ? 6.5 : 4.5) * rem;
  const obstruction =
    measurements.value.toolbar + (!grid.value && measurements.value.toolbar ? 2.75 * rem : 0);
  return { columns, pitch, gap, obstruction };
});
const revealId = spriteSlotTarget.value;
const memory = rememberedDexPosition();
let restored = false;
let observer: ResizeObserver | undefined;

function measure(): void {
  const element = results.value;
  if (!element || !element.clientWidth) return;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  measurements.value = {
    width: element.clientWidth,
    rem,
    toolbar: toolbar.value?.offsetHeight ?? 0,
    phone: window.matchMedia('(max-width: 48rem)').matches,
    tablet: window.matchMedia('(max-width: 69.99rem)').matches,
    narrow: window.matchMedia('(max-width: 21.874rem)').matches,
    wide: window.matchMedia('(min-width: 85rem) and (min-height: 50rem)').matches,
  };
}

onMounted(() => {
  scrollRef.value = results.value?.closest<HTMLElement>('.lcd') ?? null;
  measure();
  if (typeof ResizeObserver === 'function' && results.value && toolbar.value && scrollRef.value) {
    observer = new ResizeObserver(measure);
    observer.observe(results.value);
    observer.observe(toolbar.value);
    observer.observe(scrollRef.value);
  }
  window.addEventListener('resize', measure);
  window.addEventListener('keydown', onWindowKeydown);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  window.removeEventListener('resize', measure);
  window.removeEventListener('keydown', onWindowKeydown);
});

const virtual = useVirtualWindow({
  container: scrollRef,
  count: computed(() => Math.ceil(rows.value.length / geometry.value.columns)),
  get rowHeight() {
    return geometry.value.pitch;
  },
  get overscan() {
    return grid.value ? 2 : 6;
  },
  get obstruction() {
    return geometry.value.obstruction;
  },
});
const startIndex = computed(() => virtual.start.value * geometry.value.columns);
const endIndex = computed(() =>
  Math.min(rows.value.length, virtual.end.value * geometry.value.columns),
);
const windowRows = computed(() =>
  rows.value
    .slice(startIndex.value, endIndex.value)
    .map((row, i) => ({ row, index: startIndex.value + i })),
);
const shape = computed(() => ({
  height: virtual.totalHeight.value + 'px',
  paddingTop: virtual.start.value * geometry.value.pitch + 'px',
  '--columns': geometry.value.columns,
  '--gap': geometry.value.gap + 'px',
  '--pitch': geometry.value.pitch + 'px',
}));

watch(windowRows, (entries) => {
  const focused = document.activeElement?.closest<HTMLElement>('.dex-row');
  if (
    focused &&
    results.value?.contains(focused) &&
    !entries.some(({ row }) => row.id === Number(focused.dataset['id']))
  ) {
    scrollRef.value?.focus({ preventScroll: true });
  }
});

function scrollToOffset(offset: number): void {
  if (!scrollRef.value) return;
  scrollRef.value.scrollTop = Math.max(0, offset);
  virtual.update();
}

function focusActiveRow(): void {
  void nextTick(() => {
    results.value
      ?.querySelector<HTMLElement>('.dex-row[data-active] .dex-row-link')
      ?.focus({ preventScroll: true });
  });
}

function pageResults(direction: 1 | -1): void {
  const { pitch, columns, obstruction } = geometry.value;
  const height = (scrollRef.value?.clientHeight || 640) - obstruction;
  const groups = Math.max(1, Math.floor(height / pitch));
  if (!rows.value.length) return;
  const last = Math.floor((rows.value.length - 1) / columns);
  const first = Math.min(last, Math.max(0, virtual.firstVisible.value + direction * groups));
  activeIndex.value = first * columns;
  scrollToOffset(first * pitch);
  focusActiveRow();
}

function restorePosition(): void {
  const element = scrollRef.value;
  if (restored || !element || !rows.value.length) return;
  restored = true;
  const index = rows.value.findIndex((row) => row.id === revealId);
  const { columns, pitch, obstruction } = geometry.value;
  if (index >= 0) {
    activeIndex.value = index;
    const height = Math.max(pitch, element.clientHeight - obstruction);
    scrollToOffset(Math.floor(index / columns) * pitch - (height - pitch) / 2);
    focusActiveRow();
  } else if (memory) {
    const anchor = rows.value.findIndex((row) => row.id === memory.speciesId);
    scrollToOffset(anchor < 0 ? memory.offset : Math.floor(anchor / columns) * pitch);
  }
}

onMounted(() => {
  void nextTick(restorePosition);
});
watch(rows, restorePosition, { flush: 'post' });
watch(geometry, (current, old) => {
  const element = scrollRef.value;
  if (!element || !restored) return;
  if (current.pitch !== old.pitch || current.columns !== old.columns) {
    const offset = element.scrollTop;
    const first = Math.floor(offset / old.pitch) * old.columns;
    const next =
      Math.floor(first / current.columns) * current.pitch +
      Math.min(offset % old.pitch, current.pitch - 1);
    void nextTick(() => scrollToOffset(next));
  } else virtual.update();
});
watch(
  () => {
    return JSON.stringify(filter.value, (key, value: unknown) =>
      key === 'view' ? undefined : value,
    );
  },
  () => {
    if (restored && route.path === '/dex') {
      activeIndex.value = 0;
      scrollToOffset(0);
    }
  },
);
watch(rows, (list) => {
  activeIndex.value = Math.min(activeIndex.value, Math.max(0, list.length - 1));
});
watch([virtual.firstVisible, geometry], ([first, { pitch, columns }]) => {
  if (restored) rememberDexPosition(first * pitch, rows.value[first * columns]?.id ?? null);
});
watch(
  () => rows.value[activeIndex.value],
  (entry) => {
    if (entry) telemetry.setActiveSpecimenTypes(entry.types[0] ?? null, entry.types[1] ?? null);
  },
  { immediate: true },
);

function isSpriteSlot(index: number): boolean {
  const id = rows.value[index]?.id;
  if (id !== spriteSlotSource.value && id !== spriteSlotTarget.value) return false;
  const group = Math.floor(index / geometry.value.columns);
  if (group < virtual.firstVisible.value || group >= virtual.lastVisible.value) return false;
  const screen = scrollRef.value;
  const sprite = screen?.querySelector(`.dex-row[data-id="${id}"] .dex-row-sprite`);
  if (!screen || !sprite) return true;
  const box = sprite.getBoundingClientRect();
  const bounds = screen.getBoundingClientRect();
  return (
    !box.height ||
    (box.top >= bounds.top + geometry.value.obstruction && box.bottom <= bounds.bottom)
  );
}

const spriteUrlOf = useSpriteUrl();

const scrollingForward = ref(true);
let previousStart = 0;

watch(
  () => startIndex.value,
  (start) => {
    if (start !== previousStart) {
      scrollingForward.value = start > previousStart;
      previousStart = start;
    }
  },
);

function spriteUrls(first: number, last: number): string[] {
  const urls: string[] = [];
  for (let index = first; index <= last; index += 1) {
    const reference = rows.value[index]?.[' $fragments'].SpriteInfo;
    const url = spriteUrlOf(reference);
    if (url !== null) {
      urls.push(url);
    }
  }
  return urls;
}

function windowRange(): { readonly first: number; readonly last: number } {
  return {
    first: Math.max(0, startIndex.value - PRELOAD_REACH),
    last: Math.min(rows.value.length - 1, endIndex.value - 1 + PRELOAD_REACH),
  };
}

const RING = 64;

interface RowRange {
  readonly first: number;
  readonly last: number;
}

function ringUrls(ahead: RowRange, behind: RowRange): string[] {
  const urls: string[] = [];
  let next = ahead.first;
  let previous = behind.last;
  while (next <= ahead.last || previous >= behind.first) {
    const takeAhead = (): void => {
      if (next > ahead.last) {
        return;
      }
      const end = Math.min(ahead.last, next + RING - 1);
      urls.push(...spriteUrls(next, end));
      next = end + 1;
    };
    const takeBehind = (): void => {
      if (previous < behind.first) {
        return;
      }
      const start = Math.max(behind.first, previous - RING + 1);
      urls.push(...spriteUrls(start, previous).toReversed());
      previous = start - 1;
    };
    if (scrollingForward.value) {
      takeAhead();
      takeBehind();
    } else {
      takeBehind();
      takeAhead();
    }
  }
  return urls;
}

function windowUrls(): string[] {
  const range = windowRange();
  const from = startIndex.value;
  const to = Math.max(from, endIndex.value - 1);
  return ringUrls({ first: to + 1, last: range.last }, { first: range.first, last: from - 1 });
}

function warmAroundViewport(): void {
  preloadWindow(windowUrls());
  scheduleIdleWarm();
}

function warmRemainder(): void {
  const range = windowRange();
  const length = rows.value.length;
  preloadRest(
    ringUrls({ first: range.last + 1, last: length - 1 }, { first: 0, last: range.first - 1 }),
  );
}

let idleWarm: number | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleIdleWarm(): void {
  if (idleWarm !== null) cancelIdleCallback(idleWarm);
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
  }
  settleTimer = setTimeout(() => {
    settleTimer = null;
    const run = (): void => {
      idleWarm = null;
      warmRemainder();
    };
    if (typeof requestIdleCallback === 'function') {
      idleWarm = requestIdleCallback(run, { timeout: 500 });
    } else {
      run();
    }
  }, SETTLE_MS);
}

let warmFrame = 0;

function scheduleWarm(): void {
  if (!canWarmSpecies() || warmFrame !== 0) {
    return;
  }
  warmFrame = requestAnimationFrame(() => {
    warmFrame = 0;
    warmAroundViewport();
  });
}

watch([windowRows, rows], scheduleWarm, { immediate: true });

onBeforeUnmount(() => {
  if (idleWarm !== null) cancelIdleCallback(idleWarm);
  if (warmFrame !== 0) {
    cancelAnimationFrame(warmFrame);
    warmFrame = 0;
  }
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
});

const warm = useSpeciesWarm();
function focusSearch(): void {
  searchRef.value?.focus({ preventScroll: true });
  searchRef.value?.select();
}

function moveActive(index: number): void {
  const target = Math.max(0, Math.min(index, rows.value.length - 1));
  const row = rows.value[target];
  if (!row) return;
  activeIndex.value = target;
  virtual.scrollToIndex(Math.floor(target / geometry.value.columns));
  if (canWarmSpecies()) void warm(row.id);
}

function onSearchInput(event: Event): void {
  if (
    event.target instanceof HTMLInputElement &&
    !(event instanceof InputEvent && event.isComposing)
  ) {
    commit({ search: event.target.value }, 'replace');
  }
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const current = activeIndex.value;
  switch (event.key) {
    case 'Home':
      moveActive(0);
      break;
    case 'End':
      moveActive(rows.value.length - 1);
      break;
    case 'ArrowDown':
      moveActive(current + geometry.value.columns);
      break;
    case 'ArrowUp':
      moveActive(current - geometry.value.columns);
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
      if (!grid.value || filter.value.search) return;
      moveActive(current + (event.key === 'ArrowLeft' ? -1 : 1));
      break;
    case 'Enter': {
      const row = rows.value[current];
      if (row) emit('select', row.id);
      break;
    }
    case 'Escape':
      if (filter.value.search) commit({ search: '' }, 'replace');
      else clearFilter();
      break;
    default:
      return;
  }
  event.preventDefault();
}

function onWindowKeydown(event: KeyboardEvent): void {
  const target = event.target;
  if (
    event.key !== '/' ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    document.querySelector('dialog[open]')
  )
    return;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  )
    return;
  event.preventDefault();
  focusSearch();
}

defineExpose({ focusSearch });
</script>
<template>
  <section class="dex">
    <header ref="toolbar" class="dex-toolbar">
      <h1 tabindex="-1">National Dex</h1>
      <label class="field dex-search">
        <InstrumentIcon name="search" :size="20" />
        <input
          ref="searchRef"
          :value="filter.search"
          class="dex-search-input"
          type="search"
          placeholder="Name or #"
          aria-label="Search the dex"
          name="dex-search"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="search"
          data-testid="dex-search"
          @input="onSearchInput"
          @compositionend="onSearchInput"
          @keydown="onSearchKeydown"
        />
        <kbd v-if="!filtered" aria-hidden="true">/</kbd>
      </label>
      <button
        v-if="filtered"
        type="button"
        class="dex-clear icon-key"
        aria-label="Clear filters"
        data-testid="dex-clear"
        @click="clearFilter"
      >
        <InstrumentIcon name="close" :size="18" />
      </button>
      <button
        type="button"
        class="key filter-key"
        :aria-label="`Filters, ${facetCount} active, ${rows.length} results`"
        data-testid="dex-filters"
        @click="sheets.open('filters')"
      >
        <InstrumentIcon name="filter" :size="20" /><span v-if="facetCount">{{ facetCount }}</span>
      </button>
      <button
        type="button"
        class="key sort-key"
        data-testid="dex-sort"
        :aria-label="'Sort by ' + summary"
        :title="summary"
        @click="sheets.open('sort')"
      >
        <InstrumentIcon name="sort" :size="18" /><span>{{ summary }}</span>
      </button>
      <p
        class="dex-count"
        data-testid="dex-count"
        aria-live="polite"
        :style="{ '--count-width': `${String(props.total).length * 2 + ' of '.length}ch` }"
      >
        <span>{{ String(rows.length).padStart(4) }}</span> of <span>{{ props.total }}</span>
      </p>
      <div class="view-switch" role="group" aria-label="Result view">
        <button
          v-for="mode in ['table', 'grid'] as const"
          :key="mode"
          class="icon-key"
          type="button"
          :data-testid="'dex-view-' + mode"
          :aria-pressed="filter.view === mode"
          :aria-label="mode === 'table' ? 'Table view' : 'Grid view'"
          :data-tip="mode === 'table' ? 'Table' : 'Grid'"
          @click="commit({ view: mode })"
        >
          <InstrumentIcon :name="mode" :size="20" />
        </button>
      </div>
      <nav v-if="rows.length" class="result-pages" aria-label="Page through results">
        <button
          type="button"
          class="key"
          data-testid="dex-page-previous"
          :disabled="virtual.firstVisible.value === 0"
          @click="pageResults(-1)"
        >
          Previous results
        </button>
        <button
          type="button"
          class="key"
          data-testid="dex-page-next"
          :disabled="virtual.lastVisible.value * geometry.columns >= rows.length"
          @click="pageResults(1)"
        >
          Next results
        </button>
      </nav>
    </header>
    <div class="workspace">
      <aside class="filter-rail" aria-label="Dex filters">
        <DexFacets
          v-if="!filtersOpen"
          :filter="filter"
          :types="types"
          :generations="generations"
          @change="commit"
        />
      </aside>
      <div
        ref="results"
        class="results"
        @keydown.page-down.prevent="pageResults(1)"
        @keydown.page-up.prevent="pageResults(-1)"
      >
        <div
          v-if="loading && !nodes.length"
          class="dex-loading"
          :class="{ cards: grid }"
          :style="{ '--columns': geometry.columns, '--gap': geometry.gap + 'px' }"
        >
          <Shimmer v-if="!grid" width="100%" height="2.75rem" />
          <Shimmer
            v-for="number in 6 * geometry.columns"
            :key="number"
            width="100%"
            :height="geometry.pitch - (grid ? geometry.gap : 0) + 'px'"
          />
        </div>
        <div v-else-if="!rows.length" class="dex-empty" data-testid="dex-empty">
          <InstrumentIcon name="reticle" :size="44" />
          <h2>{{ filter.search ? `No matches for “${filter.search}”` : 'No matching species' }}</h2>
          <button class="key primary" type="button" @click="clearFilter">Reset filters</button>
        </div>
        <table
          v-else
          :role="grid ? 'presentation' : 'table'"
          :aria-label="grid ? undefined : 'National Dex, sorted by ' + summary"
          :aria-rowcount="grid ? undefined : rows.length + 1"
          :class="{ cards: grid }"
        >
          <thead v-if="!grid">
            <tr>
              <th
                v-for="heading in headings"
                :key="heading.key"
                :class="['column-' + heading.key, { sorted: heading.index === 0 }]"
                :aria-sort="heading.ariaSort"
                scope="col"
              >
                <button
                  v-if="heading.key !== 'gen'"
                  type="button"
                  :data-testid="'dex-sort-' + heading.key"
                  :title="'Sort by ' + heading.label + ' · Shift adds a key'"
                  @click="sortBy(heading.key, $event)"
                >
                  {{ heading.label
                  }}<span v-if="heading.index >= 0"
                    >{{ heading.direction
                    }}<sup v-if="filter.sort.length > 1">{{ heading.index + 1 }}</sup></span
                  >
                </button>
                <template v-else>Type</template>
              </th>
              <th class="action-heading" scope="col">Collect</th>
            </tr>
          </thead>
          <tbody
            :key="[filter.type, filter.type2, filter.generation, filter.view].join('/')"
            class="dex-rows"
            :style="shape"
            data-testid="dex-rows"
            :role="grid ? 'list' : 'rowgroup'"
            :aria-label="grid ? 'National Dex' : undefined"
          >
            <DexRow
              v-for="entry in windowRows"
              :key="`${entry.index}-${entry.row.id}`"
              class="dex-row-window"
              :style="{ height: geometry.pitch - (grid ? geometry.gap : 0) + 'px' }"
              :species="entry.row"
              :position="entry.index"
              :count="rows.length"
              :grid="grid"
              :active="entry.index === activeIndex"
              :sorted="filter.sort[0]?.key"
              :transition-name="isSpriteSlot(entry.index) ? SPRITE_SLOT_NAME : undefined"
              :species-generation="filter.generation"
              :favorite-popping="favoritePopping?.(entry.row.id)"
              @toggle="(id, favorite) => emit('toggle', id, favorite)"
              @remove="(id) => emit('remove', id)"
              @replace="(id) => (replacement = id)"
            />
          </tbody>
        </table>
      </div>
    </div>
    <InstrumentSheet v-if="filtersOpen" title="Filters" @close="sheets.close()">
      <DexFacets
        in-sheet
        :filter="filter"
        :types="types"
        :generations="generations"
        @change="commit"
      />
      <template #actions>
        <button v-if="facetCount" class="key" type="button" @click="commit(emptyFacets)">
          Reset
        </button>
        <button type="button" class="key primary show-results" @click="sheets.close()">
          Done · {{ rows.length }}
        </button>
      </template>
    </InstrumentSheet>
    <DexSort
      v-if="sortOpen"
      :order="filter.sort"
      @close="sheets.close()"
      @apply="commit({ sort: $event })"
    />
    <InstrumentSheet
      v-if="replacement !== null"
      :title="`Replace with ${formatDexNumber(replacement)}`"
      @close="replacement = null"
    >
      <div class="replace-slots">
        <button
          v-for="id in partyIds"
          :key="id"
          type="button"
          class="key"
          @click="replaceMember(id)"
        >
          <img :src="`/sprites/${id}.png`" alt="" width="44" height="44" />{{
            nodes.find((node) => node.id === id)?.name ?? formatDexNumber(id)
          }}
        </button>
      </div>
    </InstrumentSheet>
  </section>
</template>
<style scoped>
.dex {
  --toolbar-height: 72px;
  --facet-width: 220px;
  --facet-gap: 12px;
  --art-height: 8.75rem;
  --sprite-size: 7.25rem;
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
}
.dex-toolbar,
.workspace {
  display: grid;
  grid-template-columns: var(--facet-width) minmax(0, 1fr);
  gap: var(--facet-gap);
}
.dex-toolbar {
  position: sticky;
  top: 0;
  z-index: 6;
  background: var(--chamber);
  background-size: 100cqw 100cqh;
  background-position: center top;
  height: var(--toolbar-height);
  grid-template-columns: calc(var(--facet-width) + var(--facet-gap) - 0.75rem) minmax(
      0,
      1fr
    ) 10rem auto auto;
  grid-template-areas: 'title search sort count view';
  gap: 0.75rem;
  align-items: center;
}
.dex-toolbar h1 {
  grid-area: title;
  margin: 0;
  font: 700 var(--screen-title) var(--display);
  letter-spacing: -0.02em;
}
.dex-search,
.dex-clear {
  grid-area: search;
}
.dex-search {
  position: relative;
  padding-inline-end: 2.75rem;
  gap: 0.625rem;
  box-shadow:
    inset 0 2px 4px #030a1720,
    0 1px #fff5;
}
@media (hover: hover) and (pointer: fine) {
  .dex-search:hover {
    border-color: var(--accent-ink);
  }
  .dex-search-input:hover {
    color: var(--accent-ink);
  }
  .dex-clear:hover {
    color: var(--accent-ink);
    background: var(--inset);
  }
  .dex :deep(.dex-chip:hover:enabled:not(:focus)) {
    box-shadow: inset 0 0 0 1px var(--accent-ink);
  }
  .view-switch button:hover:not(:focus) {
    box-shadow: inset 0 0 0 1px currentColor;
  }
}
.dex-search-input:active {
  box-shadow: 0 1px var(--accent-ink);
}
.dex-clear:active {
  background: var(--key);
  color: var(--on-key);
}
.dex :deep(.dex-chip:active:enabled) {
  transform: scale(0.97);
}
.dex-search-input::-webkit-search-cancel-button {
  appearance: none;
}
kbd {
  position: absolute;
  inset-inline-end: 0.75rem;
  box-shadow: var(--seam);
  font: 500 0.8125rem/1.25rem var(--digits);
  border-radius: 3px;
  background: var(--inset);
  padding-inline: 0.375rem;
}
.dex-clear {
  color: var(--accent-ink);
  position: relative;
  justify-self: end;
}
.sort-key {
  grid-area: sort;
  justify-content: start;
  min-width: 0;
  white-space: nowrap;
}
.sort-key span {
  text-overflow: ellipsis;
  overflow: hidden;
}
.filter-key {
  grid-area: filter;
  display: none;
}
.dex-count {
  grid-area: count;
  min-width: max(13ch, calc(var(--count-width, 12ch) + 1ch));
  margin: 0;
  font: 500 0.875rem/1.25rem var(--digits);
  color: var(--ink);
  text-align: right;
  white-space: nowrap;
}
.dex-count span {
  display: inline-block;
  min-width: 4ch;
  text-align: start;
  white-space: pre;
}
.result-pages {
  position: absolute;
  inset-inline-end: 0;
  max-width: 100%;
  display: flex;
  gap: 0.5rem;
  background: var(--deck);
  padding: 4px;
}
.result-pages:not(:focus-within) {
  clip-path: inset(50%);
  pointer-events: none;
}
.result-pages button {
  padding-inline: 0.5rem;
}
.view-switch {
  grid-area: view;
  display: flex;
  background: var(--inset);
  border-radius: 8px;
  padding: 2px;
  box-shadow:
    inset 0 1px 3px #0003,
    inset 0 0 0 1px var(--rule),
    0 1px #ffffff55;
}
.view-switch button {
  min-height: 40px;
}
.view-switch [aria-pressed='true'] {
  color: var(--on-key);
  background: var(--key);
  box-shadow: var(--seam);
}
.workspace {
  align-items: start;
}
.filter-rail {
  position: sticky;
  top: var(--toolbar-height);
  padding: 0 5px 6px;
  margin-inline: -5px;
  max-height: calc(100cqh - var(--toolbar-height));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.results {
  min-width: 0;
  container: results / inline-size;
}
table {
  --table-columns: 4rem minmax(0, 1fr) 11.75rem 4rem repeat(6, 6.2%) 5.5rem;
  display: block;
  table-layout: fixed;
  width: 100%;
  border-spacing: 0;
}
thead {
  display: block;
  position: sticky;
  top: var(--toolbar-height);
  z-index: 4;
  background: linear-gradient(#ffffff0f, transparent), var(--rail);
  box-shadow: var(--seam);
  color: var(--on-rail);
  border-radius: var(--radius) var(--radius) 0 0;
}
thead tr {
  height: 2.75rem;
  align-items: center;
  display: grid;
  grid-template-columns: var(--table-columns);
}
th {
  padding: 0;
  text-align: center;
  font: 600 0.8125rem/1rem var(--digits);
  color: var(--rail-muted);
}
th button {
  width: 100%;
  height: 2.75rem;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 0.1875rem;
  color: var(--on-rail);
  position: relative;
  --ring: var(--contact);
  --ring-offset: -4px;
}
@media (hover: hover) and (pointer: fine) {
  th button:hover {
    background: var(--ink-soft);
    color: var(--signal);
    box-shadow: inset 0 -2px var(--signal);
  }
}
th.sorted button {
  color: var(--signal);
  box-shadow: inset 0 -3px var(--signal);
}
th button span {
  color: var(--signal);
  position: absolute;
  inset-inline-end: 0.25rem;
  font-size: 0.75rem;
}
.column-name button {
  padding-inline-start: 4.75rem;
  justify-content: start;
}
.dex-rows {
  display: block;
}
.cards .dex-rows {
  display: grid;
  grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  gap: var(--gap);
  align-content: start;
}
.dex-empty {
  padding: 3rem 1rem;
  text-align: center;
}
.dex-empty h2 {
  font: 700 1.5rem/1.875rem var(--display);
  overflow-wrap: anywhere;
}
.dex-loading {
  display: grid;
  gap: 1px;
  color: var(--rule);
}
.dex-loading.cards {
  grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  gap: var(--gap);
}
.show-results {
  min-width: 8rem;
  margin-inline-start: auto;
  font-variant-numeric: tabular-nums;
}
.replace-slots {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
}
.replace-slots button {
  justify-content: start;
}
.replace-slots img {
  image-rendering: pixelated;
}
@container results (width < 67rem) {
  table {
    --table-columns: 4rem minmax(0, 1fr) 5rem 3.5rem repeat(6, 6.2%) 5.5rem;
  }
}
@container results (width < 48rem) {
  table {
    --table-columns: minmax(0, 1fr) 2.75rem repeat(6, 7%) 5.5rem;
  }
  thead tr {
    grid-template-columns: 4rem minmax(0, 1fr) 2.75rem repeat(6, 7%) 5.5rem;
  }
  .column-name button {
    padding-inline-start: 0.5rem;
  }
  .column-gen {
    display: none;
  }
  th button span {
    position: static;
    font-size: 0.6875rem;
  }
}
@container results (34rem <= width < 39rem) {
  th:not(.column-id, .column-name) button span {
    position: absolute;
    inset: auto 0 0;
    line-height: 0.875rem;
  }
  th:not(.column-id, .column-name) button:has(span) {
    padding-bottom: 0.75rem;
  }
}
@container results (width < 34rem) {
  thead tr {
    grid-template-columns: 4rem minmax(0, 1fr) 2.75rem 5.5rem;
  }
  thead th:not(.column-id, .column-name, .column-bst, .action-heading) {
    display: none;
  }
  th button span {
    position: static;
  }
  th button:has(span) {
    padding-bottom: 0;
  }
}
@media (min-width: 85rem) and (min-height: 50rem) {
  .dex {
    --facet-width: 232px;
    --facet-gap: 24px;
    --toolbar-height: 84px;
    --art-height: 9.875rem;
    --sprite-size: 8.5rem;
  }
}
@container lcd (max-width: 69.99rem) or (max-height: 36.85rem) {
  .filter-rail {
    display: none;
  }
  .workspace {
    display: block;
  }
  .dex-toolbar {
    grid-template-columns: auto minmax(0, 1fr) auto 9rem auto auto;
    grid-template-areas: 'title search filter sort count view';
    gap: 0.5rem;
  }
  .filter-key {
    display: flex;
  }
  .filter-key,
  .sort-key {
    padding-inline: 0.5rem;
    position: relative;
  }
  .filter-key span {
    position: absolute;
    right: -4px;
    top: -4px;
    background: var(--key);
    color: var(--on-key);
    font: 600 0.75rem/1.125rem var(--digits);
    min-width: 1.125rem;
    border-radius: 1rem;
  }
}
@container lcd (max-width: 56rem) {
  .dex-toolbar {
    grid-template-columns: auto minmax(0, 1fr) auto 44px auto auto;
  }
  .sort-key {
    justify-content: center;
  }
  .sort-key span {
    display: none;
  }
}
@media (max-width: 48rem) {
  .dex {
    --toolbar-height: 104px;
    --art-height: 7.75rem;
    --sprite-size: 6.5rem;
  }
  .dex-toolbar {
    grid-template-columns: minmax(0, 1fr) auto 44px 44px;
    grid-template-rows: 44px 44px;
    grid-template-areas: 'title count view view' 'search search filter sort';
    padding-block: 4px 8px;
    gap: 4px;
  }
  .view-switch {
    justify-self: end;
    padding-block: 0;
  }
  .view-switch button {
    min-height: var(--hit);
  }
  .dex-count {
    font-size: 0.75rem;
  }
  .dex-search {
    padding-inline: 0.5rem 2.75rem;
    gap: 0.375rem;
  }
  .dex-search kbd {
    display: none;
  }
}
@media (max-width: 25rem) {
  .dex-toolbar h1 {
    font-size: 1.25rem;
    white-space: nowrap;
  }
}
@media (max-width: 22.75rem) {
  .dex-count {
    position: absolute;
    clip-path: inset(50%);
  }
  .dex-toolbar {
    grid-template-columns: minmax(0, 1fr) 0 44px 44px;
  }
}
@media (min-width: 26rem) and (max-height: 31.24rem) {
  .dex {
    --toolbar-height: 52px;
  }
  .dex-toolbar {
    grid-template-columns: minmax(0, 1fr) 44px 44px auto;
    grid-template-areas: 'search filter sort view';
    grid-template-rows: 44px;
    padding-block: 4px;
  }
  .dex-toolbar h1,
  .dex-count {
    position: absolute;
    clip-path: inset(50%);
  }
  .sort-key span {
    display: none;
  }
}
</style>
