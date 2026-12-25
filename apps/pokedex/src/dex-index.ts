import { normalizeSearchText, queryDigits } from '../shared/dex-search.js';
import { categories, statColumns, type DexView, type SortKey } from './dex-query.js';
import type { DexNode } from './dex-types.js';
import { inFavorites } from './favorite-machine.js';

export function statValue(stats: unknown, field: string): number | null {
  if (typeof stats !== 'object' || stats === null) return null;
  const value: unknown = Reflect.get(stats, field);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function statTier(value: number): string {
  if (value < 50) return 'low';
  if (value < 80) return 'fair';
  if (value < 100) return 'average';
  if (value < 120) return 'good';
  if (value < 150) return 'high';
  return 'elite';
}

export function indexSpecies(node: DexNode) {
  const name = normalizeSearchText(node.name);
  return {
    node,
    name,
    number: String(node.id),
    japanese: node.classification.japaneseName.normalize('NFKC'),
    words: name + ' ' + normalizeSearchText(node.classification.genus),
  };
}
type Entry = ReturnType<typeof indexSpecies>;

export function speciesRanker(input: string): (entry: Entry) => number {
  const query = input.trim().normalize('NFKC');
  const text = normalizeSearchText(query);
  const digits = queryDigits(query);
  const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query);
  const words = text.split(' ');
  return (entry) => {
    if (japanese) {
      if (entry.japanese === query) return 0;
      if (entry.japanese.startsWith(query)) return 1;
      return entry.japanese.includes(query) ? 2 : -1;
    }
    if (text === entry.name || digits === entry.number) return 0;
    if (entry.name.startsWith(text) || (digits && entry.number.startsWith(digits))) return 1;
    return words.every((word) => entry.words.includes(word)) ? 2 : -1;
  };
}

function valueOf(entry: Entry, key: SortKey): string | number | null {
  const { node } = entry;
  switch (key) {
    case 'id':
      return node.id;
    case 'name':
      return entry.name;
    case 'gen':
      return node.generation;
    case 'bst':
      return node.baseStatTotal;
    default:
      return statValue(node.base_stats, statColumns.find((stat) => stat.key === key)?.field ?? '');
  }
}

function compare(left: Entry, right: Entry, order: DexView['sort']): number {
  for (const { key, desc } of order) {
    const a = valueOf(left, key);
    const b = valueOf(right, key);
    if (a === b) continue;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a < b ? -1 : 1) * (desc ? -1 : 1);
  }
  return left.node.id - right.node.id;
}

export function selectSpecies(
  index: readonly Entry[],
  filter: DexView,
  party: readonly number[],
): DexNode[] {
  const rank = speciesRanker(filter.search);
  const flags = categories.filter(({ id }) => filter.flags.includes(id));
  const types = [filter.type, filter.type2].filter((type) => type !== null);
  const matches = index.filter((entry) => {
    const { node } = entry;
    return (
      (filter.generation === null || node.generation === filter.generation) &&
      types.every((type) => node.types.some((item) => item === type)) &&
      (!filter.fav || inFavorites(node.id)) &&
      (!filter.party || party.includes(node.id)) &&
      (!flags.length ||
        flags.some(({ field }) =>
          field === 'has3d' ? node.media.has3d : node.classification[field],
        )) &&
      (!filter.search || rank(entry) >= 0)
    );
  });
  matches.sort((a, b) => compare(a, b, filter.sort));
  return matches.map(({ node }) => node);
}
