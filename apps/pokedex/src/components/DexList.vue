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
import { useVirtualWindow } from '../use-virtual-window.js';
import { runViewTransition } from '../view-transition.js';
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
  /** The star's `view-transition-name` for the row whose favourite is animating. */
  readonly favoriteTransitionName?: ((id: number) => string | undefined) | undefined;
}>();

const emit = defineEmits<{
  readonly toggle: [id: number, favorite: boolean];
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

/** The active species, or `undefined` when the filter matched nothing. */
const active = computed(() => rows.value[activeIndex.value]);

function focusSearch(): void {
  searchRef.value?.focus();
  searchRef.value?.select();
}

function clearFilter(): void {
  filter.search = '';
  filter.type = null;
  filter.generation = null;
  activeIndex.value = 0;
}

/** Moves the keyboard cursor and keeps it on screen. */
function moveActive(delta: number): void {
  const last = rows.value.length - 1;
  const next = Math.min(Math.max(activeIndex.value + delta, 0), Math.max(0, last));
  activeIndex.value = next;
  virtual.scrollToIndex(next);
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
 * Applies a filter change inside a view transition, so the rows slide while the toolbar stays put
 * (`styles.css` names the scroll container `dex-list`). A generation change travels in the direction
 * of the dex, which is what makes stepping through the generations feel like paging.
 *
 * Typing does **not** go through here: a transition per keystroke would make the list strobe, and the
 * filter is instantaneous anyway because the list is already in memory.
 */
function applyFilter(change: () => void, direction: 'forward' | 'back' | 'none'): void {
  void runViewTransition(change, { direction });
}

function selectType(type: string | null): void {
  applyFilter(() => {
    filter.type = filter.type === type ? null : type;
  }, 'none');
}

function selectGeneration(generation: number | null): void {
  const current = filter.generation;
  const direction =
    generation === null || current === null || generation === current
      ? 'none'
      : generation > current
        ? 'forward'
        : 'back';
  applyFilter(() => {
    filter.generation = filter.generation === generation ? null : generation;
  }, direction);
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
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
          Clear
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
          All types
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
          All gens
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
        class="dex-rows"
        :style="{ height: `${virtual.totalHeight.value}px` }"
        data-testid="dex-rows"
      >
        <DexRow
          v-for="entry in windowRows"
          :key="entry.row.id"
          class="dex-row-window"
          :style="{ top: `${entry.index * ROW_HEIGHT}px`, height: `${ROW_HEIGHT}px` }"
          :species="entry.row"
          :position="entry.index"
          :active="entry.index === activeIndex"
          :favorite-transition-name="props.favoriteTransitionName?.(entry.row.id)"
          @toggle="(id, favorite) => emit('toggle', id, favorite)"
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
  gap: 0.5rem;
  /* The window's arithmetic reads this element's `clientHeight`: it has to be a **bounded** box, or
     the window would grow to the whole 1025-row spacer and the virtualization would be a lie. On a
     phone the bound comes from the shell's flex column (`+layout.vue`); on a wide screen from the
     `clamp()` height below. */
  min-height: 0;
}
.dex-toolbar {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.dex-search-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.dex-search {
  flex: 1 1 auto;
  display: block;
}
.dex-search-input {
  width: 100%;
  box-sizing: border-box;
  /* 16px keeps iOS Safari from zooming the whole page when the box is focused. */
  font-size: 16px;
  padding: 0.6rem 0.75rem;
  border: 1px solid rgb(0 0 0 / 20%);
  border-radius: 8px;
  background: transparent;
  color: inherit;
}
.dex-search-input::-webkit-search-cancel-button {
  appearance: none;
}
.dex-clear {
  border: none;
  background: none;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
  padding: 0.5rem;
}
.dex-count {
  margin: 0;
  font-size: 0.85em;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dex-chips {
  display: flex;
  gap: 0.3rem;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 0.1rem;
}
.dex-chips::-webkit-scrollbar {
  display: none;
}
.dex-chip {
  flex: 0 0 auto;
  border: 1px solid rgb(0 0 0 / 20%);
  border-radius: 999px;
  background: none;
  color: inherit;
  padding: 0.3rem 0.6rem;
  font-size: 0.78em;
  cursor: pointer;
}
.dex-chip.is-on {
  background: color-mix(in srgb, currentColor 18%, transparent);
  border-color: currentColor;
}
.dex-scroll {
  position: relative;
  overflow-y: auto;
  overscroll-behavior: contain;
  height: clamp(18rem, 62vh, 44rem);
  border-top: 1px solid rgb(0 0 0 / 10%);
}
.dex-rows {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dex-row-window {
  position: absolute;
  left: 0;
  right: 0;
}
.dex-empty {
  padding: 1rem;
  opacity: 0.7;
}
.dex-loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 48rem) {
  .dex-scroll {
    /* The shell is a flex column of `100dvh` on a phone, so the list takes the space between the
       header and the bottom bar and scrolls inside it. `min-height` is the floor for a very short
       viewport (a landscape phone), where scrolling the page a little is better than a 40px list. */
    height: auto;
    flex: 1 1 auto;
    min-height: 16rem;
  }
}
</style>
