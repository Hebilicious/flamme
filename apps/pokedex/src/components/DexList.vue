<script setup lang="ts">
/**
 * The dex list: search box, type and generation filters, and a windowed list of 1025 rows.
 *
 * Two decisions define it.
 *
 * **Filtering is local.** The route's document loads the whole dex once (one request, cached by the
 * local-first store), and every keystroke, type chip and generation chip filters that cached array
 * (`shared/dex-search.ts`). No keystroke sends a request, search works with the network gone, and
 * there is no debounce to tune: matching 1025 names takes well under a millisecond. The fixture API's
 * own `speciesList(search:, type:, generation:, limit:, offset:)` runs the same rules server-side for
 * clients that would rather page a filtered dex, and the two cannot disagree because they share the
 * module.
 *
 * **The list is windowed, not paginated.** All 1025 rows exist in the filtered array, and only the
 * rows intersecting the scroll viewport (plus overscan) are in the DOM, so scrolling from Bulbasaur
 * to Pecharunt stays one gesture without 1025 component instances. The arithmetic is
 * `src/use-virtual-window.ts`.
 *
 * ## What animates when the filter changes
 *
 * Nothing that is not the list. A generation or type change re-renders the same windowed rows with a
 * different set of species, so the rows themselves fade in with a short stagger; the toolbar, the
 * device's chrome and the scroll container do not move and no View Transition is started (the old
 * version slid the whole page, which said nothing about what had changed). The stagger is bounded to
 * the rows on screen: the window is a dozen rows, not 1025.
 *
 * ## What the list does for the scroll
 *
 * Every row whose sprite the list already knows is preloaded as soon as the window renders it
 * (`src/sprite-preload.ts`), including the rows just outside the viewport, so a fast fling lands on
 * decoded bitmaps instead of empty sprite panels.
 *
 * Keyboard navigation is on the search box: Down/Up move the active row, Home/End jump, Enter opens
 * it, Escape clears the query, and `/` focuses the box from anywhere on the page.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';

import {
  EMPTY_DEX_FILTER,
  filterDex,
  generationLabel,
  generationRegion,
} from '../../shared/dex-search.js';
import type { DexNode } from '../dex-types.js';
import { useSpeciesPrefetch } from '../prefetch.js';
import { preloadSprites } from '../sprite-preload.js';
import { useSpriteUrl } from '../sprite-url.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import DexRow from './DexRow.vue';
import Shimmer from './Shimmer.vue';

const props = defineProps<{
  /** Every species the route loaded, in dex order. */
  readonly nodes: readonly DexNode[];
  /** The type filter's options, from the API's own `Type` enum. */
  readonly types: readonly string[];
  /** The size of the whole dex, for the "N of M" label. */
  readonly total: number;
  /** `true` while the first page is still in flight. */
  readonly loading?: boolean | undefined;
  /** `true` for the row whose favourite write is in flight: its star pops. */
  readonly favoritePopping?: ((id: number) => boolean) | undefined;
}>();

const emit = defineEmits<{
  readonly toggle: [id: number, favorite: boolean];
  readonly remove: [id: number];
  readonly select: [id: number];
}>();

/** The filter controls, mutable: `DexFilter` is the read-only shape the shared rules take. */
interface MutableDexFilter {
  search: string;
  type: string | null;
  generation: number | null;
}

/** The fixed row height the window's arithmetic uses; the rows render at exactly this height. */
const ROW_HEIGHT = 72;

/**
 * How many rows beyond the viewport get their sprite warmed, in each direction.
 *
 * Six rows is a screenful at a flick's speed and small enough that the sprites the reader can
 * actually see are not queued behind a long tail of speculative requests: the browser opens at most
 * six connections per origin, and warming forty sprites on a jump to the far end of the dex made the
 * visible ones wait for the tail.
 */
const PRELOAD_AHEAD = 6;

/** The three filter controls, in one object so a chip can replace one field at a time. */
const filter = reactive<MutableDexFilter>({ ...EMPTY_DEX_FILTER });

/** The rows the current filter keeps, in dex order. */
const rows = computed(() => filterDex(props.nodes, filter));

/** The scroll container, the window's only browser input. */
const scrollRef = shallowRef<HTMLElement | null>(null);
const searchRef = shallowRef<HTMLInputElement | null>(null);

const virtual = useVirtualWindow({
  container: scrollRef,
  count: computed(() => rows.value.length),
  rowHeight: ROW_HEIGHT,
  overscan: 6,
});

/**
 * Bumped by a filter change only, and used as the row list's `key`: remounting that one element is
 * what replays the fade-in on the rows, and it is why scrolling (which changes `windowRows` without
 * touching this) never animates anything.
 */
const filterEpoch = ref(0);

/** The row the keyboard is on. Always a valid index into `rows`. */
const activeIndex = ref(0);

// A filter that shrinks the list must not leave the cursor past its end.
watch(rows, () => {
  if (activeIndex.value >= rows.value.length) {
    activeIndex.value = Math.max(0, rows.value.length - 1);
  }
});

/** How many species each generation holds, for the chips' counts. */
const generationCounts = computed(() => {
  const counts = new Map<number, number>();
  for (const node of props.nodes) {
    counts.set(node.generation, (counts.get(node.generation) ?? 0) + 1);
  }
  return counts;
});

/** How many species carry each type, for the chips' counts. */
const typeCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const node of props.nodes) {
    for (const type of node.types) {
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
  }
  return counts;
});

/** The generations the loaded dex actually covers, in order. */
const generations = computed(() =>
  [...generationCounts.value.keys()].toSorted((left, right) => left - right),
);

const filtered = computed(
  () => filter.search.trim() !== '' || filter.type !== null || filter.generation !== null,
);

/** The rows the window actually renders, paired with their index in the filtered list. */
const windowRows = computed(() =>
  virtual.indexes.value.flatMap((index) => {
    const row = rows.value[index];
    return row === undefined ? [] : [{ row, index }];
  }),
);

/** The sprite URL reader: `sprites.front` lives behind the row's `SpriteInfo` fragment. */
const spriteUrlOf = useSpriteUrl();

/**
 * How long the list waits after the last scroll step before it warms anything.
 *
 * Preloading *during* a fling is worse than not preloading at all: forty wheel steps cross four
 * hundred species, and four hundred speculative requests queue ahead of the twenty sprites the reader
 * is actually looking at (`Sprite` has the same rule for the rows' own images, with the same dwell).
 * A reader who is scrolling is not reading; a reader who has stopped is, and 120ms after they stop
 * the rows either side of the viewport are on their way.
 */
const SETTLE_MS = 120;

/**
 * Warms the sprites of the rows about to enter the viewport, in both directions, once the scroll has
 * settled. `preloadSprite` de-duplicates, so a pass only pays for the rows that are new to it, and
 * the range is bounded: the viewport plus {@link PRELOAD_AHEAD} rows, not the dex.
 */
let settle: ReturnType<typeof setTimeout> | null = null;

function warmAroundViewport(): void {
  const indexes = virtual.indexes.value;
  if (indexes.length === 0) {
    return;
  }
  const start = indexes[0] ?? 0;
  const end = indexes[indexes.length - 1] ?? 0;
  const first = Math.max(0, start - PRELOAD_AHEAD);
  const last = Math.min(rows.value.length - 1, end + PRELOAD_AHEAD);
  const urls: string[] = [];
  for (let index = first; index <= last; index += 1) {
    const reference = rows.value[index]?.[' $fragments'].SpriteInfo;
    const url = spriteUrlOf(reference);
    if (url !== null) {
      urls.push(url);
    }
  }
  preloadSprites(urls);
}

watch(
  [windowRows, rows],
  () => {
    if (settle !== null) {
      clearTimeout(settle);
    }
    settle = setTimeout(() => {
      settle = null;
      warmAroundViewport();
    }, SETTLE_MS);
  },
  { immediate: true },
);

/** The active species, or `undefined` when the filter matched nothing. */
const active = computed(() => rows.value[activeIndex.value]);

/**
 * Warms the page of the row the keyboard cursor lands on: Enter opens that row, and the read behind
 * it is the one that can be slow, so it is started while the reader is still holding the key. This
 * is deliberately *not* a watcher on the active row: a filter change moves the cursor too, and
 * filtering must stay a local array operation with no request of any kind.
 */
const prefetchSpecies = useSpeciesPrefetch();

function focusSearch(): void {
  searchRef.value?.focus();
  searchRef.value?.select();
}

function clearFilter(): void {
  filter.search = '';
  filter.type = null;
  filter.generation = null;
  activeIndex.value = 0;
  filterEpoch.value += 1;
}

/** Moves the keyboard cursor and keeps it on screen. */
function moveActive(delta: number): void {
  const last = rows.value.length - 1;
  const next = Math.min(Math.max(activeIndex.value + delta, 0), Math.max(0, last));
  activeIndex.value = next;
  virtual.scrollToIndex(next);
  const row = rows.value[next];
  if (row !== undefined) {
    void prefetchSpecies(row.id);
  }
}

function onSearchKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      moveActive(1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      moveActive(-1);
      break;
    case 'Home':
      event.preventDefault();
      moveActive(-rows.value.length);
      break;
    case 'End':
      event.preventDefault();
      moveActive(rows.value.length);
      break;
    case 'Enter': {
      event.preventDefault();
      const row = active.value;
      if (row !== undefined) {
        emit('select', row.id);
      }
      break;
    }
    case 'Escape':
      event.preventDefault();
      if (filter.search === '') {
        clearFilter();
      } else {
        filter.search = '';
      }
      break;
    default:
      break;
  }
}

/** `/` jumps to the search box, the shortcut a list like this is expected to have. */
function onWindowKeydown(event: KeyboardEvent): void {
  const target = event.target;
  const typing =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable);
  if (event.key === '/' && !typing) {
    event.preventDefault();
    focusSearch();
  }
}

/**
 * Applies a filter change. It bumps {@link filterEpoch}, which remounts the row list and replays its
 * own fade-in: the rows are what changed, so the rows are what animates. There is no transition, no
 * direction and no movement of the toolbar.
 *
 * Typing does **not** go through here: a fade per keystroke would make the list strobe, and the
 * filter is instantaneous anyway because the list is already in memory.
 */
function applyFilter(change: () => void): void {
  change();
  filterEpoch.value += 1;
}

function selectType(type: string | null): void {
  applyFilter(() => {
    filter.type = filter.type === type ? null : type;
  });
}

function selectGeneration(generation: number | null): void {
  applyFilter(() => {
    filter.generation = filter.generation === generation ? null : generation;
  });
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  // a pending warm must not fire after the list is gone
  if (settle !== null) {
    clearTimeout(settle);
    settle = null;
  }
});

defineExpose({ focusSearch });
</script>

<template>
  <section class="dex">
    <div class="dex-toolbar">
      <div class="dex-search-row">
        <label class="dex-search">
          <span class="visually-hidden">Search the dex</span>
          <input
            ref="searchRef"
            v-model="filter.search"
            class="dex-search-input"
            type="search"
            name="dex-search"
            placeholder="Search name or number"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="search"
            data-testid="dex-search"
            @keydown="onSearchKeydown"
          />
        </label>
        <button
          v-if="filtered"
          type="button"
          class="dex-clear"
          data-testid="dex-clear"
          @click="clearFilter()"
        >
          clear
        </button>
        <p class="dex-count" data-testid="dex-count" aria-live="polite">
          {{ rows.length }} of {{ props.total }}
        </p>
      </div>

      <div class="dex-chips" role="group" aria-label="Filter by type">
        <button
          type="button"
          class="dex-chip"
          :class="{ 'is-on': filter.type === null }"
          :aria-pressed="filter.type === null"
          data-testid="dex-type-all"
          @click="selectType(null)"
        >
          all types
        </button>
        <button
          v-for="type in props.types"
          :key="type"
          type="button"
          class="dex-chip"
          :class="{ 'is-on': filter.type === type }"
          :aria-pressed="filter.type === type"
          :title="`${type}: ${typeCounts.get(type) ?? 0} species`"
          :data-testid="`dex-type-${type.toLowerCase()}`"
          @click="selectType(type)"
        >
          {{ type }}
        </button>
      </div>

      <div class="dex-chips" role="group" aria-label="Filter by generation">
        <button
          type="button"
          class="dex-chip"
          :class="{ 'is-on': filter.generation === null }"
          :aria-pressed="filter.generation === null"
          data-testid="dex-gen-all"
          @click="selectGeneration(null)"
        >
          all gens
        </button>
        <button
          v-for="generation in generations"
          :key="generation"
          type="button"
          class="dex-chip"
          :class="{ 'is-on': filter.generation === generation }"
          :aria-pressed="filter.generation === generation"
          :title="`${generationRegion(generation)}: ${generationCounts.get(generation) ?? 0} species`"
          :data-testid="`dex-gen-${generation}`"
          @click="selectGeneration(generation)"
        >
          {{ generationLabel(generation) }}
        </button>
      </div>
    </div>

    <div
      ref="scrollRef"
      class="dex-scroll"
      data-testid="dex-scroll"
      role="region"
      aria-label="Pokédex"
    >
      <div v-if="props.loading === true && props.nodes.length === 0" class="dex-loading">
        <Shimmer width="100%" height="3rem" />
        <Shimmer width="100%" height="3rem" />
        <Shimmer width="100%" height="3rem" />
      </div>
      <p v-else-if="rows.length === 0" class="dex-empty" data-testid="dex-empty">
        No Pokémon match {{ filter.search.trim() === '' ? 'these filters' : `“${filter.search}”` }}.
      </p>
      <ul
        v-else
        :key="filterEpoch"
        class="dex-rows"
        :style="{ height: `${virtual.totalHeight.value}px` }"
        data-testid="dex-rows"
      >
        <DexRow
          v-for="entry in windowRows"
          :key="entry.row.id"
          class="dex-row-window"
          :style="{
            top: `${entry.index * ROW_HEIGHT}px`,
            height: `${ROW_HEIGHT}px`,
            '--row-order': entry.index - (windowRows[0]?.index ?? 0),
          }"
          :species="entry.row"
          :position="entry.index"
          :active="entry.index === activeIndex"
          :favorite-popping="props.favoritePopping?.(entry.row.id)"
          @toggle="(id, favorite) => emit('toggle', id, favorite)"
          @remove="(id) => emit('remove', id)"
        />
      </ul>
    </div>
  </section>
</template>

<style scoped>
.dex {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.5rem 0.6rem 0;
  /* The window's arithmetic reads this element's `clientHeight`: it has to be a **bounded** box, or
     the window would grow to the whole 1025-row spacer and the virtualization would be a lie. The
     bound comes from the shell: the LCD is a definite-height flex column (`+layout.vue`) and this
     section takes the space the toolbar leaves. */
  min-height: 0;
}
.dex-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 0.3rem;
}
.dex-search-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.dex-search {
  flex: 1 1 auto;
  display: block;
  min-width: 0;
}
.dex-search-input {
  width: 100%;
  /* 16px keeps iOS Safari from zooming the whole page when the box is focused. */
  font-size: 16px;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 55%);
  color: var(--ink);
  font-family: var(--readout);
  font-size: 1.35rem;
  line-height: 1.3;
}
.dex-search-input::placeholder {
  color: rgb(0 0 0 / 45%);
}
.dex-search-input::-webkit-search-cancel-button {
  appearance: none;
}
.dex-clear {
  flex: 0 0 auto;
  padding: 0.15rem 0.6rem;
  border: 2px solid var(--outline);
  border-radius: 3px;
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1.1rem;
  line-height: 1.4;
  cursor: pointer;
}
.dex-count {
  flex: 0 0 auto;
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/*
 * The chips **wrap**. They used to be a sideways rail with its scrollbar hidden (`overflow-x: auto`
 * plus `scrollbar-width: none`), which is the one shape this shell must not have: the type rail is
 * 1171px wide in a 1092px row at 1280x900 and far wider on a phone, so the chips that did not fit
 * were unreachable behind an affordance that was not drawn. Wrapping keeps every filter visible and
 * leaves the shell with no horizontal overflow anywhere (`test/browser-checks.ts` asserts that).
 */
.dex-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
/* The original's small slabs: black, VT323, a bevel on two edges; the active one is an LCD. */
.dex-chip {
  flex: 0 0 auto;
  padding: 0.1rem 0.5rem;
  border: 2px solid var(--outline);
  border-top-color: var(--ink-soft);
  border-right-color: var(--ink-soft);
  border-radius: 3px;
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1.05rem;
  line-height: 1.35;
  text-transform: capitalize;
  cursor: pointer;
}
.dex-chip.is-on {
  border-color: var(--lcd-border);
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  color: var(--ink);
}
/*
 * The one scrolling box in the app. It fills the LCD under the toolbar at every size: the shell
 * already bounds it, so no `clamp()` height is needed and the list is as tall as the device.
 */
.dex-scroll {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-top: 2px solid rgb(0 0 0 / 25%);
}
.dex-rows {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* The rows are what a filter changes, so the rows are what fades in. */
.dex-rows > * {
  animation: row-in 220ms ease both;
  animation-delay: calc(var(--row-order, 0) * 18ms);
}
@keyframes row-in {
  from {
    opacity: 0;
    transform: translateY(-0.4rem);
  }
}
.dex-row-window {
  position: absolute;
  left: 0;
  right: 0;
}
.dex-empty {
  margin: 0;
  padding: 1rem;
  font-family: var(--readout);
  font-size: 1.3rem;
}
.dex-loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0.5rem;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (prefers-reduced-motion: reduce) {
  .dex-rows > * {
    animation: none;
  }
}
</style>
