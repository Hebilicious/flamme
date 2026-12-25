/** The shareable, committed Dex view. The default order and empty facets have no URL key. */
import type { LocationQuery, LocationQueryRaw } from 'vue-router';

import type { DexFilter } from '../shared/dex-search.js';
import {
  GENERATION_QUERY_KEY,
  generationFromQuery,
  offeredGeneration,
} from './generation-filter.js';
import { queryValue, withoutQueryKeys } from './query-value.js';

export const SEARCH_QUERY_KEY = 'q';
export const TYPE_QUERY_KEY = 'type';
export const DEX_FILTER_KEYS = [
  SEARCH_QUERY_KEY,
  TYPE_QUERY_KEY,
  GENERATION_QUERY_KEY,
  'type2',
  'flags',
  'fav',
  'favorite',
  'party',
  'view',
  'sort',
] as const;

export const categories = [
  { id: 'starter', label: 'Starter', field: 'isStarter' },
  { id: 'legendary', label: 'Legendary', field: 'isLegendary' },
  { id: 'mythical', label: 'Mythical', field: 'isMythical' },
  { id: 'baby', label: 'Baby', field: 'isBaby' },
  { id: 'ultra-beast', label: 'Ultra Beast', field: 'isUltraBeast' },
  { id: 'paradox', label: 'Paradox', field: 'isParadox' },
  { id: '3d', label: '3D', field: 'has3d' },
] as const;

export const statColumns = [
  { key: 'hp', label: 'HP', field: 'hp' },
  { key: 'atk', label: 'Atk', field: 'attack' },
  { key: 'def', label: 'Def', field: 'defense' },
  { key: 'spa', label: 'SpA', field: 'special-attack' },
  { key: 'spd', label: 'SpD', field: 'special-defense' },
  { key: 'spe', label: 'Spe', field: 'speed' },
] as const;

export const sortColumns = [
  { key: 'id', label: '#' },
  { key: 'name', label: 'Name' },
  { key: 'gen', label: 'Gen' },
  { key: 'bst', label: 'BST' },
  ...statColumns,
] as const;

export type Category = (typeof categories)[number]['id'];
export type SortKey = (typeof sortColumns)[number]['key'];
export interface SortTerm {
  readonly key: SortKey;
  readonly desc: boolean;
}
export interface DexView extends DexFilter {
  readonly type2: string | null;
  readonly flags: readonly Category[];
  readonly fav: boolean;
  readonly party: boolean;
  readonly view: 'grid' | 'table';
  readonly sort: readonly SortTerm[];
}

export const defaultOrder: readonly SortTerm[] = [{ key: 'id', desc: false }];
export const emptyFacets = {
  type: null,
  type2: null,
  generation: null,
  flags: [],
  fav: false,
  party: false,
} as const;

export function searchFromQuery(value: unknown): string {
  return queryValue(value) ?? '';
}

export function typeFromQuery(value: unknown, offered: readonly string[]): string | null {
  const raw = queryValue(value)?.toLowerCase();
  return offered.find((type) => type.toLowerCase() === raw) ?? null;
}

function orderFromQuery(value: unknown): readonly SortTerm[] {
  const order: SortTerm[] = [];
  for (const term of queryValue(value)?.toLowerCase().split(',') ?? []) {
    const name = term.replace(/^-/, '');
    const column = sortColumns.find(({ key }) => key === name);
    if (column && !order.some(({ key }) => key === column.key)) {
      order.push({ key: column.key, desc: term.startsWith('-') });
    }
  }
  return order.length ? order : defaultOrder;
}

export function dexFilterFromQuery(
  query: LocationQuery,
  options: { readonly types: readonly string[]; readonly generations: readonly number[] },
): DexView {
  const first = typeFromQuery(query[TYPE_QUERY_KEY], options.types);
  const second = typeFromQuery(query['type2'], options.types);
  const flags = new Set(queryValue(query['flags'])?.toLowerCase().split(','));
  return {
    search: searchFromQuery(query[SEARCH_QUERY_KEY]),
    type: first ?? second,
    type2: first === null || first === second ? null : second,
    generation: offeredGeneration(
      generationFromQuery(query[GENERATION_QUERY_KEY]),
      options.generations,
    ),
    flags: categories.filter(({ id }) => flags.has(id)).map(({ id }) => id),
    fav: queryValue(query['fav'] ?? query['favorite']) === '1',
    party: queryValue(query['party']) === '1',
    view: queryValue(query['view']) === 'grid' ? 'grid' : 'table',
    sort: orderFromQuery(query['sort']),
  };
}

export function dexQueryFromFilter(
  query: LocationQuery,
  filter: DexFilter & Partial<DexView>,
): LocationQueryRaw {
  const next = withoutQueryKeys(query, DEX_FILTER_KEYS);
  if (filter.search.trim()) next[SEARCH_QUERY_KEY] = filter.search;
  if (filter.type) next[TYPE_QUERY_KEY] = filter.type;
  if (filter.type2) next['type2'] = filter.type2;
  if (filter.generation !== null) next[GENERATION_QUERY_KEY] = String(filter.generation);
  if (filter.flags?.length) next['flags'] = filter.flags.join(',');
  if (filter.fav) next['fav'] = '1';
  if (filter.party) next['party'] = '1';
  if (filter.view === 'grid') next['view'] = filter.view;
  const order = filter.sort?.map(({ key, desc }) => (desc ? '-' + key : key)).join(',');
  if (order && order !== 'id') next['sort'] = order;
  return next;
}

export function changeOrder(order: readonly SortTerm[], key: SortKey, append: boolean): SortTerm[] {
  const selected = order.find((term) => term.key === key);
  const desc = selected ? !selected.desc : key !== 'id' && key !== 'name' && key !== 'gen';
  if (!append) return [{ key, desc }];
  if (!selected) return [...order, { key, desc }];
  return order.map((term) => (term.key === key ? { key, desc } : term));
}

export function orderLabel(order: readonly SortTerm[]): string {
  return order
    .map((term) => {
      const column = sortColumns.find(({ key }) => key === term.key);
      return (column?.label ?? term.key) + (term.desc ? ' ↓' : ' ↑');
    })
    .join(' · ');
}
