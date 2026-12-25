<script setup vapor lang="ts">
/**
 * Dedicated per-code error reference route (`/errors/:code`).
 *
 * Reads the compiled `ErrorCodePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, onBeforeUnmount, ref, watch, watchPostEffect } from 'vue';
import ErrorCodePage from './+page.gql';

import ProseBody from '../../../components/ProseBody.vue';
import { errorGroupByTitle } from '../../../content.js';

const { data } = usePageQuery(ErrorCodePage);
const entry = computed(() => data.value?.errorCode ?? null);
const siblings = computed(() =>
  entry.value === null ? [] : (errorGroupByTitle(entry.value.group)?.items ?? []),
);

const rail = ref<HTMLElement>();
const railList = ref<HTMLElement>();
const railExpanded = ref(false);

type CopyState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'pending'; readonly id: number }
  | { readonly kind: 'copied'; readonly id: number; readonly timer: number }
  | { readonly kind: 'disposed' };

const copyState = ref<CopyState>({ kind: 'idle' });
const copied = computed(() => copyState.value.kind === 'copied');
let nextCopyId = 0;

function transitionCopy(next: CopyState): void {
  const current = copyState.value;
  if (current.kind === 'disposed') return;
  if (current.kind === 'copied') {
    window.clearTimeout(current.timer);
  }
  copyState.value = next;
}

watch(
  () => entry.value?.code,
  () => {
    transitionCopy({ kind: 'idle' });
    railExpanded.value = false;
  },
);

watchPostEffect(() => {
  const code = entry.value?.code;
  const expanded = railExpanded.value;
  const nav = rail.value;
  const list = railList.value;
  if (!code || !nav) return;
  const scroller = list && list.scrollHeight > list.clientHeight ? list : nav;
  if (!expanded && scroller === list && !list.clientHeight) return;
  if (!scroller.clientHeight) return;
  const active = scroller.querySelector<HTMLElement>('[aria-current="page"]');
  if (!active) return;
  const offset = active.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  if (offset < 0 || offset + active.offsetHeight > scroller.clientHeight) {
    scroller.scrollTop += offset - scroller.clientHeight / 2;
  }
});

async function copyCode(): Promise<void> {
  const code = entry.value?.code;
  if (!code || copyState.value.kind === 'disposed') return;
  if (navigator.clipboard?.writeText === undefined) return;
  const id = ++nextCopyId;
  transitionCopy({ kind: 'pending', id });
  try {
    await navigator.clipboard.writeText(code);
    if (copyState.value.kind !== 'pending' || copyState.value.id !== id) return;
    const timer = window.setTimeout(() => {
      if (copyState.value.kind === 'copied' && copyState.value.id === id) {
        transitionCopy({ kind: 'idle' });
      }
    }, 1800);
    transitionCopy({ kind: 'copied', id, timer });
  } catch {
    if (copyState.value.kind === 'pending' && copyState.value.id === id) {
      transitionCopy({ kind: 'idle' });
    }
  }
}

onBeforeUnmount(() => {
  transitionCopy({ kind: 'disposed' });
});
</script>

<template>
  <div class="error-layout">
    <template v-if="entry">
      <nav
        v-if="siblings.length > 0"
        ref="rail"
        class="error-rail"
        :aria-label="`In ${entry.group}`"
        data-testid="error-rail"
      >
        <p class="error-rail-title eyebrow">
          In {{ entry.group }} <span>{{ siblings.length }}</span>
        </p>
        <button
          type="button"
          class="error-rail-toggle"
          :aria-expanded="railExpanded"
          @click="railExpanded = !railExpanded"
        >
          In {{ entry.group }} ({{ siblings.length }})
          <span aria-hidden="true">{{ railExpanded ? '−' : '+' }}</span>
        </button>
        <ul ref="railList">
          <li v-for="sibling in siblings" :key="sibling.code">
            <a
              class="facet"
              :href="sibling.path"
              :aria-current="sibling.code === entry.code ? 'page' : undefined"
              @click="railExpanded = false"
            >
              <span class="error-rail-code">{{ sibling.code }}</span>
              <span class="error-rail-label">{{ sibling.title }}</span>
            </a>
          </li>
        </ul>
      </nav>

      <div class="error-page">
        <div class="error-subnav">
          <a class="error-back" href="/errors">← Error index</a>
          <div class="error-actions">
            <button
              type="button"
              class="error-action"
              :data-copied="copied ? '' : undefined"
              :aria-label="`Copy error code ${entry.code}`"
              @click="void copyCode()"
            >
              {{ copied ? 'Copied' : 'Copy code' }}
            </button>
            <a class="error-action" :href="entry.markdownPath" rel="alternate" type="text/markdown">
              Raw .md
            </a>
          </div>
        </div>

        <article class="error-detail">
          <div class="error-meta">
            <code class="error-code-pill">{{ entry.code }}</code>
            <span class="error-channel-pill" :data-channel="entry.channel">
              <i aria-hidden="true" />{{ entry.label }}
            </span>
            <span class="error-group">{{ entry.group }}</span>
          </div>

          <h1>{{ entry.title }}</h1>

          <ProseBody :html="entry.html" test-id="error-body" />
        </article>

        <nav class="error-pager" aria-label="Adjacent error codes">
          <a
            v-if="entry.prev"
            class="instrument error-pager-link"
            :href="entry.prev.path"
            rel="prev"
          >
            <span class="error-pager-label">← {{ entry.prev.code }}</span>
            <span class="error-pager-title">{{ entry.prev.title }}</span>
          </a>
          <span v-else />
          <a
            v-if="entry.next"
            class="instrument error-pager-link next"
            :href="entry.next.path"
            rel="next"
          >
            <span class="error-pager-label">{{ entry.next.code }} →</span>
            <span class="error-pager-title">{{ entry.next.title }}</span>
          </a>
        </nav>
      </div>
    </template>

    <section v-else class="not-found" data-testid="not-found">
      <h1>Unknown error code</h1>
      <p>No documented Flamme error matches this code.</p>
      <p><a href="/errors">Browse the error index</a></p>
    </section>
  </div>
</template>

<style scoped>
.error-layout {
  --outline-width: clamp(13rem, 17vw, 17rem);
  --gutter: clamp(2rem, 4vw, 4.5rem);
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--outline-width);
  gap: var(--gutter);
  align-items: start;
  min-width: 0;
}
.error-page {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  max-width: var(--prose-measure);
  overflow-wrap: anywhere;
}
.error-rail {
  position: sticky;
  top: calc(var(--topbar-height) + 2rem);
  grid-column: 2;
  grid-row: 1;
  max-height: calc(100dvh - var(--topbar-height) - 4rem);
  overflow-y: auto;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.error-rail-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 0.85rem;
  font-size: 0.68rem;
}
.error-rail-title span {
  color: var(--text-faint);
  font-weight: 500;
}
.error-rail ul {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0.25rem 0;
}
.error-rail ul::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(
    180deg,
    transparent,
    var(--border-strong) 10%,
    var(--border-strong) 90%,
    transparent
  );
}
.error-rail a {
  position: relative;
  display: grid;
  grid-template-columns: 4.5rem minmax(0, 1fr);
  align-items: baseline;
  gap: 0.45rem;
  padding: 0.34rem 0.5rem 0.34rem 1rem;
  border-radius: 0 8px 8px 0;
  text-decoration: none;
  color: var(--text-soft);
  font-size: 0.78rem;
  line-height: 1.4;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}
.error-rail a::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0.25rem;
  bottom: 0.25rem;
  width: 2.5px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--accent-strong), var(--accent-bright), var(--sky));
  box-shadow: 0 0 10px color-mix(in srgb, var(--accent-bright) 55%, transparent);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}
.error-rail-code {
  color: var(--metal);
  font: 600 0.74rem/1.4 var(--mono);
}
.error-rail-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.error-rail a:hover {
  color: var(--text-strong);
  background: linear-gradient(90deg, var(--wash), transparent 85%);
}
.error-rail a[aria-current='page'] {
  color: var(--text-strong);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 13%, transparent),
    transparent 90%
  );
  font-weight: 650;
}
.error-rail a[aria-current='page']::before {
  opacity: 1;
  transform: scaleY(1);
}
.error-rail a:hover .error-rail-code,
.error-rail a[aria-current='page'] .error-rail-code {
  color: var(--accent);
}
.error-rail-toggle {
  display: none;
}
.error-subnav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  margin-bottom: 1.5rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--border);
}
.error-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.error-back,
.error-action {
  display: inline-flex;
  align-items: center;
  min-height: 2.25rem;
  padding: 0.25rem 0.6rem;
  border-radius: 6px;
  color: var(--accent);
  font: 600 0.84rem/1.4 var(--sans);
  text-decoration: none;
}
.error-back {
  padding-left: 0;
}
.error-action {
  border: 1px solid var(--border);
  background: var(--bg-raised);
  font-family: var(--mono);
  font-size: 0.78rem;
}
.error-back:hover,
.error-action:hover {
  background: var(--wash);
  border-color: var(--border-strong);
  color: var(--accent-strong);
}
.error-action[data-copied] {
  border-color: color-mix(in srgb, var(--ok) 40%, transparent);
  background: var(--ok-soft);
  color: var(--ok);
}
.error-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.55rem 0.75rem;
  margin-bottom: 0.75rem;
}
.error-code-pill {
  padding: 0.22rem 0.55rem;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--accent-strong);
  font: 700 0.9rem/1.3 var(--mono);
  letter-spacing: 0.02em;
}
.error-channel-pill {
  --error-tone: var(--metal);
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.2rem 0.6rem;
  border-radius: 6px;
  background: color-mix(in srgb, var(--error-tone) 12%, transparent);
  color: var(--error-tone);
  font: 650 0.72rem/1.4 var(--mono);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.error-channel-pill i {
  width: 0.4rem;
  height: 0.4rem;
  border-radius: 50%;
  background: currentColor;
}
.error-channel-pill[data-channel='error'] {
  --error-tone: var(--danger);
}
.error-channel-pill[data-channel='warning'] {
  --error-tone: var(--warning);
}
.error-channel-pill[data-channel='class'],
.error-channel-pill[data-channel='logs'] {
  --error-tone: var(--sky);
}
.error-channel-pill[data-channel='throws'] {
  --error-tone: var(--violet);
}
.error-group {
  color: var(--text-soft);
  font: 500 0.82rem/1.4 var(--sans);
}
.error-detail h1 {
  margin: 0 0 1.25rem;
  font-size: clamp(1.65rem, 3vw, 2.3rem);
  letter-spacing: -0.035em;
  line-height: 1.2;
}
@media (forced-colors: none) {
  .error-detail h1 {
    background: var(--spectral) 0% 50% / 175% 100%;
    background-clip: text;
    color: transparent;
    padding-bottom: 0.16em;
    padding-inline-end: 0.04em;
    animation: refracted-light 15s ease-in-out alternate infinite;
  }
}
.error-detail :deep(.body :is(.code-block pre, li code)) {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.error-detail :deep(.body li > code:only-child) {
  display: block;
  padding: 0.65rem 0.85rem;
  border: 1px solid var(--border);
  border-left: 2px solid var(--border-strong);
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--text-strong);
  line-height: 1.6;
}
.error-pager {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-top: 2.75rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
}
.error-pager-link {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.9rem 1rem;
  text-decoration: none;
  color: var(--text-strong);
}
.error-pager-link.next {
  text-align: right;
}
.error-pager-label {
  color: var(--accent);
  font: 650 0.78rem/1.4 var(--mono);
}
.error-pager-title {
  font-size: 0.9rem;
  color: var(--text-soft);
}
@media (max-width: 74rem) {
  .error-layout {
    display: block;
  }
  .error-rail {
    position: static;
    max-height: none;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .error-rail-title,
  .error-rail-toggle[aria-expanded='false'] + ul {
    display: none;
  }
  .error-rail-toggle {
    display: flex;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: none;
    padding: 0.65rem 0;
    text-align: left;
    color: var(--metal);
    font-size: 0.88rem;
    font-weight: 650;
  }
  .error-rail ul {
    max-height: 50dvh;
    overflow-y: auto;
    padding-bottom: 0.75rem;
  }
}
@media (max-width: 40rem) {
  .error-pager {
    grid-template-columns: 1fr;
  }
  .error-pager-link.next {
    text-align: left;
  }
}
</style>
