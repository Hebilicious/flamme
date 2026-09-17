/**
 * The generation the reader is looking at: **one query key**, read and written in one place.
 *
 * Two screens carry it, which is why it is not a field of either one:
 *
 * - the dex list's generation chips (`/dex?gen=3`), which filter the 1025 rows;
 * - the species page (`/742?gen=1`), whose learnset is **partitioned by generation** because a
 *   learnset is per game (Bulbasaur learns 23 moves in Red/Blue and 48 in Scarlet/Violet).
 *
 * The URL is the state (`q`, `type` and `gen` are the list's three filters, and the species page's
 * learnset reads the same `gen` key), so this module is a thin layer over the query rather than a
 * second source of truth: it owns the key, the "is this value a generation at all" rule, the default
 * (no choice: the key is absent), and the two fallbacks a screen needs when the choice is not
 * something it can show.
 *
 * `null` is "no choice", and the species screen then uses the newest generation the species appears
 * in (`shared/learnset.ts`) — the same default the fixture API answers with when no `generation` is
 * asked for, so the counter reads `3 / 48` for Bulbasaur without a request.
 *
 * A chip press does not fetch. The species screen's one read carries every generation
 * (`pages/[[id]]/+page.gql`), and the list's one read carries the whole dex, so the choice is a local
 * filter on both screens, and the URL it is written to is the same route's query, which is the same
 * document.
 */
import type { LocationQuery, LocationQueryRaw } from 'vue-router';

import { newestGeneration } from '../shared/learnset.js';
import { queryValue, withoutQueryKeys } from './query-value.js';

/** The query key the generation lives under, on both screens. */
export const GENERATION_QUERY_KEY = 'gen';

/**
 * The generations the National Dex has, as the membership test a URL value is measured against.
 *
 * A value that is not one of these is **not a generation**: `?gen=99` and `?gen=abc` are no choice,
 * exactly like an absent key, and the URL is left alone rather than rewritten (`generationFromQuery`
 * only reads).
 */
export const FIRST_GENERATION = 1;
export const LAST_GENERATION = 9;

/** The generation a query value names, or `null` for "no choice": absent, empty, or not a generation. */
export function generationFromQuery(value: unknown): number | null {
  const raw = queryValue(value);
  if (raw === null) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= FIRST_GENERATION && parsed <= LAST_GENERATION
    ? parsed
    : null;
}

/**
 * The query with the generation written into it, or dropped when the reader has no choice.
 *
 * The default is omitted rather than written as `gen=`: a shared URL stays the shortest spelling of
 * the view it reproduces, and re-pasting it lands on the same screen.
 */
export function withGeneration(query: LocationQuery, generation: number | null): LocationQueryRaw {
  const next = withoutQueryKeys(query, [GENERATION_QUERY_KEY]);
  if (generation !== null) {
    next[GENERATION_QUERY_KEY] = String(generation);
  }
  return next;
}

/** The query a species link carries, so the reader's generation choice follows them between screens. */
export function generationLinkQuery(generation: number | null): LocationQueryRaw {
  return generation === null ? {} : { [GENERATION_QUERY_KEY]: String(generation) };
}

/** The chips' own toggle: choosing the generation that is already chosen clears it again. */
export function toggledGeneration(chosen: number | null, pressed: number): number | null {
  return chosen === pressed ? null : pressed;
}

/**
 * The generation a screen that **offers** a list of generations can show: the choice when it is one
 * of them, and no choice otherwise (the list's chips then read `all gens`).
 *
 * This is the list's fallback, and it is why an unknown value in the URL cannot leave the screen
 * filtered to nothing: the generation the reader cannot see a chip for is not a filter the screen is
 * showing.
 */
export function offeredGeneration(
  chosen: number | null,
  offered: readonly number[],
): number | null {
  return chosen !== null && offered.includes(chosen) ? chosen : null;
}

/**
 * The generation a learnset is shown in: the choice when the species has a learnset there, and its
 * own **newest** otherwise.
 *
 * A chosen generation the species is not in falls back to its newest: a learnset panel that shows
 * nothing is not a learnset, and 248 of the 1025 species were last printed before Gen 9. The chips
 * render this effective generation, so the fallback is visible rather than silent.
 */
export function effectiveGeneration(
  chosen: number | null,
  learnset: readonly { readonly generation: number }[],
): number | null {
  if (chosen === null || !learnset.some((entry) => entry.generation === chosen)) {
    return newestGeneration(learnset);
  }
  return chosen;
}
