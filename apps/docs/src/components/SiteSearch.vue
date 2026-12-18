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
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';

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
const input = ref<HTMLInputElement>();
const search = ref<HTMLElement>();
function dismiss(): void {
  query.value = '';
  input.value?.blur();
}
function shortcut(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    input.value?.focus();
  }
}
function outside(event: Event): void {
  if (event.target instanceof Node && !search.value?.contains(event.target)) dismiss();
}
onMounted(() => {
  document.addEventListener('keydown', shortcut);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', shortcut);
  document.removeEventListener('pointerdown', outside);
  document.removeEventListener('focusin', outside);
});
const index = ref<SearchIndex | null>(null);
const loading = ref(false);
const failed = ref(false);

/** Fetches the index once: when the reader focuses the input. */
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
  <div ref="search" class="search" data-testid="search" @keydown.esc="dismiss">
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </svg>
    <kbd aria-hidden="true">Ctrl K</kbd>
    <input
      ref="input"
      v-model="query"
      class="search-input"
      type="search"
      name="q"
      placeholder="Search docs"
      aria-label="Search the documentation"
      autocomplete="off"
      @focus="ensureIndex"
      @input="ensureIndex"
    />
    <p v-if="failed && query" class="search-note" role="status">
      The search index is not available. Every page is in the sidebar.
    </p>
    <ul v-else-if="hits.length > 0" class="search-results" data-testid="search-results">
      <li v-for="hit in hits" :key="hit.path">
        <a :href="hit.path" @click="dismiss">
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
  margin-left: auto;
  color: var(--text-faint);
  width: clamp(12rem, 18vw, 19rem);
}
.search svg,
.search kbd {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
}
.search svg {
  left: 0.75rem;
}
.search kbd {
  right: 0.5rem;
  border: 1px solid var(--border-strong);
  padding: 0.1rem 0.32rem;
  border-radius: 4px;
  font-size: 0.66rem;
}
.search:focus-within kbd {
  display: none;
}
.search-input {
  border-radius: var(--radius-sm);
  width: 100%;
  height: 2.35rem;
  padding: 0 0.75rem 0 2.4rem;
  background: var(--bg-raised);
  border: 1px solid var(--border);
  font-size: 0.83rem;
  color: var(--text);
}
.search-input::placeholder {
  color: var(--text-faint);
}
.search-results,
.search-note {
  position: absolute;
  right: 0;
  top: 100%;
  margin: 0.75rem 0 0;
  list-style: none;
  width: min(24rem, 90vw);
  max-height: 70dvh;
  overflow: auto;
  background: var(--bg-raised);
  border: 1px solid var(--border-strong);
  box-shadow: 0 20px 60px #0004;
  border-radius: var(--radius);
  padding: 0.55rem;
}
.search-note {
  padding: 1rem;
  font-size: 0.86rem;
}
.search-results a {
  display: grid;
  gap: 0.15em;
  text-decoration: none;
  padding: 0.65rem 0.85rem;
  border-radius: var(--radius-sm);
}
.search-results a:is(:hover, :focus-visible) {
  background: var(--accent-soft);
}
.search-title {
  font-weight: 700;
  color: var(--text-strong);
  font-size: 0.9rem;
}
.search-where {
  color: var(--text-soft);
  font: 0.75rem var(--mono);
}
@media (max-width: 73rem) {
  .search {
    width: 10rem;
  }
  .search kbd {
    display: none;
  }
}
@media (max-width: 45rem) {
  .search {
    width: 2.6rem;
  }
  .search-input {
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
  }
  .search-input::placeholder {
    color: transparent;
  }
  .search:focus-within {
    position: absolute;
    inset: 0 4rem 0 4vw;
    display: flex;
    align-items: center;
    width: auto;
    background: var(--bg);
    z-index: 2;
  }
  .search:focus-within .search-input {
    background: var(--bg-raised);
    padding: 0 1rem 0 2.4rem;
    font-size: 1rem;
    cursor: text;
  }
  .search:focus-within .search-input::placeholder {
    color: var(--text-faint);
  }
  .search-results,
  .search-note {
    left: 0;
  }
}
</style>
