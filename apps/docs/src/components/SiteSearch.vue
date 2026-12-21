<script setup vapor lang="ts">
/**
 * The search palette: a static index, no service, no dependency.
 *
 * The index is one JSON asset (`dist/search-index.json`, written by the markdown pipeline and precached
 * by the service worker), so search works with the network off and nothing a reader types leaves the
 * page. It is fetched on first open, because a reader who never searches never
 * pays for it.
 *
 * Scoring is deliberately plain and readable: a title match beats a heading match, which beats a body
 * match. That is enough for a site of this size and it has one
 * property a ranking function would not: a reader can predict it.
 */
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { destinations, navigateTo } from '../navigation.js';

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
const router = useRouter();
const palette = ref<HTMLDialogElement>();
const active = ref(0);
const shortcutLabel = ref('Ctrl K');
function dismiss() {
  palette.value?.close();
}
function toggle() {
  if (palette.value?.open) return dismiss();
  query.value = '';
  active.value = 0;
  palette.value?.showModal();
  input.value?.focus();
  void ensureIndex();
}
function shortcut(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    toggle();
  }
}
onMounted(() => {
  if (!palette.value?.isConnected) return;
  if (/Mac|iP(hone|ad)/.test(navigator.platform)) shortcutLabel.value = '⌘ K';
  document.addEventListener('keydown', shortcut);
});
onBeforeUnmount(() => document.removeEventListener('keydown', shortcut));
const index = ref<SearchIndex | null>(null);
const loading = ref(false);
const failed = ref(false);

/** Fetches the index once: when the palette opens. */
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
  return Reflect.get(value, 'version') === 1 && Array.isArray(entries);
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
      continue;
    }
    const heading = entry.headings.find((candidate) => hasWord(candidate, term));
    if (heading) {
      score += 4;
      where ||= heading;
      continue;
    }
    if (hasWord(entry.text, term)) {
      score += 1;
      const start = Math.max(0, entry.text.toLowerCase().indexOf(term) - 30);
      where ||= (start ? '…' : '') + entry.text.slice(start, start + 100);
      continue;
    }
    return null;
  }
  return {
    path: entry.path,
    title: entry.title,
    group: entry.group,
    score,
    where: where || entry.headings.find((heading) => heading !== entry.title) || entry.path,
  };
}

/** The ranked results, capped: a list longer than a reader will scan is not a better answer. */
const hits = computed<readonly Hit[]>(() => {
  const current = index.value;
  const text = query.value.trim().toLowerCase();
  if (!text)
    return destinations.map(([title, path]) => ({
      path,
      title,
      group: 'Jump to',
      where: path,
      score: 0,
    }));
  if (current === null) return [];
  const terms = text.split(/\s+/).filter((term) => term.length > 0);
  return current.entries
    .map((entry) => scoreOf(entry, terms))
    .filter((hit): hit is Hit => hit !== null)
    .toSorted((left, right) => right.score - left.score || left.title.localeCompare(right.title))
    .slice(0, 8);
});

function reveal() {
  palette.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
watch(
  hits,
  () => {
    active.value = 0;
    void nextTick(reveal);
  },
  { flush: 'post' },
);
function move(delta: number) {
  const length = hits.value.length;
  if (!length) return;
  active.value = (active.value + delta + length) % length;
  void nextTick(reveal);
}
function openResult(hit?: Hit) {
  if (!hit) return;
  dismiss();
  void navigateTo(router, hit.path);
}
</script>
<template>
  <div class="search" data-testid="search">
    <button
      type="button"
      class="trigger facet"
      aria-label="Search docs"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+k Control+k"
      @click="toggle"
    >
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
      <span>Search docs</span><kbd>{{ shortcutLabel }}</kbd>
    </button>
    <dialog ref="palette" aria-label="Search documentation" @click.self="dismiss">
      <div class="panel">
        <div class="prompt">
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="7" />
            <path d="m15 15 6 6" />
          </svg>
          <input
            ref="input"
            v-model="query"
            type="text"
            name="q"
            placeholder="Search documentation…"
            aria-label="Search the documentation"
            autocomplete="off"
            spellcheck="false"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="search-list"
            :aria-expanded="!!hits.length"
            :aria-activedescendant="hits.length ? 'hit-' + active : undefined"
            @keydown.down.prevent="move(1)"
            @keydown.up.prevent="move(-1)"
            @keydown.enter.prevent="!$event.isComposing && openResult(hits[active])"
          />
          <button type="button" aria-label="Close search" @click="dismiss">×</button>
        </div>
        <div class="caption" role="status">
          {{ query.trim() ? (loading ? 'Searching…' : hits.length + ' results') : 'Quick links' }}
          <span>Flamme</span>
        </div>
        <ul
          v-if="hits.length"
          id="search-list"
          data-testid="search-results"
          role="listbox"
          aria-label="Search results"
        >
          <li
            v-for="(hit, i) in hits"
            :id="'hit-' + i"
            :key="hit.path"
            class="facet"
            role="option"
            :aria-selected="active === i"
            @pointermove="active = i"
            @click="openResult(hit)"
          >
            <svg
              viewBox="0 0 20 22"
              width="18"
              height="20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              aria-hidden="true"
            >
              <path d="M3 2h9l5 5v13H3zM12 2v6h5M6 12h8m-8 4h5" />
            </svg>
            <div><b>{{ hit.title }}</b><small>{{ hit.where }}</small></div>
            <span class="group">{{ hit.group }}</span>
            <span aria-hidden="true" class="return">↵</span>
          </li>
        </ul>
        <p v-else-if="failed" role="status">
          The search index is unavailable. Clear your search for quick links.
        </p>
        <p v-else-if="!loading" role="status" data-testid="search-empty">
          No page matches “{{ query }}”.
        </p>
        <div class="keys">
          <span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span
          ><span><kbd>Esc</kbd> Close</span>
        </div>
      </div>
    </dialog>
  </div>
</template>
<style scoped>
.search {
  margin-left: auto;
  color: var(--text-faint);
}
.trigger,
.prompt,
.keys,
.caption,
li {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
.trigger {
  width: clamp(12rem, 17vw, 19rem);
  height: 2.4rem;
  padding: 0 0.55rem 0 0.8rem;
  font-size: 0.81rem;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--bg-raised);
  white-space: nowrap;
}
kbd {
  font: 0.68rem var(--mono);
  padding: 0.17rem 0.32rem;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--wash);
  margin-left: auto;
}
dialog {
  color: var(--text);
  background: none;
  border: none;
  padding: 0;
  width: min(40rem, 94vw);
  max-width: none;
  margin: min(12dvh, 8rem) auto auto;
  overflow: visible;
  opacity: 0;
  transform: translateY(-1rem) scale(0.96);
  transition:
    opacity 0.16s,
    transform 0.24s cubic-bezier(0.25, 0.9, 0.24, 1.24),
    display 0.2s allow-discrete,
    overlay 0.2s allow-discrete;
}
dialog::backdrop {
  background: #01031088;
  backdrop-filter: blur(12px) saturate(90%);
  opacity: 0;
  transition:
    opacity 0.2s,
    display 0.2s allow-discrete,
    overlay 0.2s allow-discrete;
}
dialog[open] {
  opacity: 1;
  transform: none;
}
dialog[open]::backdrop {
  opacity: 1;
}
@starting-style {
  dialog[open] {
    opacity: 0;
    transform: translateY(-1rem) scale(0.96);
  }
  dialog[open]::backdrop {
    opacity: 0;
  }
}
.panel {
  position: relative;
  display: flex;
  flex-direction: column;
  max-height: 79dvh;
  background:
    radial-gradient(ellipse 85% 33% at 15% 0%, var(--wash), transparent),
    color-mix(in srgb, var(--bg-raised) 94%, transparent);
  border: 1px solid var(--border-strong);
  box-shadow:
    inset 0 1px 0 #fff2,
    0 40px 120px #0006;
  border-radius: 18px;
  overflow: hidden;
}
.panel::before {
  content: '';
  position: absolute;
  inset: 0 12% auto;
  height: 1px;
  background: var(--beam);
}
.prompt {
  padding: 1.1rem 1.3rem;
  border-bottom: 1px solid var(--border);
  color: var(--accent);
}
.prompt button {
  color: var(--text-soft);
  padding: 0.2rem;
  min-width: 2rem;
  border: none;
  background: none;
  font: 1.45rem/1 var(--sans);
}
input {
  flex: 1;
  min-width: 0;
  background: none;
  border: 0;
  outline: none;
  color: var(--text-strong);
  font: 600 1.15rem var(--sans);
  caret-color: var(--accent);
}
input::placeholder {
  color: var(--text-faint);
}
.caption {
  justify-content: space-between;
  padding: 1rem 1.4rem 0.6rem;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  font: 0.69rem var(--mono);
  color: var(--metal);
}
ul {
  margin: 0;
  padding: 0.15rem 0.65rem 0.8rem;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
li {
  padding: 0.85rem 0.8rem;
  border-radius: 10px;
  gap: 0.9rem;
  cursor: pointer;
  color: var(--text-soft);
}
li > div {
  min-width: 0;
  flex: 1;
}
b,
small {
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
b {
  font-size: 0.95rem;
  color: var(--text-strong);
}
small {
  font-size: 0.79rem;
  font-weight: 500;
  color: var(--text-soft);
}
.group {
  color: var(--metal);
  border: 1px solid var(--border);
  padding: 0.18rem 0.48rem;
  border-radius: 5px;
  font: 0.68rem var(--mono);
}
.return {
  font-size: 1.2rem;
  color: var(--accent);
  opacity: 0;
}
li[aria-selected='true'] .return,
li[aria-selected='true'] svg {
  opacity: 1;
  color: var(--accent);
}
.keys {
  flex-wrap: wrap;
  padding: 1rem 1.35rem;
  gap: 1.5rem;
  border-top: 1px solid var(--border);
  font-size: 0.75rem;
  color: var(--text-soft);
}
p {
  padding: 1rem 1.5rem 2rem;
  overflow-wrap: anywhere;
}
@media (max-width: 75rem) {
  .trigger {
    width: auto;
    padding-right: 0.8rem;
  }
  .trigger kbd {
    display: none;
  }
}
@media (max-width: 45rem) {
  .trigger {
    background: transparent;
    padding: 0.55rem;
    border: 0;
  }
  .trigger span {
    display: none;
  }
  dialog {
    margin-top: 5dvh;
  }
  .prompt {
    padding: 0.85rem;
  }
  input {
    font-size: 1rem;
  }
  li {
    padding: 0.75rem;
    gap: 0.65rem;
  }
  li svg {
    display: none;
  }
  .keys {
    gap: 0.8rem;
    padding: 1rem 0.7rem;
    font-size: 0.71rem;
  }
  .group {
    font-size: 0.62rem;
  }
}
@media (prefers-reduced-motion: reduce) {
  dialog::backdrop {
    transition: none;
  }
}
</style>
