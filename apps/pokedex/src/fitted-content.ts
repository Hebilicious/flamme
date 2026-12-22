import { watch, type ShallowRef, type WatchSource } from 'vue';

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
        if (panel.scrollHeight <= panel.clientHeight) return;
        list.setAttribute('data-compact', '');
        if (panel.scrollHeight > panel.clientHeight) {
          list.removeAttribute('data-compact');
          if (top) panel.scrollTop = top;
        }
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(panel);
      cleanup(() => observer.disconnect());
    },
    { flush: 'post' },
  );
}
