/** The Pokémon Champions training rules, over every spread and against known level 50 stats. */
import { describe, expect, it } from 'vitest';

import {
  championsStat,
  clampStatPoints,
  MAX_POINTS_PER_STAT,
  MAX_STAT_POINTS,
  STAT_ALIGNMENTS,
  TRAINED_STATS,
  withStatPoints,
} from '../shared/champions.js';

const total = (points: readonly number[]) => points.reduce((sum, value) => sum + value, 0);

describe('Pokémon Champions training', () => {
  it('keeps every spread inside 66 points and 32 per stat, whatever is asked', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed;
    };
    let points = clampStatPoints([]);
    for (let step = 0; step < 2000; step += 1) {
      const stat = TRAINED_STATS[random() % 6]!;
      const wanted = (random() % 90) - 20;
      points = withStatPoints(points, stat, wanted);
      expect(total(points)).toBeLessThanOrEqual(MAX_STAT_POINTS);
      expect(Math.max(...points)).toBeLessThanOrEqual(MAX_POINTS_PER_STAT);
      expect(Math.min(...points)).toBeGreaterThanOrEqual(0);
      expect(clampStatPoints(points)).toEqual(points);
    }
    expect(withStatPoints(points, 'speed', Number.NaN)[5]).toBe(0);
  });

  it('matches the level 50 stats a full mainline spread reaches', () => {
    expect(championsStat('speed', 100, 32, 'Timid')).toBe(167);
    expect(championsStat('special-attack', 109, 32, 'Timid')).toBe(161);
    expect(championsStat('attack', 84, 0, 'Timid')).toBe(93);
    expect(championsStat('hp', 78, 2, null)).toBe(155);
    expect(championsStat('hp', 1, 32, null)).toBe(1);
  });

  it('names 25 alignments, five of them neutral', () => {
    expect(STAT_ALIGNMENTS).toHaveLength(25);
    expect(STAT_ALIGNMENTS.filter(({ boost, cut }) => boost === cut)).toHaveLength(5);
    expect(STAT_ALIGNMENTS.find(({ name }) => name === 'Adamant')).toMatchObject({
      boost: 'attack',
      cut: 'special-attack',
    });
  });
});
