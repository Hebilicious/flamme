/**
 * Where the dex list was, remembered across a move to a species screen.
 *
 * The list is 1025 rows in one scroller and it **unmounts** when the reader opens a species, so
 * without this every return to `/dex` started at Bulbasaur: a reader browsing around species 1000 who
 * pressed the lid's `dex` slab landed at the top of the dex and had to find their place again.
 *
 * What is remembered is the **window**, not a pixel offset alone: the species the reader was looking
 * at (the first row the scroll viewport showed) and the offset it sat at. The species is what the
 * return scrolls to, because it is what the reader recognises, and it is what the return morph needs
 * (`src/sprite-slot.ts` names that species' row as the destination of the move); the offset is the
 * fallback for a memory whose species the current filter no longer keeps.
 *
 * It is deliberately **not** URL state. A `scroll=` parameter would put a value that changes on every
 * scroll event into the address bar, into every link and into the history: the reader's Back would
 * step between scroll positions instead of between views. It is not `sessionStorage` either: the
 * position is only meaningful for the mounted list in this page load, and a **fresh visit** to `/dex`
 * (a reload, a new tab, a pasted URL) has no memory and starts at the top, which is the documented
 * default. The species the lid's slab reopens is the persisted half (`src/last-species.ts`); this is
 * the ephemeral one.
 */

/** The list's own position: the offset of the window's first row, and the species that row shows. */
export interface DexPosition {
  /** The scroll offset of the first row the viewport shows, in pixels. */
  readonly offset: number;
  /** The species that row shows, or `null` when the filtered list was empty. */
  readonly speciesId: number | null;
}

/** The remembered position, or `null` when this page load has not shown the list yet. */
let remembered: DexPosition | null = null;

/** Remembers where the list is. Called on every window change, so the last one wins. */
export function rememberDexPosition(offset: number, speciesId: number | null): void {
  remembered = { offset: Math.max(0, offset), speciesId };
}

/** The remembered position, or `null` when there is none. */
export function rememberedDexPosition(): DexPosition | null {
  return remembered;
}

/** Forgets the position. Tests use it so one case cannot start where another left off. */
export function resetDexPosition(): void {
  remembered = null;
}
