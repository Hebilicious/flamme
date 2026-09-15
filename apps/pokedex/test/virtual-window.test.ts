/**
 * The list's windowing arithmetic (`src/use-virtual-window.ts`), mounted on a real component so the
 * scroll listener, the resize listener and the `v-for` range are all exercised.
 *
 * The jsdom container has no layout: `clientHeight` is always 0, which is exactly why the composable
 * takes a fallback viewport height. The tests set `scrollTop` by hand and assert which rows would be
 * in the DOM, which is the part that has to be right for 1025 rows to stay smooth.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';

import { useVirtualWindow } from '../src/use-virtual-window.js';

const ROW_HEIGHT = 72;
const FALLBACK = 640;

/** A list of `count` rows rendered through the window. */
function mountWindow(count: number, overscan = 2) {
  const container = ref<HTMLElement | null>(null);
  const rows = ref(count);
  let virtual: ReturnType<typeof useVirtualWindow> | null = null;

  const List = defineComponent({
    setup() {
      virtual = useVirtualWindow({
        container,
        count: rows,
        rowHeight: ROW_HEIGHT,
        overscan,
        fallbackHeight: FALLBACK,
      });
      return () =>
        h(
          'div',
          { ref: container, style: 'overflow-y: auto' },
          h(
            'ul',
            { style: `height: ${String(virtual?.totalHeight.value ?? 0)}px` },
            (virtual?.indexes.value ?? []).map((index) => h('li', { 'data-index': index }, String(index))),
          ),
        );
    },
  });

  const wrapper = mount(List);
  const root = wrapper.element;
  if (!(root instanceof HTMLElement)) {
    throw new Error('the list did not render an element');
  }
  const element = root;
  return {
    wrapper,
    element,
    rows,
    window: () => {
      if (virtual === null) {
        throw new Error('the composable was not installed');
      }
      return virtual;
    },
    /** The indices currently rendered. */
    rendered: (): number[] =>
      wrapper.findAll('li').map((node) => Number(node.attributes('data-index'))),
  };
}

describe('useVirtualWindow', () => {
  it('renders only the viewport plus overscan, over a spacer of the full height', () => {
    const list = mountWindow(1025);

    expect(list.rendered()[0]).toBe(0);
    // ceil(640 / 72) = 9 visible rows, plus 2 of overscan below
    expect(list.rendered()).toHaveLength(11);
    expect(list.rendered().at(-1)).toBe(10);
    expect(list.wrapper.find('ul').attributes('style')).toContain(`${String(1025 * ROW_HEIGHT)}px`);
  });

  it('moves the window with the scroll position, keeping the overscan', async () => {
    const list = mountWindow(1025);

    list.element.scrollTop = 100 * ROW_HEIGHT;
    list.element.dispatchEvent(new Event('scroll'));
    await nextTick();

    const rendered = list.rendered();
    expect(rendered[0]).toBe(98);
    expect(rendered).toContain(100);
    // rows 100..108 are visible (640 / 72), plus the 2-row overscan below
    expect(rendered.at(-1)).toBe(110);
    expect(rendered).toHaveLength(13);
    // the rows below are still only a window: no 1025-row DOM
    expect(rendered.length).toBeLessThan(20);
  });

  it('clamps the window at the end of the list', async () => {
    const list = mountWindow(10);

    list.element.scrollTop = 5000;
    list.element.dispatchEvent(new Event('scroll'));
    await nextTick();

    expect(list.rendered().at(-1)).toBe(9);
    expect(list.rendered()).toContain(9);
  });

  it('follows the row count when a filter shrinks the list', async () => {
    const list = mountWindow(500);
    expect(list.rendered()).toHaveLength(11);

    list.rows.value = 3;
    await nextTick();

    expect(list.rendered()).toEqual([0, 1, 2]);
    expect(list.window().totalHeight.value).toBe(3 * ROW_HEIGHT);
  });

  it('scrolls an index into view, and does not jump when it is already visible', () => {
    const list = mountWindow(1025);

    list.window().scrollToIndex(40);
    // row 40 is below the viewport: the container scrolls so that its bottom is visible
    expect(list.element.scrollTop).toBe(41 * ROW_HEIGHT - FALLBACK);

    // row 40 is the last fully visible one, so scrolling to it must not move the container
    const settled = list.element.scrollTop;
    list.window().scrollToIndex(40);
    expect(list.element.scrollTop).toBe(settled);

    list.window().scrollToIndex(0);
    expect(list.element.scrollTop).toBe(0);
  });

  it('keeps the window inside the list when the count is zero', () => {
    const list = mountWindow(0);
    expect(list.rendered()).toEqual([]);
    expect(list.window().start.value).toBe(0);
    expect(list.window().end.value).toBe(0);
  });
});
