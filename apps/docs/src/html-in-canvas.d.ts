/**
 * Experimental HTML-in-Canvas attributes used by `PrismConsole.vue` (`content="drawable"`,
 * `layoutsubtree`, and `drawable` on the slotted container).
 */
import type { HTMLAttributes as VueHtmlAttributes } from 'vue';

declare module 'vue' {
  interface CanvasHTMLAttributes extends VueHtmlAttributes {
    content?: string;
    layoutsubtree?: boolean | '';
  }

  interface HTMLAttributes {
    drawable?: boolean | '';
  }
}
