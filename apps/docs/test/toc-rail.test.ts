import { describe, expect, it } from 'vitest';

import { buildTocRailGeometry, EMPTY_TOC_RAIL, TOC_NESTED_X, TOC_ROOT_X } from '../src/toc-rail.ts';

describe('buildTocRailGeometry', () => {
  it('returns empty geometry for empty or zero-height outlines', () => {
    expect(buildTocRailGeometry([], 120)).toEqual(EMPTY_TOC_RAIL);
    expect(buildTocRailGeometry([{ id: 'intro', depth: 2, top: 0, bottom: 32 }], 0)).toEqual(
      EMPTY_TOC_RAIL,
    );
  });

  it('bends diagonally between h2 and nested h3 items and keeps consecutive same-depth items straight', () => {
    const geom = buildTocRailGeometry(
      [
        { id: 'overview', depth: 2, top: 4, bottom: 36 },
        { id: 'queued', depth: 3, top: 36, bottom: 66 },
        { id: 'device', depth: 3, top: 66, bottom: 96 },
        { id: 'verify', depth: 2, top: 96, bottom: 128 },
      ],
      132,
    );

    expect(geom.width).toBe(Math.ceil(TOC_NESTED_X + 4));
    expect(geom.height).toBe(132);
    expect(geom.path).toBe(
      `M ${TOC_ROOT_X} 10 L ${TOC_ROOT_X} 30 ` +
        `L ${TOC_NESTED_X} 42 L ${TOC_NESTED_X} 66 ` +
        `L ${TOC_NESTED_X} 90 ` +
        `L ${TOC_ROOT_X} 102 L ${TOC_ROOT_X} 122`,
    );
    expect(geom.spans['overview']).toEqual({ top: 10, bottom: 30 });
    expect(geom.spans['queued']).toEqual({ top: 42, bottom: 62 });
    expect(geom.spans['device']).toEqual({ top: 70, bottom: 90 });
    expect(geom.spans['verify']).toEqual({ top: 102, bottom: 122 });
  });

  it('clamps bend padding on short items so vertical coordinates stay monotonic', () => {
    const geom = buildTocRailGeometry(
      [
        { id: 'a', depth: 2, top: 0, bottom: 9 },
        { id: 'b', depth: 3, top: 9, bottom: 18 },
      ],
      18,
    );

    expect(geom.spans['a']?.top).toBeLessThanOrEqual(geom.spans['a']?.bottom ?? -1);
    expect(geom.spans['b']?.top).toBeLessThanOrEqual(geom.spans['b']?.bottom ?? -1);
    expect(geom.spans['a']?.bottom).toBeLessThanOrEqual(geom.spans['b']?.top ?? -1);
  });
});
