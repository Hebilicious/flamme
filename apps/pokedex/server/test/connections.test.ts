/**
 * Unit spec for the Relay-style cursor pagination: slicing, cursor encoding and
 * the page-info flags the documents rely on.
 */
import { describe, expect, it } from 'vitest';

import { connectionFromArray, decodeCursor, encodeCursor } from '../connections.js';

const ITEMS = ['one', 'two', 'three', 'four'];

describe('cursor encoding', () => {
  it('round-trips an offset', () => {
    expect(decodeCursor(encodeCursor(0))).toBe(0);
    expect(decodeCursor(encodeCursor(42))).toBe(42);
  });

  it('rejects cursors that are malformed, foreign or negative', () => {
    expect(decodeCursor('not-base64!!')).toBeUndefined();
    expect(
      decodeCursor(Buffer.from('something-else:3', 'utf8').toString('base64')),
    ).toBeUndefined();
    expect(decodeCursor(Buffer.from('offset:-2', 'utf8').toString('base64'))).toBeUndefined();
    expect(decodeCursor(Buffer.from('offset:abc', 'utf8').toString('base64'))).toBeUndefined();
  });
});

describe('connectionFromArray', () => {
  it('returns an empty page for an empty list', () => {
    const connection = connectionFromArray([], {});
    expect(connection.edges).toEqual([]);
    expect(connection.pageInfo).toEqual({
      startCursor: null,
      endCursor: null,
      hasPreviousPage: false,
      hasNextPage: false,
    });
  });

  it('returns the whole list when no arguments are given', () => {
    const connection = connectionFromArray(ITEMS, {});
    expect(connection.edges.map((edge) => edge.node)).toEqual(ITEMS);
    expect(connection.pageInfo.startCursor).toBe(encodeCursor(0));
    expect(connection.pageInfo.endCursor).toBe(encodeCursor(3));
    expect(connection.pageInfo.hasNextPage).toBe(false);
    expect(connection.pageInfo.hasPreviousPage).toBe(false);
  });

  it('pages forward with first and after', () => {
    const first = connectionFromArray(ITEMS, { first: 2 });
    expect(first.edges.map((edge) => edge.node)).toEqual(['one', 'two']);
    expect(first.pageInfo.hasNextPage).toBe(true);
    expect(first.pageInfo.hasPreviousPage).toBe(false);

    const endCursor = first.pageInfo.endCursor;
    expect(endCursor).not.toBeNull();
    if (endCursor === null) {
      return;
    }
    const second = connectionFromArray(ITEMS, { first: 2, after: endCursor });
    expect(second.edges.map((edge) => edge.node)).toEqual(['three', 'four']);
    expect(second.pageInfo.hasPreviousPage).toBe(true);
    expect(second.pageInfo.hasNextPage).toBe(false);
  });

  it('treats a malformed cursor as no cursor', () => {
    const connection = connectionFromArray(ITEMS, { first: 1, after: 'garbage' });
    expect(connection.edges.map((edge) => edge.node)).toEqual(['one']);
    expect(connection.pageInfo.hasPreviousPage).toBe(false);
  });

  it('pages backward with last and before', () => {
    const connection = connectionFromArray(ITEMS, { last: 2 });
    expect(connection.edges.map((edge) => edge.node)).toEqual(['three', 'four']);
    expect(connection.pageInfo.hasPreviousPage).toBe(true);

    const before = connectionFromArray(ITEMS, { last: 1, before: encodeCursor(2) });
    expect(before.edges.map((edge) => edge.node)).toEqual(['two']);
    expect(before.pageInfo.hasNextPage).toBe(true);
  });

  it('returns an empty page when first is zero', () => {
    const connection = connectionFromArray(ITEMS, { first: 0 });
    expect(connection.edges).toEqual([]);
    expect(connection.pageInfo.hasNextPage).toBe(true);
  });

  it('returns an empty page when the cursor is past the end', () => {
    const connection = connectionFromArray(ITEMS, { after: encodeCursor(3) });
    expect(connection.edges).toEqual([]);
    expect(connection.pageInfo.hasPreviousPage).toBe(true);
    expect(connection.pageInfo.hasNextPage).toBe(false);
  });

  it('rejects negative page sizes', () => {
    expect(() => connectionFromArray(ITEMS, { first: -1 })).toThrow(
      'Argument "first" must be a non-negative integer',
    );
    expect(() => connectionFromArray(ITEMS, { last: -1 })).toThrow(
      'Argument "last" must be a non-negative integer',
    );
  });
});
