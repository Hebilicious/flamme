/**
 * The dex's search and filter rules (`shared/dex-search.ts`).
 *
 * These are the rules the fixture API's `speciesList` resolver and the app's list view both run, so
 * the expectations here are the contract between them: a query that matches server-side must match
 * in the browser, and vice versa.
 */
import { describe, expect, it } from 'vitest';

import {
  DEX_SIZE,
  EMPTY_DEX_FILTER,
  filterDex,
  formatDexNumber,
  generationLabel,
  generationRegion,
  matchesDexFilter,
  matchesDexSearch,
  normalizeSearchText,
} from '../shared/dex-search.js';

/** One entry, in the shape both callers provide. */
function entry(
  id: number,
  name: string,
  display_name?: string,
  types: readonly string[] = ['normal'],
  generation = 1,
) {
  return { id, name, ...(display_name === undefined ? {} : { display_name }), types, generation };
}

describe('normalizeSearchText', () => {
  it('folds case, accents and punctuation', () => {
    expect(normalizeSearchText('Flabébé')).toBe('flabebe');
    expect(normalizeSearchText('Mr. Mime')).toBe('mr mime');
    expect(normalizeSearchText('  Nidoran♀ ')).toBe('nidoran');
    expect(normalizeSearchText('Ho-Oh')).toBe('ho oh');
    expect(normalizeSearchText('')).toBe('');
  });
});

describe('matchesDexSearch', () => {
  const bulbasaur = entry(1, 'bulbasaur', 'Bulbasaur');
  const flabebe = entry(669, 'flabebe', 'Flabébé');
  const mrMime = entry(122, 'mr-mime', 'Mr. Mime');
  const pecharunt = entry(1025, 'pecharunt', 'Pecharunt');

  it('matches everything (including nothing typed) on an empty query', () => {
    expect(matchesDexSearch(bulbasaur, '')).toBe(true);
    expect(matchesDexSearch(bulbasaur, '   ')).toBe(true);
  });

  it('matches a name fragment, either spelling, case-insensitively', () => {
    expect(matchesDexSearch(bulbasaur, 'bulba')).toBe(true);
    expect(matchesDexSearch(bulbasaur, 'BULBA')).toBe(true);
    expect(matchesDexSearch(mrMime, 'mr-mime')).toBe(true);
    expect(matchesDexSearch(mrMime, 'mr mime')).toBe(true);
    expect(matchesDexSearch(mrMime, 'mime mr')).toBe(true);
    expect(matchesDexSearch(flabebe, 'flabebe')).toBe(true);
    expect(matchesDexSearch(flabebe, 'flabébé')).toBe(true);
    expect(matchesDexSearch(bulbasaur, 'pika')).toBe(false);
  });

  it('matches a dex number prefix, with or without the hash and leading zeros', () => {
    expect(matchesDexSearch(pecharunt, '1025')).toBe(true);
    expect(matchesDexSearch(pecharunt, '#1025')).toBe(true);
    expect(matchesDexSearch(pecharunt, '102')).toBe(true);
    expect(matchesDexSearch(pecharunt, '0025')).toBe(false);
    expect(matchesDexSearch(bulbasaur, '#1')).toBe(true);
    expect(matchesDexSearch(bulbasaur, '#0001')).toBe(true);
    expect(matchesDexSearch(bulbasaur, '2')).toBe(false);
  });
});

describe('matchesDexFilter', () => {
  const charizard = entry(6, 'charizard', 'Charizard', ['fire', 'flying'], 1);
  const sprigatito = entry(906, 'sprigatito', 'Sprigatito', ['grass'], 9);

  it('passes everything with the empty filter', () => {
    expect(matchesDexFilter(charizard, EMPTY_DEX_FILTER)).toBe(true);
    expect(matchesDexFilter(sprigatito, EMPTY_DEX_FILTER)).toBe(true);
  });

  it('filters by one of a dual type', () => {
    expect(matchesDexFilter(charizard, { ...EMPTY_DEX_FILTER, type: 'flying' })).toBe(true);
    expect(matchesDexFilter(charizard, { ...EMPTY_DEX_FILTER, type: 'fire' })).toBe(true);
    expect(matchesDexFilter(charizard, { ...EMPTY_DEX_FILTER, type: 'water' })).toBe(false);
  });

  it('filters by generation and combines every control', () => {
    expect(matchesDexFilter(sprigatito, { ...EMPTY_DEX_FILTER, generation: 9 })).toBe(true);
    expect(matchesDexFilter(sprigatito, { ...EMPTY_DEX_FILTER, generation: 8 })).toBe(false);
    expect(matchesDexFilter(sprigatito, { search: 'sprig', type: 'grass', generation: 9 })).toBe(
      true,
    );
    expect(matchesDexFilter(sprigatito, { search: 'sprig', type: 'fire', generation: 9 })).toBe(
      false,
    );
    expect(matchesDexFilter(sprigatito, { search: 'char', type: 'grass', generation: 9 })).toBe(
      false,
    );
  });
});

describe('filterDex', () => {
  const dex = [
    entry(1, 'bulbasaur', 'Bulbasaur', ['grass', 'poison'], 1),
    entry(4, 'charmander', 'Charmander', ['fire'], 1),
    entry(906, 'sprigatito', 'Sprigatito', ['grass'], 9),
  ];

  it('keeps dex order and never mutates the input', () => {
    const kept = filterDex(dex, { search: '', type: 'grass', generation: null });
    expect(kept.map((record) => record.id)).toEqual([1, 906]);
    expect(dex).toHaveLength(3);
  });

  it('returns an empty array when nothing matches', () => {
    expect(filterDex(dex, { search: 'zzz', type: null, generation: null })).toEqual([]);
  });
});

describe('the dex labels', () => {
  it('pads dex numbers to four digits', () => {
    expect(formatDexNumber(1)).toBe('#0001');
    expect(formatDexNumber(25)).toBe('#0025');
    expect(formatDexNumber(1025)).toBe('#1025');
  });

  it('names the generations', () => {
    expect(generationLabel(1)).toBe('I');
    expect(generationLabel(9)).toBe('IX');
    expect(generationRegion(1)).toBe('Kanto');
    expect(generationRegion(9)).toBe('Paldea');
    expect(generationRegion(99)).toBe('');
  });

  it('ships the National Dex size the fixture serves', () => {
    expect(DEX_SIZE).toBe(1025);
  });
});
