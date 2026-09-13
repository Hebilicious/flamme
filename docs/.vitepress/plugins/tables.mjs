/**
 * Every markdown table gets a frame of its own, so a wide table scrolls inside it.
 *
 * A table is the one block that cannot be made to fit: the API reference's declaration tables name
 * whole TypeScript signatures in one cell, and the conventions tables name paths and file names.
 * Without a container, a table wider than the content column widens the document, and the reader
 * gets a horizontal scrollbar for the whole page: the sidebar, the header and the prose all slide,
 * which is what the site's no-page-scrollbar check exists to prevent.
 *
 * The wrapper is the `.table-wrap` frame the stylesheet already defines (a rounded border and
 * `overflow-x: auto`), so the fix is one renderer override rather than a layout rule that has to
 * guess how wide a table wants to be. The alternative, `display: block; overflow-x: auto` on the
 * `<table>` itself, makes the table stop being a table for layout purposes and its columns stop
 * sharing widths with the header.
 *
 * The `::: diagram` blocks and the code blocks are unaffected: a fence already scrolls inside
 * `.code-block`, and a figure now scales to the column (see `figures.mjs` and `switch.css`).
 */

export function tableWrapPlugin(md) {
  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>';
  md.renderer.rules.table_close = () => '</table></div>';
}
