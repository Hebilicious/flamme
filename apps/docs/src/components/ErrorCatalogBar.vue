<script setup lang="ts">
/**
 * Progressive filter, quick-jump, deep-link reveal, and copy-link controller for `/errors`.
 *
 * All diagnostic entries are rendered into the article HTML at build time so SSR, prerendering,
 * offline reading, search indexing, and no-JS browsing stay complete. On mount this component scans
 * the rendered `.ec-entry` list once, reveals the copy buttons, and keeps filtering synchronous.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

interface CatalogEntry {
  readonly node: HTMLElement;
  readonly list: HTMLElement;
  readonly code: string;
  readonly codeLower: string;
  readonly family: string;
  readonly channel: string;
  readonly text: string;
  readonly summaryText: string;
  readonly details: HTMLDetailsElement | null;
}

const families = [
  ['', 'All'],
  ['compiler', 'Compiler'],
  ['config', 'Config / IO'],
  ['routes', 'Routes'],
  ['composition', 'Composition'],
  ['runtime', 'Runtime'],
  ['wiring', 'Wiring'],
] as const;

const host = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const ready = ref(false);
const query = ref('');
const family = ref('');
const channel = ref('');
const total = ref(0);
const count = ref(0);
const announcement = ref('');

let lifecycle: 'idle' | 'active' | 'disposed' = 'idle';
let articleEl: HTMLElement | null = null;
let bodyEl: HTMLElement | null = null;
let entries: CatalogEntry[] = [];
let lists: HTMLElement[] = [];
let printOpened: HTMLDetailsElement[] = [];
const copyTimers = new Map<HTMLElement, number>();

const active = computed(
  () => query.value.trim().length > 0 || family.value.length > 0 || channel.value.length > 0,
);

function normaliseQuery(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#(?=flm\d)/u, '');
}

function exactCodeQuery(normalised: string): string | null {
  if (/^flm\d{4}$/u.test(normalised)) {
    return normalised;
  }
  if (/^\d{4}$/u.test(normalised)) {
    return `flm${normalised}`;
  }
  return null;
}

function applyFilters(): void {
  if (bodyEl === null) return;
  const normalised = normaliseQuery(query.value);
  const exactCode = exactCodeQuery(normalised);
  const terms = normalised.split(/\s+/u).filter(Boolean);
  const isFiltering = active.value;

  const visibleByList = new Map<HTMLElement, CatalogEntry[]>();
  const matchedEntries: CatalogEntry[] = [];

  for (const entry of entries) {
    const familyOk = !family.value || entry.family === family.value;
    const channelOk = !channel.value || entry.channel === channel.value;
    const textOk =
      terms.length === 0 ||
      (exactCode !== null
        ? entry.codeLower === exactCode
        : terms.every((term) => entry.text.includes(term)));
    const visible = familyOk && channelOk && textOk;
    entry.node.hidden = !visible;
    entry.node.classList.remove('ec-first');
    if (visible) {
      matchedEntries.push(entry);
      const bucket = visibleByList.get(entry.list);
      if (bucket === undefined) {
        visibleByList.set(entry.list, [entry]);
      } else {
        bucket.push(entry);
      }
    }
  }

  for (const list of lists) {
    const visible = visibleByList.get(list);
    list.hidden = visible === undefined || visible.length === 0;
    visible?.[0]?.node.classList.add('ec-first');
  }

  if (isFiltering) {
    bodyEl.dataset['filtering'] = '';
  } else {
    delete bodyEl.dataset['filtering'];
  }

  if (exactCode !== null) {
    const direct = matchedEntries.find((entry) => entry.codeLower === exactCode);
    if (direct?.details !== null && direct !== undefined) {
      direct.details.open = true;
    }
  } else if (matchedEntries.length === 1 && terms.length > 0) {
    const only = matchedEntries[0];
    if (only?.details !== null && only !== undefined) {
      const hiddenInDetails = !terms.every((term) => only.summaryText.includes(term));
      if (hiddenInDetails) {
        only.details.open = true;
      }
    }
  }

  count.value = matchedEntries.length;
}

function reset(): void {
  query.value = '';
  family.value = '';
  channel.value = '';
  applyFilters();
  input.value?.focus();
}

function focusTarget(element: HTMLElement): void {
  element.scrollIntoView({ block: 'start' });
  element.focus({ preventScroll: true });
}

function jump(): void {
  const normalised = normaliseQuery(query.value);
  const exactCode = exactCodeQuery(normalised);
  const target =
    (exactCode === null
      ? undefined
      : entries.find((entry) => !entry.node.hidden && entry.codeLower === exactCode)) ??
    entries.find((entry) => !entry.node.hidden);
  if (target === undefined) return;
  if (target.details !== null) {
    target.details.open = true;
  }
  const nextHash = `#${target.code}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(window.history.state, '', nextHash);
  }
  focusTarget(target.node);
}

function revealHash(rawHash: string, scroll: boolean): void {
  if (!rawHash || rawHash === '#') return;
  let id: string;
  try {
    id = decodeURIComponent(rawHash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  if (target === null) return;

  const entry = entries.find((candidate) => candidate.node === target);
  const isSection = bodyEl !== null && bodyEl.contains(target) && entry === undefined;
  let revealed = false;

  if (entry !== undefined && entry.node.hidden) {
    query.value = '';
    family.value = '';
    channel.value = '';
    applyFilters();
    revealed = true;
  } else if (isSection && active.value) {
    query.value = '';
    family.value = '';
    channel.value = '';
    applyFilters();
    revealed = true;
  }

  if (entry?.details !== null && entry !== undefined) {
    entry.details.open = true;
  }

  if (scroll || revealed) {
    void nextTick(() => {
      target.scrollIntoView({ block: 'start' });
    });
  }
}

function handleHashChange(): void {
  revealHash(window.location.hash, false);
}

async function copyLink(button: HTMLButtonElement): Promise<void> {
  if (lifecycle !== 'active') return;
  const entry = button.closest<HTMLElement>('.ec-entry');
  const code = entry?.id;
  if (!code) return;
  const url = new URL(window.location.pathname, window.location.origin);
  url.hash = code;

  const markCopied = (message: string): void => {
    if (lifecycle !== 'active') return;
    button.dataset['copied'] = '';
    announcement.value = message;
    const previous = copyTimers.get(button);
    if (previous !== undefined) {
      window.clearTimeout(previous);
    }
    const timer = window.setTimeout(() => {
      copyTimers.delete(button);
      if (lifecycle !== 'active') return;
      delete button.dataset['copied'];
    }, 1800);
    copyTimers.set(button, timer);
  };

  if (navigator.clipboard?.writeText !== undefined) {
    try {
      await navigator.clipboard.writeText(url.href);
      markCopied(`Link copied for ${code}`);
    } catch {
      if (lifecycle !== 'active') return;
      window.history.replaceState(window.history.state, '', `#${code}`);
      markCopied(`Updated address bar for ${code}`);
    }
    return;
  }
  window.history.replaceState(window.history.state, '', `#${code}`);
  markCopied(`Updated address bar for ${code}`);
}

function handleArticleClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const copyButton = target.closest<HTMLButtonElement>('.ec-copy');
  if (copyButton !== null) {
    void copyLink(copyButton);
    return;
  }
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
  if (anchor === null) return;
  const href = anchor.getAttribute('href');
  if (href === null || href.length <= 1) return;
  if (active.value || href === window.location.hash) {
    revealHash(href, true);
  }
}

function handleBeforePrint(): void {
  printOpened = [];
  for (const entry of entries) {
    if (entry.details !== null && !entry.details.open) {
      entry.details.open = true;
      printOpened.push(entry.details);
    }
  }
}

function handleAfterPrint(): void {
  for (const details of printOpened) {
    details.open = false;
  }
  printOpened = [];
}

watch([query, family, channel], applyFilters);

onMounted(() => {
  articleEl = host.value?.closest<HTMLElement>('.error-article') ?? null;
  bodyEl = articleEl?.querySelector<HTMLElement>('[data-testid="page-body"]') ?? null;
  if (articleEl === null || bodyEl === null) return;
  lifecycle = 'active';

  lists = [...bodyEl.querySelectorAll<HTMLElement>('.ec-list')];
  entries = [];
  for (const list of lists) {
    for (const node of list.querySelectorAll<HTMLElement>('.ec-entry')) {
      const code = node.id;
      const details = node.querySelector<HTMLDetailsElement>('.ec-details');
      const fullText = (node.textContent ?? '').toLowerCase().replaceAll(/\s+/gu, ' ').trim();
      const detailsText = (details?.textContent ?? '')
        .toLowerCase()
        .replaceAll(/\s+/gu, ' ')
        .trim();
      const summaryText =
        detailsText.length > 0 ? fullText.replace(detailsText, '').trim() : fullText;
      entries.push({
        node,
        list,
        code,
        codeLower: code.toLowerCase(),
        family: node.dataset['family'] ?? '',
        channel: node.dataset['channel'] ?? '',
        text: fullText,
        summaryText,
        details,
      });
      const copyButton = node.querySelector<HTMLButtonElement>('.ec-copy');
      if (copyButton !== null) {
        copyButton.hidden = false;
      }
    }
  }

  total.value = entries.length;
  count.value = entries.length;
  ready.value = entries.length > 0;

  articleEl.addEventListener('click', handleArticleClick);
  window.addEventListener('hashchange', handleHashChange);
  window.addEventListener('beforeprint', handleBeforePrint);
  window.addEventListener('afterprint', handleAfterPrint);

  if (window.location.hash.length > 1) {
    revealHash(window.location.hash, false);
  }
});

onBeforeUnmount(() => {
  lifecycle = 'disposed';
  articleEl?.removeEventListener('click', handleArticleClick);
  articleEl = null;
  window.removeEventListener('hashchange', handleHashChange);
  window.removeEventListener('beforeprint', handleBeforePrint);
  window.removeEventListener('afterprint', handleAfterPrint);
  for (const timer of copyTimers.values()) {
    window.clearTimeout(timer);
  }
  copyTimers.clear();
});
</script>

<template>
  <div ref="host" class="ec-host">
    <form
      v-if="ready"
      class="ec-bar instrument"
      role="search"
      aria-label="Error reference"
      @submit.prevent="jump"
    >
      <div class="ec-bar-title">
        <span class="eyebrow">Error reference</span>
        <button v-if="active" type="button" class="ec-reset" @click="reset">Reset</button>
      </div>

      <div class="ec-search">
        <input
          ref="input"
          v-model="query"
          type="search"
          aria-label="Search error codes, messages and classes"
          placeholder="Code, message or class…"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="go"
        />
        <button type="submit" aria-label="Jump to first matching error" :disabled="count === 0">
          <span aria-hidden="true">↵</span>
        </button>
      </div>

      <div class="ec-families" role="group" aria-label="Error family">
        <button
          v-for="[value, label] in families"
          :key="value"
          type="button"
          class="facet"
          :aria-pressed="family === value"
          @click="family = value"
        >
          {{ label }}
        </button>
      </div>

      <div class="ec-bar-footer">
        <select v-model="channel" aria-label="Severity or channel">
          <option value="">All channels</option>
          <option value="error">Error</option>
          <option value="warning">Warning</option>
          <option value="configurable">Configurable</option>
          <option value="class">Runtime class</option>
          <option value="throws">Throws</option>
          <option value="logs">Logs</option>
        </select>
        <output aria-live="polite">Showing {{ count }} of {{ total }}</output>
      </div>

      <div v-if="count === 0" class="ec-empty">
        <strong>No matching errors</strong>
        <span>Try another code or remove a filter.</span>
        <button type="button" class="ec-reset" @click="reset">Clear filters</button>
      </div>
    </form>

    <span class="ec-sr" role="status">{{ announcement }}</span>
  </div>
</template>
