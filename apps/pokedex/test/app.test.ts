import { describe, expect, it } from 'vitest';

import { formatCount } from '../src/counter.js';

describe('pokedex', () => {
  it('formats a single pokemon', () => {
    expect(formatCount(1)).toBe('1 pokemon');
  });

  it('formats many pokemon', () => {
    expect(formatCount(3)).toBe('3 pokemon');
  });
});
