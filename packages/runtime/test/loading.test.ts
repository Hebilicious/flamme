import { describe, expect, it } from 'vitest';

import { isLoaded, isPending, Pending, PendingValue } from '../src/index.js';
import { isLoadingFrame, LOADING_FRAME, markLoadingFrame } from '../src/loading.js';

/**
 * Values that are neither a `Pending` placeholder nor a loading frame. `isPending` must be `false`
 * for every one of them and `isLoaded` must be `true` (§8.7 property 3: both are total).
 */
const NOT_PENDING: readonly unknown[] = [
  null,
  undefined,
  true,
  false,
  0,
  1,
  -1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  '',
  'pending',
  10n,
  Symbol('pending'),
  () => undefined,
  {},
  { id: 1, name: 'Bulbasaur' },
  [],
  [1, 2, 3],
  new Map(),
  new Set(),
  new Date(0),
  /pending/u,
];

describe('PendingValue', () => {
  it('is a real, frozen Pending instance', () => {
    expect(PendingValue).toBeInstanceOf(Pending);
    expect(Object.isFrozen(PendingValue)).toBe(true);
    expect(PendingValue.constructor).toBe(Pending);
  });

  it('is the value isPending detects', () => {
    expect(isPending(PendingValue)).toBe(true);
  });
});

describe('isPending', () => {
  it('is false for every non-placeholder, non-frame value', () => {
    for (const value of NOT_PENDING) {
      expect(isPending(value)).toBe(false);
    }
  });

  it('never throws, for any of those values', () => {
    expect(() => {
      for (const value of NOT_PENDING) {
        isPending(value);
      }
    }).not.toThrow();
  });

  it('finds a placeholder inside arrays at any depth', () => {
    expect(isPending([1, [2, [PendingValue]]])).toBe(true);
    expect(isPending([] as readonly unknown[])).toBe(false);
    expect(isPending([1, [2, [3]]])).toBe(false);
  });

  it('finds a placeholder inside a loading frame at any depth', () => {
    const sprites = markLoadingFrame({ front: PendingValue });
    const frame = markLoadingFrame({ id: PendingValue, name: PendingValue, sprites });

    expect(isLoadingFrame(frame)).toBe(true);
    expect(isLoadingFrame(sprites)).toBe(true);
    expect(isPending(frame)).toBe(true);
  });

  it('finds a placeholder inside a placeholder list (`@loading(count: n)`)', () => {
    const edges = markLoadingFrame([PendingValue, PendingValue]);
    expect(isPending(edges)).toBe(true);
  });

  it('stops at an unmarked object: a resolved composite is not pending, a nested frame is', () => {
    const moves = markLoadingFrame({ edges: [PendingValue] });
    const species = { id: 1, name: 'Bulbasaur', moves };

    expect(isLoadingFrame(species)).toBe(false);
    expect(isPending(species)).toBe(false);
    expect(isPending(species.moves)).toBe(true);
  });

  it('is false for a frame that contains no placeholder at all', () => {
    const frame = markLoadingFrame({ id: 1, name: 'Bulbasaur' });
    expect(isLoadingFrame(frame)).toBe(true);
    expect(isPending(frame)).toBe(false);
  });

  it('cuts cycles instead of overflowing', () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(isPending(cyclic)).toBe(false);

    const cyclicFrame: { self?: unknown; edges?: unknown } = {};
    cyclicFrame.self = cyclicFrame;
    expect(isPending(markLoadingFrame(cyclicFrame))).toBe(false);

    const cyclicWithPending: { self?: unknown; edges?: unknown } = { edges: [PendingValue] };
    cyclicWithPending.self = cyclicWithPending;
    expect(isPending(markLoadingFrame(cyclicWithPending))).toBe(true);
  });

  it('cuts cycles that go through an array instead of an object', () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    expect(isPending(cyclic)).toBe(false);
    expect(isPending(markLoadingFrame({ edges: cyclic }))).toBe(false);

    const cyclicWithPending: unknown[] = [PendingValue];
    cyclicWithPending.push(cyclicWithPending);
    expect(isPending(cyclicWithPending)).toBe(true);
  });
});

describe('isLoaded', () => {
  it('is true for every value that is not a loading frame', () => {
    for (const value of NOT_PENDING) {
      expect(isLoaded(value)).toBe(true);
    }
  });

  it('is false for a loading frame', () => {
    expect(isLoaded(markLoadingFrame({ id: PendingValue }))).toBe(false);
    expect(isLoaded(markLoadingFrame([PendingValue]))).toBe(false);
  });

  it('does not answer the leaf question: a Pending is not a frame', () => {
    // `LoadedBranchOf<number | LoadingType>` keeps `LoadingType` (it is a placeholder leaf, not a
    // frame), so `isLoaded` must stay true here and `isPending` is the leaf predicate (§8.7, §8.9).
    expect(isLoaded(PendingValue)).toBe(true);
  });

  it('keeps a resolved composite loaded even when a nested field is still a frame', () => {
    const species = { id: 1, moves: markLoadingFrame({ edges: [PendingValue] }) };
    expect(isLoaded(species)).toBe(true);
  });
});

describe('LOADING_FRAME', () => {
  it('is a non-enumerable, non-string marker a frame carries exactly once', () => {
    const frame = markLoadingFrame({ id: PendingValue });
    const again = markLoadingFrame(frame);

    expect(again).toBe(frame);
    expect(LOADING_FRAME in frame).toBe(true);
    expect(Object.keys(frame)).toEqual(['id']);
    expect(Object.getOwnPropertyDescriptor(frame, LOADING_FRAME)?.enumerable).toBe(false);
    expect(Object.getOwnPropertyDescriptor(frame, LOADING_FRAME)?.value).toBe(true);
  });

  it('does not mark a Pending, an array, a primitive or a plain object', () => {
    expect(isLoadingFrame(PendingValue)).toBe(false);
    expect(isLoadingFrame([])).toBe(false);
    expect(isLoadingFrame('frame')).toBe(false);
    expect(isLoadingFrame(null)).toBe(false);
    expect(isLoadingFrame(undefined)).toBe(false);
    expect(isLoadingFrame({})).toBe(false);
  });
});
