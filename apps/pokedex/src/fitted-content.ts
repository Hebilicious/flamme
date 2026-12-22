import { watch, type ShallowRef, type WatchSource } from 'vue';

/** The most the tighter spacing can save, as a share of the panel's height. */
const REACH = 1.35;

/** Use the tighter row spacing only when it lets the reader see the whole list. */
export function useFittedContent(content: ShallowRef<HTMLElement | null>, rows: WatchSource) {
  watch(
    [content, rows],
    ([list], _, cleanup) => {
      const panel = list?.parentElement;
      if (!list || !panel || typeof ResizeObserver !== 'function') return;
      const fit = () => {
        if (!panel.clientHeight) return;
        const top = panel.scrollTop;
        list.removeAttribute('data-compact');
        const height = panel.clientHeight;
        const needed = panel.scrollHeight;
        if (needed <= height || needed > height * REACH) return;
        list.setAttribute('data-compact', '');
        if (panel.scrollHeight > height) {
          list.removeAttribute('data-compact');
          if (top) panel.scrollTop = top;
        }
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(panel);
      observer.observe(list);
      cleanup(() => observer.disconnect());
    },
    { flush: 'post' },
  );
}
