/**
 * How Pokémon Champions trains a Pokémon: everyone battles at level 50 with perfect IVs, a spread is
 * 66 Stat Points with at most 32 in one stat, each worth one point of that stat, and a stat alignment
 * raises one stat by 10% and lowers another.
 */
import { calculateStat } from './type-chart.js';

/** The trained stats, in the order a spread stores them. */
export const TRAINED_STATS = [
  'hp',
  'attack',
  'defense',
  'special-attack',
  'special-defense',
  'speed',
] as const;

/** One trained stat's key, as `Species.base_stats` spells it. */
export type TrainedStat = (typeof TRAINED_STATS)[number];

/** Stat Points one Pokémon can spend. */
export const MAX_STAT_POINTS = 66;

/** Stat Points one stat can hold. */
export const MAX_POINTS_PER_STAT = 32;

const CHAMPIONS_LEVEL = 50;
const PERFECT_IV = 31;

/** A stat alignment: what it raises and lowers, or the same stat twice when it is neutral. */
export interface StatAlignment {
  readonly name: string;
  readonly boost: TrainedStat;
  readonly cut: TrainedStat;
}

const ALIGNED_STATS = TRAINED_STATS.filter((stat) => stat !== 'hp');

/** Alignment names, one row per raised stat and one column per lowered one. */
const ALIGNMENT_NAMES = [
  ['Hardy', 'Lonely', 'Adamant', 'Naughty', 'Brave'],
  ['Bold', 'Docile', 'Impish', 'Lax', 'Relaxed'],
  ['Modest', 'Mild', 'Bashful', 'Rash', 'Quiet'],
  ['Calm', 'Gentle', 'Careful', 'Quirky', 'Sassy'],
  ['Timid', 'Hasty', 'Jolly', 'Naive', 'Serious'],
];

/** Every stat alignment, by name. */
export const STAT_ALIGNMENTS: readonly StatAlignment[] = ALIGNED_STATS.flatMap((boost, row) =>
  ALIGNED_STATS.map((cut, column) => ({ name: ALIGNMENT_NAMES[row]?.[column] ?? '', boost, cut })),
).toSorted((a, b) => a.name.localeCompare(b.name));

/** A spread anyone could have saved, brought back inside the rules, stat by stat. */
export function clampStatPoints(points: readonly unknown[]): readonly number[] {
  let left = MAX_STAT_POINTS;
  return TRAINED_STATS.map((_, index) => {
    const wanted = points[index];
    const value =
      typeof wanted === 'number' && Number.isFinite(wanted)
        ? Math.min(Math.max(0, Math.trunc(wanted)), MAX_POINTS_PER_STAT, left)
        : 0;
    left -= value;
    return value;
  });
}

/** The spread with one stat set to `value`, or as close to it as the points left allow. */
export function withStatPoints(
  points: readonly number[],
  stat: TrainedStat,
  value: number,
): readonly number[] {
  const index = TRAINED_STATS.indexOf(stat);
  const spent = points.reduce((sum, entry, at) => (at === index ? sum : sum + entry), 0);
  const allowed = Math.min(MAX_POINTS_PER_STAT, MAX_STAT_POINTS - spent);
  const next = Math.min(Math.max(0, Math.trunc(Number.isFinite(value) ? value : 0)), allowed);
  return TRAINED_STATS.map((_, at) => (at === index ? next : (points[at] ?? 0)));
}

/** One stat in battle, from its base value, its Stat Points and the alignment's name. */
export function championsStat(
  stat: TrainedStat,
  base: number,
  points: number,
  alignment: string | null,
): number {
  const untrained = calculateStat(stat, base, CHAMPIONS_LEVEL, PERFECT_IV, 0);
  if (stat === 'hp') return untrained === 1 ? 1 : untrained + points;
  const chosen = STAT_ALIGNMENTS.find(({ name }) => name === alignment);
  if (chosen === undefined || chosen.boost === chosen.cut) return untrained + points;
  const percent = chosen.boost === stat ? 110 : chosen.cut === stat ? 90 : 100;
  return Math.floor(((untrained + points) * percent) / 100);
}
