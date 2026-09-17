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
 * Nothing. The rows are what a filter changes, and a row that fades in while the reader is scrolling
 * is a row that reads as missing: the version before this one gave every windowed row a staggered
 * `row-in` fade, so a fling showed a screenful of half-transparent rows and the rows that scrolled
 * into view faded in over a checker placeholder. A windowed list is scrolled content and behaves like
 * it: the rows are simply there, at full opacity, whether they were filtered in or scrolled in. The
 * toolbar, the device's chrome and the scroll container do not move, and no View Transition is
 * started (the old version slid the whole page, which said nothing about what had changed).
 *
 * ## What the list does for the scroll
 *
 * Every row the window renders renders its `<img>` in the same pass (see {@link nearViewport}): a row
 * that becomes visible is never left with a checker for a sprite nobody asked for, which is what a
 * fling used to show — the `IntersectionObserver` that was supposed to request the image had not
 * fired yet for the rows already on screen. The rows **beyond** the rendered window have their
 * sprites warmed *in order, with bounded concurrency* (`src/sprite-preload.ts`), and the window it is
 * given replaces the previous one, so a fling cannot leave the rows it passed queued ahead of the
 * rows on screen. The warm is scheduled on the frame's own animation callback, coalescing a burst of
 * scroll events into one pass: it advances **during** the scroll, not after it settles.
 *
 * The window is also what the reader returns to. The list unmounts when a species screen opens, so
 * without remembering it every trip to a species and back started at the top of the dex; the list now
 * records its window as it moves (`src/dex-scroll.ts`) and, when it arrives from a species screen,
 * scrolls that species' row into view before the browser captures the new screen — which is what both
 * puts the reader back in their place and gives the return morph a row plate to name
 * (`isSpriteSlotTarget`). A fresh visit with no memory still starts at the top.
 *
 * Keyboard navigation is on the search box: Down/Up move the active row, Home/End jump, Enter opens
 * it, Escape clears the query, and `/` focuses the box from anywhere on the page.
 *
 * ## The filter is the URL
 *
 * `q`, `type` and `gen` are the reader's three filters and they live in the route's query
 * (`src/dex-query.ts`), not in this component: `/dex?q=pika&type=electric&gen=1` is a view that can be
 * shared, bookmarked, reloaded and returned to with the back button. The inputs read the query, and a
 * change writes it — `router.replace` while the reader is typing (a history entry per keystroke would
 * make Back undo letters), `router.push` for a chip or the Clear control, which are discrete choices
 * the reader expects to be able to step back from. Empty and default values are omitted, so the
 * canonical URL of the unfiltered list is `/dex`, and a value the URL carries that the loaded dex does
 * not offer is no choice at all rather than a filter that keeps nothing.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';

import {
  filterDex,
  generationLabel,
  generationRegion,
  type DexFilter,
} from '../../shared/dex-search.js';
import type { DexNode } from '../dex-types.js';
import {
  dexFilterFromQuery,
  dexQueryFromFilter,
} from '../dex-query.js';
import { rememberDexPosition, rememberedDexPosition } from '../dex-scroll.js';
import { sameQuery } from '../query-value.js';
import { useSpeciesPrefetch } from '../prefetch.js';
import { preloadRest, preloadWindow } from '../sprite-preload.js';
import { SPRITE_SLOT_NAME, spriteSlotSource, spriteSlotTarget } from '../sprite-slot.js';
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

/** The fixed row height the window's arithmetic uses; the rows render at exactly this height. */
const ROW_HEIGHT = 72;

/**
 * How many rows either side of the viewport the list warms.
 *
 * A fast scroll moves about a viewport (a dozen rows) per frame, so a warm window of six rows is
 * always behind the reader: measured, a 15-step fling showed checkerboards at every step even though
 * every row had its `<img>`, because the bytes were still being fetched as the rows arrived. The whole
 * sprite set is 1.93 MB across 1025 files, so the window can simply be large: three hundred rows is
 * around 300 KB, and the preloader fetches them with six requests in flight in a nearest-first order
 * (`src/sprite-preload.ts`).
 *
 * Three hundred rows **each way**, not a large margin ahead and a token one behind: a flick back is
 * the same gesture as a flick on, and a reader who lands deep in the dex (the window there looks
 * forward) and then turns around has to be covered by what was already warmed. Measured with sixty
 * rows behind, that fling found seven undecoded sprites mid-gesture.
 */
const PRELOAD_REACH = 250;

/** How long the scroll must be still before the remainder of the list is warmed at idle. */
const SETTLE_MS = 160;

/**
 * How many rows either side of the viewport render their `<img>` in this frame.
 *
 * The rows the reader can see are not warmed, they are **loaded**: the window is the near set, and a
 * row inside it renders its image as it enters the DOM, with no observer round trip and no dwell.
 * The margin is the window's own overscan, so **every rendered row is eager** and the scroller can
 * never hold a checker for a sprite nobody asked for. The rows beyond the rendered window are the
 * preloader's job (`src/sprite-preload.ts`), which is where the network stays bounded.
 */
const EAGER_AHEAD = 6;

/**
 * The route, which is where the three filter controls live (`src/dex-query.ts`), and the router the
 * changes are written through.
 */
const route = useRoute();
const router = useRouter();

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

/**
 * The reader's filter: the route's query, read through the write that is still in flight.
 *
 * It is a `computed`, not a mutable object: the URL is the state, so a filter change is a navigation
 * (`writeFilter`) and this is what the navigation produces. A type the API does not offer, or a
 * generation the loaded dex does not cover, is **no choice** — a pasted URL with a stale or invented
 * value lands on the whole dex rather than on an empty list, and nothing writes the URL back (the
 * reader's URL is left exactly as it was).
 *
 * The one qualification is a write the router has not committed yet ({@link pendingFilter}), which is
 * an acknowledgement rather than a second source of truth. vue-router exposes no in-flight target, and
 * the navigation that carries a keystroke settles a task or two after the keystroke; without the
 * overlay two things go visibly wrong in that window — a re-render patches the box back to the
 * previous query (a dropped character), and a second press merges against the *old* query (Clear
 * followed by a chip resurrects the search Clear removed). The overlay is dropped the instant the URL
 * spells it, and it never outlives the component.
 */
const routedFilter = computed<DexFilter>(() =>
  dexFilterFromQuery(route.query, { types: props.types, generations: generations.value }),
);

/** The filter the reader has asked for and the router has not committed yet, if any. */
const pendingFilter = shallowRef<DexFilter | null>(null);

const filter = computed<DexFilter>(() => pendingFilter.value ?? routedFilter.value);

/** The query a filter spells, as this component writes it. */
function queryOf(next: DexFilter): LocationQueryRaw {
  return dexQueryFromFilter(route.query, next);
}

// The write is settled once the route's query is the one it asked for: from then on the URL is the
// whole truth again and the overlay has nothing left to say.
watch(
  () => route.query,
  () => {
    const pending = pendingFilter.value;
    if (pending !== null && sameQuery(route.query, queryOf(pending))) {
      pendingFilter.value = null;
    }
  },
);

/** The generation a species link from this list carries: the reader's choice, or nothing. */
const chosenGeneration = computed(() => filter.value.generation);

/** The chunk of the list the reader's filters keep, in dex order. */
const rows = computed(() => filterDex(props.nodes, filter.value));

/** The scroll container, the window's only browser input. */
const scrollRef = shallowRef<HTMLElement | null>(null);
const searchRef = shallowRef<HTMLInputElement | null>(null);

const virtual = useVirtualWindow({
  container: scrollRef,
  count: computed(() => rows.value.length),
  rowHeight: ROW_HEIGHT,
  // The rendered window's overscan and `EAGER_AHEAD` are the same number on purpose: every row in
  // the DOM is a row the reader is at or near, so every one of them renders its image (see
  // `nearViewport`).
  overscan: 6,
});

/**
 * The species the list has to reveal as it arrives: the one the reader was on, for a move back from a
 * species screen (`spriteSlotTarget`, `src/sprite-slot.ts`). It is read **once**, at setup, because
 * the module clears it when the move's transition ends and the rows may arrive after that.
 */
const revealId = spriteSlotTarget.value;

/** `true` once the remembered position has been applied. One arrival, one restore. */
let restored = false;

/** Centres one row in the scroll container, so the reader sees the rows around it. */
function centreRow(index: number): void {
  const element = scrollRef.value;
  if (element === null) {
    return;
  }
  const height = element.clientHeight > 0 ? element.clientHeight : ROW_HEIGHT;
  element.scrollTop = Math.max(0, index * ROW_HEIGHT - (height - ROW_HEIGHT) / 2);
  virtual.update();
}

/**
 * Puts the reader back where they were, once, as soon as the list has rows to scroll.
 *
 * The species the reader is coming back from is the target (`revealId`), because that is the row the
 * return morph has to shrink the hero into (`isSpriteSlotTarget`) as well as the row the reader
 * recognises. The remembered offset is the fallback, for a memory whose species the reader's filters
 * no longer keep. With no memory at all (a fresh visit to `/dex`) both are absent and the list starts
 * at the top, which is the documented default.
 */
function restorePosition(): void {
  if (restored || scrollRef.value === null || rows.value.length === 0) {
    return;
  }
  restored = true;
  const index = revealId === null ? -1 : rows.value.findIndex((row) => row.id === revealId);
  if (index >= 0) {
    centreRow(index);
    return;
  }
  const memory = rememberedDexPosition();
  if (memory !== null) {
    scrollRef.value.scrollTop = memory.offset;
    virtual.update();
  }
}

onMounted(restorePosition);
// a list whose rows arrive after it mounted (a cold read) still restores: the reveal is view state,
// not something the route's document has to be there for
watch(rows, restorePosition);

/**
 * Remembers the window the reader is looking at, on every move of it.
 *
 * The rows the viewport shows are the list's whole state as far as the reader is concerned: the first
 * one is what they recognise, and its offset is where the window sat. Both are recorded, because a
 * filter that no longer keeps the species has to fall back to the offset.
 */
watch(
  () => virtual.firstVisible.value,
  (first) => {
    rememberDexPosition(first * ROW_HEIGHT, rows.value[first]?.id ?? null);
  },
);

/**
 * Bumped by a filter change only, and used as the row list's `key`.
 *
 * The remount is the list's own identity change (the rows are a different set of species), not an
 * animation cue: nothing in this list animates a filter change, so the new list paints at once.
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

/**
 * `true` when a control is actually filtering, which is what the Clear button and the empty state read.
 * It follows the **narrowed** filter, so an unknown value in the URL neither shows a Clear button nor
 * claims the list is filtered.
 */
const filtered = computed(
  () => filter.value.search.trim() !== '' || filter.value.type !== null || filter.value.generation !== null,
);

/**
 * Writes the next filter into the route's query, in the mode the change deserves.
 *
 * `replace` while the reader types: a history entry per keystroke would make Back undo letters, and
 * the reader's Back should undo the *view* changes they made deliberately. `push` for a chip and for
 * Clear: those are discrete choices, and stepping back through them is exactly what a reader expects.
 *
 * A write that would not change the query is not a navigation at all: pressing the chip that is
 * already on, or typing a character an unknown `?type=` had made inert, must not add history entries.
 *
 * The whole filter is written, never a field merged from the URL: the filter the reader sees is what
 * goes into the query, so two writes in one tick (Clear, then a chip) cannot combine a fresh choice
 * with a value the first write had already removed.
 */
function writeFilter(next: DexFilter, mode: 'replace' | 'push'): void {
  pendingFilter.value = next;
  const query = queryOf(next);
  if (sameQuery(route.query, query)) {
    return;
  }
  void (mode === 'replace' ? router.replace({ query }) : router.push({ query }));
}

/** The filter with one field replaced, for the handlers below. */
function withChange(change: Partial<DexFilter>): DexFilter {
  return { ...filter.value, ...change };
}

/**
 * The search box's input: the box's own text goes into the URL as it is typed.
 *
 * `filter.search` is read back from the query, so the input is `:value`-bound rather than `v-model`:
 * the URL is the one writer, and the box renders what it holds.
 */
function onSearchInput(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    writeFilter(withChange({ search: target.value }), 'replace');
  }
}

/** A type chip: the chosen type, or `null` when the reader presses the chosen one again. */
function selectType(type: string | null): void {
  writeFilter(withChange({ type: type === filter.value.type ? null : type }), 'push');
}

/** A generation chip: `null` clears the choice, a generation toggles it. */
function selectGeneration(generation: number | null): void {
  writeFilter(
    withChange({
      generation: generation === null || filter.value.generation === generation ? null : generation,
    }),
    'push',
  );
}

/** The Clear control: every filter back to the default, which is an empty query. */
function clearFilter(): void {
  writeFilter({ search: '', type: null, generation: null }, 'push');
  activeIndex.value = 0;
}

/**
 * Bumped by a **discrete** filter change only (the declaration is above, next to the window): the
 * remount is the list's identity change, and typing does not go through it — a remount per keystroke
 * is a strobe — which is why it follows the type and the generation rather than the whole filter.
 */
watch([() => filter.value.type, () => filter.value.generation], () => {
  filterEpoch.value += 1;
});

/** The rows the window actually renders, paired with their index in the filtered list. */
const windowRows = computed(() =>
  virtual.indexes.value.flatMap((index) => {
    const row = rows.value[index];
    return row === undefined ? [] : [{ row, index }];
  }),
);

/**
 * The sprite URL reader: `sprites.front` lives behind the row's `SpriteInfo` fragment.
 */
const spriteUrlOf = useSpriteUrl();

/** `true` while the reader is moving down the dex, which is the direction the window looks. */
const scrollingForward = ref(true);
let previousStart = 0;

watch(
  () => virtual.start.value,
  (start) => {
    if (start !== previousStart) {
      scrollingForward.value = start > previousStart;
      previousStart = start;
    }
  },
);

/** The sprite URLs of one index range, in order, skipping the rows the filter kept out. */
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

/** The first and last row index the scroll window covers. */
function windowRange(): { readonly first: number; readonly last: number } {
  return {
    first: Math.max(0, virtual.start.value - PRELOAD_REACH),
    last: Math.min(rows.value.length - 1, virtual.end.value - 1 + PRELOAD_REACH),
  };
}

/**
 * How many rows one ring of the warm order holds: about a screenful, so the rows the reader is about
 * to see are the first requests and a reader who turns around is covered by the next ring or two.
 */
const RING = 64;

/** An interval of row indices, inclusive. */
interface RowRange {
  readonly first: number;
  readonly last: number;
}

/**
 * One stretch of rows' sprite URLs, **nearest first**, in rings of {@link RING}, out to `reach` rows
 * either side of the viewport.
 *
 * Order is the point of the queue. The reader sees the rows at the viewport's edge next, so a fling's
 * rows are the first requests, and the far end of the margin is last. The rings alternate between the
 * two directions — first ring of the direction of travel, first ring of the other, second ring of the
 * direction of travel, and so on — which is what covers a reader who turns around: a sweep that went
 * all the way in one direction would leave the rows behind them for last. Measured with a
 * one-directional order, a reader who landed deep in the dex and flung 166 rows back up found seven
 * sprites still undecoded; with rings, none.
 */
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

/**
 * The scroll window's sprites: {@link PRELOAD_REACH} rows either side of the rendered window.
 */
function windowUrls(): string[] {
  const range = windowRange();
  const from = virtual.start.value;
  const to = Math.max(from, virtual.end.value - 1);
  return ringUrls({ first: to + 1, last: range.last }, { first: range.first, last: from - 1 });
}

/**
 * Warms the sprites of the scroll window, in order, on every window change.
 *
 * There is no debounce and the warm runs **during** the scroll, on the frame's own animation callback:
 * the scroll handler already recomputes the window synchronously (the rows have to be in the DOM for
 * the frame that is about to paint), and this schedules the speculative warm for the same frame,
 * coalescing a burst of scroll events into one pass. A warm that waited for the scroll to settle was a
 * warm that started after the reader had already looked at the rows.
 *
 * It also schedules the idle warm of everything else, so a list that has stopped moving ends up with
 * the whole set.
 */
function warmAroundViewport(): void {
  preloadWindow(windowUrls());
  scheduleIdleWarm();
}

/**
 * The rows the window does not cover, warmed once the scroll has been still for {@link SETTLE_MS}.
 *
 * Same ring order as the window, continued from its two edges outwards. The whole sprite set is under
 * 2 MB, so the remainder of a settled list is a small, bounded, low-priority tail — and after it has
 * run, a fling in either direction is a cache hit rather than a fetch.
 */
function warmRemainder(): void {
  const range = windowRange();
  const length = rows.value.length;
  preloadRest(ringUrls({ first: range.last + 1, last: length - 1 }, { first: 0, last: range.first - 1 }));
}

/** The pending idle warm, which every scroll frame postpones. */
let settleTimer: ReturnType<typeof setTimeout> | null = null;

/** Schedules the idle warm of the rows outside the window, once the scroll settles. */
function scheduleIdleWarm(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
  }
  settleTimer = setTimeout(() => {
    settleTimer = null;
    const run = (): void => {
      warmRemainder();
    };
    // `requestIdleCallback` where the browser has it: the remainder is by definition not urgent, and
    // it must never hold up a frame the reader is waiting for
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(run, { timeout: 500 });
    } else {
      run();
    }
  }, SETTLE_MS);
}

/** The pending warm pass, if one is scheduled for this frame. */
let warmFrame = 0;

/** Coalesces every window change in one frame into a single warm pass. */
function scheduleWarm(): void {
  if (warmFrame !== 0) {
    return;
  }
  warmFrame = requestAnimationFrame(() => {
    warmFrame = 0;
    warmAroundViewport();
  });
}

watch([windowRows, rows], scheduleWarm, { immediate: true });

onBeforeUnmount(() => {
  if (warmFrame !== 0) {
    cancelAnimationFrame(warmFrame);
    warmFrame = 0;
  }
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
});

/**
 * `true` when the row at `index` has to render its image in this frame: it intersects the viewport,
 * or is within {@link EAGER_AHEAD} rows of it.
 *
 * This is the list's half of the "a visible row is never imageless" rule (`Sprite.vue` renders its
 * `<img>` the moment this is true, rather than waiting for an `IntersectionObserver` callback that a
 * continuous scroll does not deliver in time). Every index `windowRows` hands to the template passes
 * this, so the scroller never holds a row that is waiting for an image it has not asked for.
 */
function nearViewport(index: number): boolean {
  return (
    index >= virtual.firstVisible.value - EAGER_AHEAD &&
    index < virtual.lastVisible.value + EAGER_AHEAD
  );
}

/**
 * `true` when the reader can actually see the row at `index`.
 *
 * Only these rows may carry a `view-transition-name`: the transition overlay paints a named element
 * unclipped, so a row the scroll container has clipped away would fly over the device's chrome (see
 * `DexRow`'s `transitionName`). Naming the source row alone makes that impossible by construction, and
 * `src/sprite-slot.ts` is where the name itself and the measured morph are decided.
 */
function onScreen(index: number): boolean {
  return index >= virtual.firstVisible.value && index < virtual.lastVisible.value;
}

/**
 * `true` when this row is the sprite slot the reader is leaving: the row the app measured and named in
 * `prepareSpriteMorph`, and one the reader can see.
 */
function isSpriteSlotSource(index: number): boolean {
  return onScreen(index) && rows.value[index]?.id === spriteSlotSource.value;
}

/**
 * `true` when this row is the sprite slot the move is **arriving** at: the row of the species the
 * reader is leaving, for a move back to the list (`spriteSlotTarget`, `src/sprite-slot.ts`).
 *
 * It is the other half of the shared element. A dex → species move grows a row's plate into the hero;
 * the return shrinks that hero back into the row it came from, and the browser can only interpolate
 * the group's box between the two plates if each side names one. The source side names the hero (it
 * always wears the name), so this is the destination side, and the scroll restore below is what makes
 * the row exist and be on screen in the frame the browser captures.
 */
function isSpriteSlotTarget(index: number): boolean {
  return onScreen(index) && rows.value[index]?.id === spriteSlotTarget.value;
}

/** `true` when this row wears the app's one shared name, from either end of a move. */
function isSpriteSlot(index: number): boolean {
  return isSpriteSlotSource(index) || isSpriteSlotTarget(index);
}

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
      // Escape is part of the typing flow, so it rewrites the URL rather than adding a history entry:
      // the reader's Back should step between views, not between cleared boxes.
      if (filter.value.search === '') {
        writeFilter({ search: '', type: null, generation: null }, 'replace');
        activeIndex.value = 0;
      } else {
        writeFilter(withChange({ search: '' }), 'replace');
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
            :value="filter.search"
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
            @input="onSearchInput"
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
        <p
          class="dex-count"
          data-testid="dex-count"
          aria-live="polite"
          :style="{ '--count-width': `${String(props.total).length * 2 + ' of '.length}ch` }"
        >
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
          }"
          :species="entry.row"
          :position="entry.index"
          :active="entry.index === activeIndex"
          :transition-name="isSpriteSlot(entry.index) ? SPRITE_SLOT_NAME : undefined"
          :eager="nearViewport(entry.index)"
          :species-generation="chosenGeneration"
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
/* The search box lights its own frame under the pointer (its focus ring is the global one). */
.dex-search-input:hover {
  border-color: var(--lcd-border);
  background: rgb(255 255 255 / 75%);
}
/* Holding the pointer down in the box whiten it, the field's own version of the app's press. */
.dex-search-input:active {
  background: #fff;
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
/* A black slab, so it lifts the way the lid's slabs and the filter chips do. */
.dex-clear:hover {
  background: var(--ink-soft);
  border-color: var(--shell-light);
}
.dex-clear:active {
  background: var(--shell-deep);
  transform: translateY(1px);
}
/*
 * The counter's box is **fixed**, not fitted to its text: `1025 of 1025` is two characters wider
 * than `1 of 1025`, and a chip that followed its text moved the search box beside it on every
 * keystroke. `--count-width` (from the total's digit count) is the widest text the chip can ever
 * hold, in `ch` units, and the text is right-aligned inside the box.
 *
 * The extra `1ch` is not padding, it is the difference between "reserved" and "almost reserved":
 * `ch` is the advance of `0` in the current font, and VT323's digits are wider than that (8.02px
 * against a 7.36px `ch` at this size), so `12ch` came out 0.006px narrower than `1025 of 1025` and
 * the box grew by 0.015px on exactly the states whose count has four digits. The reserve has to
 * exceed the widest text, and one character of slack is cheaper than a font-metric table.
 */
.dex-count {
  flex: 0 0 auto;
  box-sizing: content-box;
  min-width: calc(var(--count-width, 12ch) + 1ch);
  margin: 0;
  padding: 0.15rem 0.5rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  text-align: right;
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
/* The chips answer the pointer like the slabs they are: the black ones light their bevel, the LCD
   ones brighten, and both press one pixel down. */
.dex-chip:hover {
  background: var(--ink-soft);
  border-top-color: var(--shell-light);
  border-right-color: var(--shell-light);
}
.dex-chip.is-on:hover {
  background: linear-gradient(14deg, var(--lcd-dim) 60%, #fff 65%);
}
.dex-chip:active {
  background: var(--shell-deep);
  transform: translateY(1px);
}
.dex-chip.is-on:active {
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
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
/*
 * Nothing animates a row. A staggered `row-in` fade lived here, and because it was attached to every
 * element the window rendered it ran on **scroll** as well as on a filter change: a fling showed a
 * screenful of half-transparent rows fading in over checker placeholders. A windowed list is scrolled
 * content, so it is painted, not performed: no keyframes, no per-row delay, on scroll or on filter.
 */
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
</style>
