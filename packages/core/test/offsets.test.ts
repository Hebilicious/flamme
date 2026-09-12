import { describe, expect, it } from 'vitest';

import {
  buildLineIndex,
  columnAt,
  lineAt,
  locationAt,
  nodeRange,
  toPosix,
} from '../src/offsets.js';

const SAMPLE = 'first\nsecond line\n\nfourth';

describe('offsets', () => {
  it('indexes every line start, including the first', () => {
    expect(buildLineIndex(SAMPLE)).toEqual([0, 6, 18, 19]);
    expect(buildLineIndex('')).toEqual([0]);
  });

  it('maps offsets to 1-based lines and columns', () => {
    const index = buildLineIndex(SAMPLE);
    expect(lineAt(index, 0)).toBe(1);
    expect(columnAt(index, 0)).toBe(1);
    expect(lineAt(index, 6)).toBe(2);
    expect(columnAt(index, 6)).toBe(1);
    expect(lineAt(index, 11)).toBe(2);
    expect(columnAt(index, 11)).toBe(6);
    expect(lineAt(index, 19)).toBe(4);
    expect(columnAt(index, 19)).toBe(1);
  });

  it('clamps offsets past the end of the text to the last line', () => {
    const index = buildLineIndex(SAMPLE);
    expect(lineAt(index, 1000)).toBe(4);
    expect(columnAt(index, 24)).toBe(6);
    expect(locationAt(SAMPLE, 'src/a.gql', 1000).column).toBe(7);
  });

  it('builds a SourceLocation from an absolute offset', () => {
    expect(locationAt(SAMPLE, 'src/a.gql', 7, 4)).toEqual({
      file: 'src/a.gql',
      line: 2,
      column: 2,
      length: 4,
    });
    expect(locationAt(SAMPLE, 'src/a.gql', -5)).toEqual({
      file: 'src/a.gql',
      line: 1,
      column: 1,
      length: 1,
    });
  });

  it('sums a block offset with a node offset without any line conversion', () => {
    // The `pad` trap: content starts at loc.start.offset, so offsets add directly.
    const blockOffset = SAMPLE.indexOf('second');
    const node = { loc: { start: 0, end: 6 } };
    const range = nodeRange(node, 'second line\n\nfourth');
    expect(locationAt(SAMPLE, 'src/A.vue', blockOffset + range.start).line).toBe(2);
    expect(nodeRange({}, SAMPLE)).toEqual({ start: 0, end: 0 });
    expect(nodeRange({ loc: { start: 500, end: 900 } }, SAMPLE)).toEqual({
      start: SAMPLE.length,
      end: SAMPLE.length,
    });
  });

  it('normalizes windows separators to posix', () => {
    expect(toPosix('src\\routes\\+page.gql')).toBe('src/routes/+page.gql');
  });
});
