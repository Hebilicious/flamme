/**
 * Tests for the Gen 9 18x18 type chart, battle stat calculator, and party coverage analytics.
 */
import { describe, expect, it } from 'vitest';

import {
  buildFullTypeChart,
  calculateStat,
  catchProbabilityPercent,
  combinedEffectiveness,
  computeOffensiveCoverage,
  computePartyTypeCoverage,
  computeTypeDefenses,
  effectivenessBucket,
  eggCycleSteps,
  formatHeight,
  formatMultiplier,
  formatWeight,
  normalizeTypeName,
  parseGenderRate,
  statBoundsAtLevel,
  typeEffectiveness,
} from '../../shared/type-chart.js';

describe('Gen 9 type effectiveness and stat formulas', () => {
  it('computes single and dual-type effectiveness accurately', () => {
    expect(typeEffectiveness('fire', 'grass')).toBe(2);
    expect(typeEffectiveness('electric', 'ground')).toBe(0);
    expect(typeEffectiveness('dragon', 'fairy')).toBe(0);
    expect(typeEffectiveness('ghost', 'normal')).toBe(0);
    expect(typeEffectiveness('psychic', 'dark')).toBe(0);
    expect(typeEffectiveness('normal', 'normal')).toBe(1);

    expect(combinedEffectiveness('rock', ['Fire', 'Flying'])).toBe(4);
    expect(combinedEffectiveness('ground', ['Fire', 'Flying'])).toBe(0);
    expect(combinedEffectiveness('grass', ['Fire', 'Flying'])).toBe(0.25);
    expect(combinedEffectiveness('fighting', ['Normal', 'Ghost'])).toBe(0);
  });

  it('normalizes type names and formats effectiveness buckets and multipliers', () => {
    expect(normalizeTypeName('FIRE')).toBe('fire');
    expect(normalizeTypeName('unknown')).toBeNull();

    expect(effectivenessBucket(0)).toBe('immune');
    expect(effectivenessBucket(0.25)).toBe('quad-resist');
    expect(effectivenessBucket(0.5)).toBe('resist');
    expect(effectivenessBucket(1)).toBe('neutral');
    expect(effectivenessBucket(2)).toBe('weak');
    expect(effectivenessBucket(4)).toBe('quad-weak');

    expect(formatMultiplier(0)).toBe('0×');
    expect(formatMultiplier(0.25)).toBe('¼×');
    expect(formatMultiplier(0.5)).toBe('½×');
    expect(formatMultiplier(1)).toBe('1×');
    expect(formatMultiplier(2)).toBe('2×');
    expect(formatMultiplier(4)).toBe('4×');
  });

  it('produces all 18 defensive matchups and 324 full chart pairs', () => {
    const defenses = computeTypeDefenses(['grass', 'poison']);
    expect(defenses).toHaveLength(18);
    expect(defenses.find((d) => d.type === 'fire')?.multiplier).toBe(2);
    expect(defenses.find((d) => d.type === 'grass')?.multiplier).toBe(0.25);

    const chart = buildFullTypeChart();
    expect(chart).toHaveLength(324);
  });

  it('computes offensive and party defensive coverage', () => {
    const off = computeOffensiveCoverage(['ice', 'ground']);
    expect(off.superEffective).toContain('dragon');
    expect(off.superEffective).toContain('steel');
    expect(off.noEffect).toHaveLength(0);

    const emptyOff = computeOffensiveCoverage([]);
    expect(emptyOff.neutral).toHaveLength(18);

    const party = computePartyTypeCoverage([['fire', 'flying'], ['water'], ['steel', 'fairy']]);
    expect(party).toHaveLength(18);
    const dragonRow = party.find((row) => row.attackType === 'dragon');
    expect(dragonRow?.immuneCount).toBe(1);
    const rockRow = party.find((row) => row.attackType === 'rock');
    expect(rockRow?.quadWeakCount).toBe(1);
    expect(rockRow?.resistCount).toBe(1);
  });

  it('calculates exact Lv. 50 / Lv. 100 stat bounds including Shedinja HP', () => {
    expect(calculateStat('hp', 1, 100, 31, 252, 1.1)).toBe(1);
    expect(statBoundsAtLevel('hp', 45, 100)).toEqual({ min: 200, max: 294 });
    expect(statBoundsAtLevel('attack', 49, 100)).toEqual({ min: 92, max: 216 });
    expect(statBoundsAtLevel('speed', 90, 50)).toEqual({ min: 85, max: 156 });
  });

  it('formats catch probability, biometrics, gender ratios, and egg steps', () => {
    expect(catchProbabilityPercent(0)).toBe(0);
    expect(catchProbabilityPercent(45)).toBeGreaterThan(10);
    expect(catchProbabilityPercent(45)).toBeLessThan(15);
    expect(catchProbabilityPercent(255)).toBeGreaterThan(40);

    expect(formatHeight(7)).toEqual({ metric: '0.7 m', imperial: '2′04″' });
    expect(formatWeight(69)).toEqual({ metric: '6.9 kg', imperial: '15.2 lbs' });

    expect(parseGenderRate(-1)).toEqual({ genderless: true, malePercent: 0, femalePercent: 0 });
    expect(parseGenderRate(1)).toEqual({
      genderless: false,
      malePercent: 87.5,
      femalePercent: 12.5,
    });
    expect(eggCycleSteps(20)).toBe(5100);
  });
});
