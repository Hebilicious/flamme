/**
 * The dex's search and filter rules, in one place.
 *
 * Two callers run them: the fixture API's `speciesList` resolver (server-side filtering, paginated)
 * and the app's list view (filtering the list it already holds, so a keystroke costs no request).
 * They must agree, otherwise "search works offline" would mean something different from "search
 * works online", so the rules live here and both import them.
 *
 * A query matches a species when it is empty, when its digits prefix the dex number, or when its
 * letters appear in the name, the slug or the display name. Type names are compared case-insensitively
 * (the API sends the enum's `Grass`, the dataset stores `grass`). Accents are folded ("flabebe" finds
 * "Flabébé") and so is punctuation ("mr mime" finds "Mr. Mime").
 */

/**
 * The National Dex size the app ships (Gen 1..9). The API reports it as `speciesCount` and the
 * generator's dataset test asserts the fixture serves exactly this many species.
 */
export const DEX_SIZE = 1025;

/** The fields a dex entry must expose to be searchable. */
export interface DexSearchEntry {
  readonly id: number;
  /**
   * The name: the API slug server-side (`mr-mime`), the rendered English name in the app, which
   * only ever holds one of the two.
   */
  readonly name: string;
  /** The English name, when the caller has it as well as the slug. */
  readonly display_name?: string;
}

/** Lower-cases, folds accents and collapses everything that is not a letter or a digit. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The digits of a query, so `#25`, `#025` and `25` all prefix-match dex number 25. */
function queryDigits(query: string): string {
  const digits = query.replace(/[^0-9]/g, '').replace(/^0+/, '');
  return digits === '0' ? '' : digits;
}

/**
 * True when one entry matches a free-text query.
 *
 * A query that contains digits matches the dex number's prefix as well as the names, so typing `25`
 * finds Pikachu and `1` finds everything from 1 to 199 alongside the names containing "1".
 */
export function matchesDexSearch(entry: DexSearchEntry, query: string): boolean {
  const needle = normalizeSearchText(query);
  if (needle.length === 0) {
    return true;
  }
  const digits = queryDigits(query);
  if (digits.length > 0 && String(entry.id).startsWith(digits)) {
    return true;
  }
  const haystack = `${normalizeSearchText(entry.name)} ${normalizeSearchText(entry.display_name ?? '')}`;
  if (haystack.includes(needle)) {
    return true;
  }
  // Every word of the query has to appear somewhere, so "mime mr" finds Mr. Mime.
  return needle.split(' ').every((word) => haystack.includes(word));
}

/** The three filter controls the list view offers. */
export interface DexFilter {
  /** Free text: name, slug or dex number. */
  readonly search: string;
  /** A type name (lower-case, as the dataset stores it), or `null` for every type. */
  readonly type: string | null;
  /** A generation, 1..9, or `null` for every generation. */
  readonly generation: number | null;
}

/** The empty filter: the whole dex, in dex order. */
export const EMPTY_DEX_FILTER: DexFilter = { search: '', type: null, generation: null };

/** A dex entry plus the fields the type and generation filters read. */
export interface DexFilterEntry extends DexSearchEntry {
  readonly types: readonly string[];
  readonly generation: number;
}

/** True when one entry passes the search box, the type filter and the generation filter. */
export function matchesDexFilter(entry: DexFilterEntry, filter: DexFilter): boolean {
  if (!matchesDexSearch(entry, filter.search)) {
    return false;
  }
  if (filter.type !== null) {
    // The API answers with the `Type` enum's values (`Grass`); the dataset stores them lower-case.
    // The comparison folds case so a filter typed either way matches the same rows.
    const wanted = filter.type.toLowerCase();
    if (!entry.types.some((type) => type.toLowerCase() === wanted)) {
      return false;
    }
  }
  return filter.generation === null || entry.generation === filter.generation;
}

/**
 * Filters a whole dex. Order is preserved (dex order), and the input array is never mutated, so the
 * result can be rendered directly by the virtualized list.
 */
export function filterDex<TEntry extends DexFilterEntry>(
  entries: readonly TEntry[],
  filter: DexFilter,
): TEntry[] {
  return entries.filter((entry) => matchesDexFilter(entry, filter));
}

/** `1` -> `#0001`: the fixed-width label the list and the detail header render. */
export function formatDexNumber(id: number): string {
  return `#${String(id).padStart(4, '0')}`;
}

/** The Roman numeral of a generation, as the filter bar labels it. */
export function generationLabel(generation: number): string {
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
  return numerals[generation - 1] ?? String(generation);
}

/** The generation's regional dex name, for the filter's tooltip and the mobile chips. */
export function generationRegion(generation: number): string {
  const regions = [
    'Kanto',
    'Johto',
    'Hoenn',
    'Sinnoh',
    'Unova',
    'Kalos',
    'Alola',
    'Galar',
    'Paldea',
  ];
  return regions[generation - 1] ?? '';
}
