/**
 * The list's windowing arithmetic.
 *
 * 1025 rows cannot all be in the DOM: the dex list renders the rows that intersect the scroll
 * viewport plus a small overscan, and this composable is the arithmetic that decides which. Keeping
 * it out of the component is what makes it testable without a browser: the only browser input it
 * needs is the container's `clientHeight` and `scrollTop`, and both are plain numbers a test can
 * write.
 *
 * The row height is a constant (72px) rather than a measured value, because the rows are
 * fixed-height by design: a variable-height row would make the window's arithmetic wrong the moment
 * a name wrapped, and the design keeps every row to one line per field.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref, type ShallowRef } from 'vue';

/** Options for {@link useVirtualWindow}. */
export interface VirtualWindowOptions {
  /** The scrolling element (`overflow-y: auto`); its `clientHeight` is the viewport. */
  readonly container: ShallowRef<HTMLElement | null>;
  /** How many rows the (filtered) list has. */
  readonly count: Ref<number>;
  /** The fixed row height in pixels. */
  readonly rowHeight: number;
  /** Rows rendered above and below the viewport. */
  readonly overscan?: number;
  /**
   * The viewport height used when the container reports none (a hidden container, or jsdom, where
   * every element is 0x0). Without it a test would render only the overscan rows.
   */
  readonly fallbackHeight?: number;
}

/** The window one render pass uses. */
export interface VirtualWindow {
  /** First rendered index, inclusive. */
  readonly start: Ref<number>;
  /** Last rendered index, exclusive. */
  readonly end: Ref<number>;
  /** The rendered range, ready for `v-for`. */
  readonly indexes: Ref<number[]>;
  /**
   * The first index whose row intersects the scroll viewport, inclusive: the rendered window minus
   * the overscan. It is what decides which rows may take a `view-transition-name`, because a named
   * element is snapshotted **unclipped** by the browser's transition overlay, and a row the scroll
   * container has clipped away would be painted outside the device.
   */
  readonly firstVisible: Ref<number>;
  /** One past the last index whose row intersects the scroll viewport. */
  readonly lastVisible: Ref<number>;
  /** The spacer's height: every row, rendered or not. */
  readonly totalHeight: Ref<number>;
  /** Re-measures the container and recomputes the window. */
  update(): void;
  /** Scrolls `index` into view (`nearest` semantics: it does not jump when already visible). */
  scrollToIndex(index: number): void;
}

/**
 * Builds the window for a fixed-height list. The listeners live for the component's lifetime:
 * `scroll` on the container (passive, so it cannot block the scroll) and `resize` on the window.
 */
export function useVirtualWindow(options: VirtualWindowOptions): VirtualWindow {
  const overscan = options.overscan ?? 6;
  const fallbackHeight = options.fallbackHeight ?? 640;
  const start = ref(0);
  const end = ref(0);
  const firstVisible = ref(0);
  const lastVisible = ref(0);
  const viewport = ref(fallbackHeight);

  /** The viewport height in pixels: the container's, or the fallback while it reports none. */
  function measure(): number {
    const element = options.container.value;
    const height = element === null ? 0 : element.clientHeight;
    viewport.value = height > 0 ? height : fallbackHeight;
    return viewport.value;
  }

  function update(): void {
    const element = options.container.value;
    const scrollTop = element === null ? 0 : element.scrollTop;
    const height = measure();
    const count = options.count.value;
    // What the reader can see: the rows the viewport actually intersects, with no overscan. A row
    // outside this range is clipped by the scroll container, so it must stay out of the browser's
    // snapshot tree (see `firstVisible`).
    const visibleFirst = Math.max(0, Math.floor(scrollTop / options.rowHeight));
    const visibleLast = Math.min(count, Math.ceil((scrollTop + height) / options.rowHeight));
    firstVisible.value = Math.min(visibleFirst, Math.max(0, count - 1));
    lastVisible.value = Math.max(firstVisible.value, visibleLast);
    // Never scroll past the last row: a container whose content shrank, or a scroll position left
    // over from a longer list, must still render the final row.
    const first = Math.min(
      Math.max(0, count - 1),
      Math.max(0, Math.floor(scrollTop / options.rowHeight) - overscan),
    );
    const last = Math.min(
      count,
      Math.ceil((scrollTop + height) / options.rowHeight) + overscan,
    );
    start.value = first;
    end.value = Math.max(first, Math.min(count, Math.max(first, last)));
  }

  function scrollToIndex(index: number): void {
    const element = options.container.value;
    if (element === null) {
      return;
    }
    const top = index * options.rowHeight;
    const bottom = top + options.rowHeight;
    const height = measure();
    if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (bottom > element.scrollTop + height) {
      element.scrollTop = bottom - height;
    }
    update();
  }

  const indexes = computed(() =>
    Array.from({ length: Math.max(0, end.value - start.value) }, (_unused, offset) => {
      return start.value + offset;
    }),
  );
  const totalHeight = computed(() => options.count.value * options.rowHeight);

  // The window is computed once during setup, so the **first** render already shows rows: mounting
  // does not need a second pass, and a render that happens before `onMounted` is not empty.
  update();

  onMounted(() => {
    update();
    options.container.value?.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
  });

  onBeforeUnmount(() => {
    options.container.value?.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
  });

  watch([options.count, options.container], () => {
    update();
  });

  return { start, end, indexes, firstVisible, lastVisible, totalHeight, update, scrollToIndex };
}
