/** Standard HTML Popover attribute values used by interactive docs tooltips. */
export type PopoverMode = 'auto' | 'manual' | 'hint' | '';

declare module 'vue' {
  interface ButtonHTMLAttributes {
    popovertarget?: string;
  }
  interface HTMLAttributes {
    popover?: PopoverMode;
  }
}
