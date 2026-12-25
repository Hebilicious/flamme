/**
 * Stepped SVG rail geometry for the right-hand "On this page" outline in `PageArticle.vue`.
 *
 * Measures each heading link's vertical box relative to the outline list and constructs a single
 * continuous SVG path that bends diagonally inward for nested `h3` headings and back for `h2`
 * headings, along with per-heading vertical clip spans for the active scroll indicator.
 */

/** Measured vertical box and heading depth for one outline item. */
export interface TocItemBox {
  readonly id: string;
  readonly depth: 2 | 3;
  readonly top: number;
  readonly bottom: number;
}

/** Vertical span clipped onto the active ember rail for one heading. */
export interface TocRailSpan {
  readonly top: number;
  readonly bottom: number;
}

/** Complete SVG path and per-heading active clip spans for the stepped outline rail. */
export interface TocRailGeometry {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly spans: Readonly<Record<string, TocRailSpan>>;
}

/** Empty rail geometry when an outline has no measurable items. */
export const EMPTY_TOC_RAIL: TocRailGeometry = {
  path: '',
  width: 0,
  height: 0,
  spans: {},
};

/** Horizontal rail center for `h2` items, leaving room for stroke width and glow. */
export const TOC_ROOT_X = 2.5;
/** Horizontal rail center for nested `h3` items (`12px` deeper than `h2`). */
export const TOC_NESTED_X = 14.5;

function roundCoord(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Builds the stepped SVG path and active vertical clip spans from measured heading link boxes.
 * Consecutive items at the same depth share a straight vertical run; depth changes bend along a
 * 45-degree diagonal positioned inside the natural vertical padding between links.
 */
export function buildTocRailGeometry(
  items: readonly TocItemBox[],
  containerHeight: number,
): TocRailGeometry {
  if (items.length === 0 || containerHeight <= 0) {
    return EMPTY_TOC_RAIL;
  }

  const commands: string[] = [];
  const spans: Record<string, TocRailSpan> = {};
  let maxX = TOC_ROOT_X;
  let maxY = containerHeight;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item === undefined) continue;
    const x = item.depth === 3 ? TOC_NESTED_X : TOC_ROOT_X;
    if (x > maxX) maxX = x;
    if (item.bottom > maxY) maxY = item.bottom;

    const prev = items[i - 1];
    const next = items[i + 1];
    const prevSame = prev !== undefined && prev.depth === item.depth;
    const nextSame = next !== undefined && next.depth === item.depth;

    const height = Math.max(0, item.bottom - item.top);
    const transitionPad = Math.min(6, height / 3);
    const activePad = Math.min(4, height / 4);

    const segTop = roundCoord(prevSame ? item.top : item.top + transitionPad);
    const segBottom = roundCoord(nextSame ? item.bottom : item.bottom - transitionPad);

    if (i === 0) {
      commands.push(`M ${x} ${segTop}`);
    } else if (!prevSame) {
      commands.push(`L ${x} ${segTop}`);
    }
    if (segBottom > segTop) {
      commands.push(`L ${x} ${segBottom}`);
    }

    const spanTop = roundCoord(prevSame ? item.top + activePad : segTop);
    const spanBottom = roundCoord(nextSame ? item.bottom - activePad : segBottom);
    spans[item.id] = {
      top: Math.min(spanTop, spanBottom),
      bottom: Math.max(spanTop, spanBottom),
    };
  }

  return {
    path: commands.join(' '),
    width: Math.ceil(maxX + 4),
    height: Math.ceil(maxY),
    spans,
  };
}
