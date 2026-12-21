/**
 * Official Generation 9 18-type effectiveness matrix, battle stat formulas, and party coverage
 * analytics shared by the Pokédex GraphQL API and offline client views.
 */
import { TYPE_NAMES } from '../data/compact.js';

/** Canonical lowercase Pokémon type name. */
export type PokemonTypeName = (typeof TYPE_NAMES)[number];

/** Defensive effectiveness tier for one attacking type against a defending type combination. */
export type EffectivenessBucket =
  | 'immune'
  | 'quad-resist'
  | 'resist'
  | 'neutral'
  | 'weak'
  | 'quad-weak';

/** Single attacking type's defensive multiplier against a Pokémon. */
export interface TypeDefenseEntry {
  readonly type: PokemonTypeName;
  readonly multiplier: number;
  readonly bucket: EffectivenessBucket;
}

/** Single attacking-to-defending matchup entry in the 18x18 type chart. */
export interface TypeChartEntry {
  readonly attack: PokemonTypeName;
  readonly defense: PokemonTypeName;
  readonly multiplier: number;
}

/** Offensive effectiveness summary for one or more attacking types. */
export interface OffensiveCoverageSummary {
  readonly superEffective: readonly PokemonTypeName[];
  readonly neutral: readonly PokemonTypeName[];
  readonly notVeryEffective: readonly PokemonTypeName[];
  readonly noEffect: readonly PokemonTypeName[];
}

/** Per-type defensive resilience readout for a 1..6 Pokémon battle party. */
export interface PartyTypeCoverageRow {
  readonly attackType: PokemonTypeName;
  readonly weakCount: number;
  readonly quadWeakCount: number;
  readonly resistCount: number;
  readonly immuneCount: number;
  readonly score: number;
}

/** Computed Min/Max stat bounds at a target level. */
export interface StatBounds {
  readonly min: number;
  readonly max: number;
}

/** Parsed gender split percentage for a species. */
export interface GenderSplit {
  readonly genderless: boolean;
  readonly malePercent: number;
  readonly femalePercent: number;
}

/**
 * Sparse non-1x offensive multipliers (Gen 6..9 canonical chart).
 * Any attacking -> defending pair omitted here has multiplier `1`.
 */
const CHART: Readonly<Record<PokemonTypeName, Readonly<Partial<Record<PokemonTypeName, number>>>>> =
  {
    normal: { rock: 0.5, ghost: 0, steel: 0.5 },
    fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
    water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
    electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
    grass: {
      fire: 0.5,
      water: 2,
      grass: 0.5,
      poison: 0.5,
      ground: 2,
      flying: 0.5,
      bug: 0.5,
      rock: 2,
      dragon: 0.5,
      steel: 0.5,
    },
    ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
    fighting: {
      normal: 2,
      ice: 2,
      poison: 0.5,
      flying: 0.5,
      psychic: 0.5,
      bug: 0.5,
      rock: 2,
      ghost: 0,
      dark: 2,
      steel: 2,
      fairy: 0.5,
    },
    poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
    ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
    flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
    psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
    bug: {
      fire: 0.5,
      grass: 2,
      fighting: 0.5,
      poison: 0.5,
      flying: 0.5,
      psychic: 2,
      ghost: 0.5,
      dark: 2,
      steel: 0.5,
      fairy: 0.5,
    },
    rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
    ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
    dragon: { dragon: 2, steel: 0.5, fairy: 0 },
    dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
    steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
    fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 },
  };

const TYPE_BY_NAME: ReadonlyMap<string, PokemonTypeName> = new Map(
  TYPE_NAMES.map((name) => [name, name]),
);

/** Normalizes any type label (e.g. `Fire` or `fire`) to a canonical lowercase type name. */
export function normalizeTypeName(value: string): PokemonTypeName | null {
  return TYPE_BY_NAME.get(value.toLowerCase()) ?? null;
}

/** Returns the single-type offensive multiplier of `attack` hitting `defense`. */
export function typeEffectiveness(attack: PokemonTypeName, defense: PokemonTypeName): number {
  return CHART[attack][defense] ?? 1;
}

/** Returns the combined multiplier of `attack` hitting a single- or dual-type defender. */
export function combinedEffectiveness(
  attack: PokemonTypeName,
  defenderTypes: readonly string[],
): number {
  let multiplier = 1;
  for (const raw of defenderTypes) {
    const defense = normalizeTypeName(raw);
    if (defense !== null) {
      multiplier *= typeEffectiveness(attack, defense);
    }
  }
  return multiplier;
}

/** Classifies a defensive multiplier into its display bucket. */
export function effectivenessBucket(multiplier: number): EffectivenessBucket {
  if (multiplier === 0) {
    return 'immune';
  }
  if (multiplier <= 0.25) {
    return 'quad-resist';
  }
  if (multiplier < 1) {
    return 'resist';
  }
  if (multiplier >= 4) {
    return 'quad-weak';
  }
  if (multiplier > 1) {
    return 'weak';
  }
  return 'neutral';
}

/** Formats a multiplier for compact UI badges (`4×`, `2×`, `½×`, `¼×`, `0×`, `1×`). */
export function formatMultiplier(multiplier: number): string {
  if (multiplier === 0) {
    return '0×';
  }
  if (multiplier === 0.25) {
    return '¼×';
  }
  if (multiplier === 0.5) {
    return '½×';
  }
  return `${String(multiplier)}×`;
}

/** Computes all 18 defensive matchups for a species' type combination. */
export function computeTypeDefenses(defenderTypes: readonly string[]): TypeDefenseEntry[] {
  return TYPE_NAMES.map((attack) => {
    const multiplier = combinedEffectiveness(attack, defenderTypes);
    return {
      type: attack,
      multiplier,
      bucket: effectivenessBucket(multiplier),
    };
  });
}

/** Computes the best offensive coverage across one or more attacking move types. */
export function computeOffensiveCoverage(attackTypes: readonly string[]): OffensiveCoverageSummary {
  const normalized = attackTypes
    .map(normalizeTypeName)
    .filter((value): value is PokemonTypeName => value !== null);
  const superEffective: PokemonTypeName[] = [];
  const neutral: PokemonTypeName[] = [];
  const notVeryEffective: PokemonTypeName[] = [];
  const noEffect: PokemonTypeName[] = [];

  for (const defense of TYPE_NAMES) {
    let best = normalized.length === 0 ? 1 : 0;
    for (const attack of normalized) {
      const value = typeEffectiveness(attack, defense);
      if (value > best) {
        best = value;
      }
    }
    if (best > 1) {
      superEffective.push(defense);
    } else if (best === 1) {
      neutral.push(defense);
    } else if (best > 0) {
      notVeryEffective.push(defense);
    } else {
      noEffect.push(defense);
    }
  }

  return { superEffective, neutral, notVeryEffective, noEffect };
}

/** Returns the full 18x18 type chart flattened in canonical type order. */
export function buildFullTypeChart(): TypeChartEntry[] {
  const entries: TypeChartEntry[] = [];
  for (const attack of TYPE_NAMES) {
    for (const defense of TYPE_NAMES) {
      entries.push({
        attack,
        defense,
        multiplier: typeEffectiveness(attack, defense),
      });
    }
  }
  return entries;
}

/** Computes per-type defensive coverage counts across a team of 1..6 Pokémon. */
export function computePartyTypeCoverage(
  teamTypes: readonly (readonly string[])[],
): PartyTypeCoverageRow[] {
  return TYPE_NAMES.map((attackType) => {
    let weakCount = 0;
    let quadWeakCount = 0;
    let resistCount = 0;
    let immuneCount = 0;
    for (const memberTypes of teamTypes) {
      const mult = combinedEffectiveness(attackType, memberTypes);
      if (mult === 0) {
        immuneCount += 1;
      } else if (mult < 1) {
        resistCount += 1;
      } else if (mult >= 4) {
        weakCount += 1;
        quadWeakCount += 1;
      } else if (mult > 1) {
        weakCount += 1;
      }
    }
    const score = immuneCount * 2 + resistCount - weakCount - quadWeakCount;
    return {
      attackType,
      weakCount,
      quadWeakCount,
      resistCount,
      immuneCount,
      score,
    };
  });
}

/**
 * Official Pokémon stat formula for a given base stat, level, IV, EV, and nature multiplier.
 * Shedinja's 1 base HP is always 1 HP regardless of level, IVs, or EVs.
 */
export function calculateStat(
  statKey: string,
  base: number,
  level: number,
  iv: number,
  ev: number,
  nature: 0.9 | 1 | 1.1 = 1,
): number {
  const evTerm = Math.floor(ev / 4);
  if (statKey === 'hp') {
    if (base === 1) {
      return 1;
    }
    return Math.floor(((2 * base + iv + evTerm) * level) / 100) + level + 10;
  }
  const core = Math.floor(((2 * base + iv + evTerm) * level) / 100) + 5;
  return Math.floor(core * nature);
}

/**
 * Min and Max possible stat values at `level` (default 100), matching PokemonDB conventions:
 * Min = 0 IV, 0 EV, hindering nature (0.9×); Max = 31 IV, 252 EV, beneficial nature (1.1×).
 */
export function statBoundsAtLevel(statKey: string, base: number, level = 100): StatBounds {
  return {
    min: calculateStat(statKey, base, level, 0, 0, 0.9),
    max: calculateStat(statKey, base, level, 31, 252, 1.1),
  };
}

/** Approximate Gen 3+ Poké Ball catch chance at full HP with no status condition. */
export function catchProbabilityPercent(captureRate: number): number {
  if (captureRate <= 0) {
    return 0;
  }
  const clamped = Math.min(255, captureRate);
  const a = clamped / 3;
  if (a >= 255) {
    return 100;
  }
  const b = 65536 / (255 / a) ** 0.1875;
  const prob = Math.min(1, (b / 65536) ** 4);
  return Math.round(prob * 1000) / 10;
}

/** Formats decimetres into both metric and imperial height (`0.7 m (2′04″)`). */
export function formatHeight(decimetres: number): {
  readonly metric: string;
  readonly imperial: string;
} {
  const meters = decimetres / 10;
  const totalInches = Math.round(meters * 39.3701);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return {
    metric: `${meters.toFixed(1)} m`,
    imperial: `${String(feet)}′${String(inches).padStart(2, '0')}″`,
  };
}

/** Formats hectograms into both metric and imperial weight (`6.9 kg (15.2 lbs)`). */
export function formatWeight(hectograms: number): {
  readonly metric: string;
  readonly imperial: string;
} {
  const kg = hectograms / 10;
  const lbs = kg * 2.20462;
  return {
    metric: `${kg.toFixed(1)} kg`,
    imperial: `${lbs.toFixed(1)} lbs`,
  };
}

/** Decodes PokeAPI's `-1..8` eighth-female gender rate into percentages. */
export function parseGenderRate(genderRate: number): GenderSplit {
  if (genderRate < 0) {
    return { genderless: true, malePercent: 0, femalePercent: 0 };
  }
  const femalePercent = Math.round((genderRate / 8) * 1000) / 10;
  const malePercent = Math.round((100 - femalePercent) * 10) / 10;
  return { genderless: false, malePercent, femalePercent };
}

/** Converts egg hatch cycles into approximate base steps (`(cycles + 1) * 255`). */
export function eggCycleSteps(hatchCounter: number): number {
  return Math.max(0, hatchCounter) * 255;
}
