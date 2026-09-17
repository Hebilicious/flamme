/**
 * The dex list's three filters as **URL state**: `/dex?q=<search>&type=<type>&gen=<generation>`.
 *
 * The search box, the type chips and the generation chips used to live in the component's own state
 * (and the generation in a module-level ref), which meant a filtered view could not be shared,
 * bookmarked or restored by a reload: the reader had to rebuild it by hand. The route's query is now
 * the one source of truth — the inputs read it, a change writes it, and a pasted URL reproduces the
 * view exactly.
 *
 * What is **not** in the URL is anything the reader did not choose: an empty search and the default
 * (`all types`, `all gens`) are omitted rather than written as `q=&type=&gen=`, so the canonical URL
 * of the unfiltered dex is `/dex`. A value the URL carries and the app does not recognise is treated
 * as no choice, and the URL is left exactly as it was: nothing here ever writes back what it read.
 *
 * The module is deliberately about the *mapping* and nothing else: it does not know what a valid type
 * is (the API's own enum does, and the loaded dex is what says which of them exist), it does not
 * filter, and it does not navigate. The list view owns the navigation (`router.replace` while the
 * reader types, `router.push` for a chip) so the history holds views rather than keystrokes.
 */
import type { LocationQuery, LocationQueryRaw } from 'vue-router';

import type { DexFilter } from '../shared/dex-search.js';
import {
  GENERATION_QUERY_KEY,
  generationFromQuery,
  offeredGeneration,
} from './generation-filter.js';
import { queryValue, withoutQueryKeys } from './query-value.js';

/** The search box's query key. */
export const SEARCH_QUERY_KEY = 'q';

/** The type chips' query key. */
export const TYPE_QUERY_KEY = 'type';

/** The three keys this module owns, and the only ones a filter write touches. */
export const DEX_FILTER_KEYS = [SEARCH_QUERY_KEY, TYPE_QUERY_KEY, GENERATION_QUERY_KEY] as const;

/** The reader's search text, or `''` for no search. */
export function searchFromQuery(value: unknown): string {
  return queryValue(value) ?? '';
}

/**
 * The type a query value names, or `null` for "no choice".
 *
 * The comparison folds case (the API sends the enum's `Grass`, the dataset stores `grass`) and is
 * measured against the types the loaded dex actually offers: a value the chips cannot show, like
 * `?type=Banana`, is no choice rather than a filter that keeps nothing.
 */
export function typeFromQuery(value: unknown, offered: readonly string[]): string | null {
  const raw = queryValue(value);
  if (raw === null) {
    return null;
  }
  return offered.find((type) => type.toLowerCase() === raw.toLowerCase()) ?? null;
}

/**
 * The list's filter, read from the route's query.
 *
 * The type and the generation are measured against what the loaded dex offers, which is why they are
 * arguments and not constants: a value the screen has no chip for is no choice, so an unknown value
 * in a pasted URL leaves the reader on the whole dex instead of an empty list.
 */
export function dexFilterFromQuery(
  query: LocationQuery,
  options: { readonly types: readonly string[]; readonly generations: readonly number[] },
): DexFilter {
  return {
    search: searchFromQuery(query[SEARCH_QUERY_KEY]),
    type: typeFromQuery(query[TYPE_QUERY_KEY], options.types),
    generation: offeredGeneration(
      generationFromQuery(query[GENERATION_QUERY_KEY]),
      options.generations,
    ),
  };
}

/**
 * The query that spells `filter`, with every other key (the mobile bar's `focus=search`) untouched.
 *
 * Empty and default values are dropped, which is what makes the canonical URLs short and a reload
 * exact: writing `q=` for an empty box would put a key in the URL that means nothing.
 */
export function dexQueryFromFilter(query: LocationQuery, filter: DexFilter): LocationQueryRaw {
  const next = withoutQueryKeys(query, DEX_FILTER_KEYS);
  const search = filter.search.trim();
  if (search !== '') {
    // the reader's own text, untrimmed: the box and the URL must not disagree about a trailing space
    next[SEARCH_QUERY_KEY] = filter.search;
  }
  if (filter.type !== null) {
    next[TYPE_QUERY_KEY] = filter.type;
  }
  if (filter.generation !== null) {
    next[GENERATION_QUERY_KEY] = String(filter.generation);
  }
  return next;
}
