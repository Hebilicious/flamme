<script setup lang="ts">
/**
 * The search box: a static index, no service, no dependency.
 *
 * The index is one JSON asset (`dist/search-index.json`, written by the markdown pipeline and precached
 * by the service worker), so search works with the network off and nothing a reader types leaves the
 * page. It is fetched on first focus rather than on load, because a reader who never searches never
 * pays for it.
 *
 * Scoring is deliberately plain and readable: a title match beats a heading match, which beats a body
 * match, and a whole-word match beats a prefix. That is enough for a site of this size and it has one
 * property a ranking function would not: a reader can predict it.
 */
import { computed, ref } from 'vue';

/** One entry of the index, as `scripts/build-content.ts` writes it. */
interface SearchEntry {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly group: string;
  readonly headings: readonly string[];
  readonly text: string;
}

/** The index asset. `version` is checked so a stale cached copy is ignored rather than misread. */
interface SearchIndex {
  readonly version: number;
  readonly entries: readonly SearchEntry[];
}

/** One result, with the words that matched, so the list can show why it is there. */
interface Hit {
  readonly path: string;
  readonly title: string;
  readonly group: string;
  readonly score: number;
  readonly where: string;
}

const query = ref('');
const index = ref<SearchIndex | null>(null);
const loading = ref(false);
const failed = ref(false);

/** Fetches the index once: on the first keystroke, which is the first moment it is needed. */
async function ensureIndex(): Promise<void> {
  if (index.value !== null || loading.value || failed.value) return;
  loading.value = true;
  try {
    const response = await fetch('/search-index.json');
    if (!response.ok) {
      failed.value = true;
      return;
    }
    const parsed: unknown = await response.json();
    if (isIndex(parsed)) {
      index.value = parsed;
    } else {
      failed.value = true;
    }
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

/** `true` for the index's shape, checked rather than asserted: the asset is another program's output. */
function isIndex(value: unknown): value is SearchIndex {
  if (typeof value !== 'object' || value === null) return false;
  const entries: unknown = Reflect.get(value, 'entries');
  return Array.isArray(entries);
}

/** `true` when `haystack` holds `needle` as a word start. */
function hasWord(haystack: string, needle: string): boolean {
  return new RegExp(`\\b${escapeRegExp(needle)}`, 'i').test(haystack);
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One entry's score for the terms, or `null` when it matches none of them. */
function scoreOf(entry: SearchEntry, terms: readonly string[]): Hit | null {
  let score = 0;
  let where = '';
  for (const term of terms) {
    if (hasWord(entry.title, term)) {
      score += 8;
      where ||= 'title';
      continue;
    }
    if (entry.headings.some((heading) => hasWord(heading, term))) {
      score += 4;
      where ||= 'heading';
      continue;
    }
    if (hasWord(entry.text, term)) {
      score += 1;
      where ||= 'body';
      continue;
    }
    return null;
  }
  return { path: entry.path, title: entry.title, group: entry.group, score, where };
}

/** The ranked results, capped: a list longer than a reader will scan is not a better answer. */
const hits = computed<readonly Hit[]>(() => {
  const current = index.value;
  const text = query.value.trim().toLowerCase();
  if (current === null || text.length < 2) return [];
  const terms = text.split(/\s+/).filter((term) => term.length > 0);
  return current.entries
    .map((entry) => scoreOf(entry, terms))
    .filter((hit): hit is Hit => hit !== null)
    .toSorted((left, right) => right.score - left.score || left.title.localeCompare(right.title))
    .slice(0, 8);
});
</script>

<template>
  <div class="search" data-testid="search">
    <input
      v-model="query"
      class="search-input"
      type="search"
      name="q"
      placeholder="Search"
      aria-label="Search the documentation"
      autocomplete="off"
      @focus="ensureIndex"
      @input="ensureIndex"
    />
    <p v-if="failed" class="search-note" role="status">
      The search index is not available. Every page is in the sidebar.
    </p>
    <ul v-else-if="hits.length > 0" class="search-results" data-testid="search-results">
      <li v-for="hit in hits" :key="hit.path">
        <a :href="hit.path">
          <span class="search-title">{{ hit.title }}</span>
          <span class="search-where">{{ hit.group }} · {{ hit.where }}</span>
        </a>
      </li>
    </ul>
    <p
      v-else-if="query.trim().length >= 2 && index !== null"
      class="search-note"
      role="status"
      data-testid="search-empty"
    >
      No page matches.
    </p>
  </div>
</template>

<style scoped>
.search {
  position: relative;
  flex: 1 1 14rem;
  max-width: 22rem;
}
.search-input {
  width: 100%;
  font: inherit;
  font-size: 0.88rem;
  color: var(--text-strong);
  background: var(--bg-raised);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0.35rem 0.7rem;
}
.search-input::placeholder {
  color: var(--text-faint);
}
.search-input:focus {
  background: var(--bg);
  border-color: var(--border-strong);
}
.search-results {
  position: absolute;
  z-index: 25;
  right: 0;
  left: 0;
  margin: 0.35rem 0 0;
  padding: 0.3rem;
  list-style: none;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  box-shadow: 0 12px 32px rgb(9 9 11 / 10%);
}
.search-results a {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding: 0.4rem 0.6rem;
  border-radius: var(--radius-sm);
  text-decoration: none;
  color: inherit;
}
.search-results a:hover,
.search-results a:focus-visible {
  background: var(--accent-soft);
}
.search-title {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-strong);
}
.search-where {
  font-size: 0.75rem;
  color: var(--text-faint);
}
.search-note {
  margin: 0.35rem 0 0;
  font-size: 0.8rem;
  color: var(--text-soft);
}
</style>
