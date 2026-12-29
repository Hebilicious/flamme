import { describe, expect, it } from 'vitest';

import { buildTocRailGeometry } from '../src/toc-rail.ts';

function parsePathPoints(path: string): { readonly x: number; readonly y: number }[] {
  const points: { readonly x: number; readonly y: number }[] = [];
  for (const match of path.matchAll(/[ML]\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/gu)) {
    points.push({ x: Number(match[1]), y: Number(match[2]) });
  }
  return points;
}

describe('buildTocRailGeometry', () => {
  it('produces an empty rail when given no items or zero height', () => {
    const empty = buildTocRailGeometry([], 120);
    expect(empty.path).toBe('');
    expect(empty.width).toBe(0);
    expect(empty.height).toBe(0);
    expect(empty.spans).toEqual({});

    const collapsed = buildTocRailGeometry([{ id: 'intro', depth: 2, top: 0, bottom: 32 }], 0);
    expect(collapsed.path).toBe('');
    expect(collapsed.spans).toEqual({});
  });

  it('bends diagonally between h2 and nested h3 items while keeping same-depth runs straight', () => {
    const items = [
      { id: 'overview', depth: 2 as const, top: 4, bottom: 36 },
      { id: 'queued', depth: 3 as const, top: 36, bottom: 66 },
      { id: 'device', depth: 3 as const, top: 66, bottom: 96 },
      { id: 'verify', depth: 2 as const, top: 96, bottom: 128 },
    ];
    const geom = buildTocRailGeometry(items, 132);
    const points = parsePathPoints(geom.path);

    expect(points.length).toBeGreaterThanOrEqual(6);
    const rootX = points[0]?.x ?? 0;
    const nestedX = Math.max(...points.map((p) => p.x));
    expect(nestedX).toBeGreaterThan(rootX);
    expect(geom.width).toBeGreaterThan(nestedX);
    expect(geom.height).toBe(132);

    const diagonalSteps = points
      .slice(1)
      .map((curr, idx) => ({ prev: points[idx], curr }))
      .filter(({ prev, curr }) => prev !== undefined && curr.x !== prev.x);
    expect(diagonalSteps).toHaveLength(2);
    expect(diagonalSteps.every(({ prev, curr }) => prev !== undefined && curr.y > prev.y)).toBe(
      true,
    );
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i]?.y).toBeGreaterThanOrEqual(points[i - 1]?.y ?? 0);
    }

    for (const item of items) {
      const span = geom.spans[item.id];
      expect(span).toBeDefined();
      expect(span?.top).toBeGreaterThanOrEqual(item.top);
      expect(span?.bottom).toBeLessThanOrEqual(item.bottom);
      expect(span?.top).toBeLessThanOrEqual(span?.bottom ?? -1);
    }
  });

  it('keeps both SVG path coordinates and active spans vertically monotonic on short items', () => {
    const geom = buildTocRailGeometry(
      [
        { id: 'a', depth: 2, top: 0, bottom: 9 },
        { id: 'b', depth: 3, top: 9, bottom: 18 },
        { id: 'c', depth: 2, top: 18, bottom: 22 },
      ],
      22,
    );

    const points = parsePathPoints(geom.path);
    expect(points.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i]?.y).toBeGreaterThanOrEqual(points[i - 1]?.y ?? 0);
    }
    for (const id of ['a', 'b', 'c']) {
      expect(geom.spans[id]?.top).toBeLessThanOrEqual(geom.spans[id]?.bottom ?? -1);
    }
    expect(geom.spans['a']?.bottom).toBeLessThanOrEqual(geom.spans['b']?.top ?? -1);
    expect(geom.spans['b']?.bottom).toBeLessThanOrEqual(geom.spans['c']?.top ?? -1);
  });
});
