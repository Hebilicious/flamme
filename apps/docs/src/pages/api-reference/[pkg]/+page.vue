<script setup vapor lang="ts">
/**
 * Dedicated per-package API reference route (`/api-reference/:pkg`).
 *
 * Reads the compiled `ApiPackagePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, onBeforeUnmount, onMounted, ref, watch, watchPostEffect } from 'vue';
import ApiPackagePage from './+page.gql';

import ProseBody from '../../../components/ProseBody.vue';

const { data } = usePageQuery(ApiPackagePage);
const entry = computed(() => data.value?.apiPackage ?? null);
const railExpanded = ref(false);
const current = ref('');
const body = ref<HTMLElement>();
const rail = ref<HTMLElement>();
const railList = ref<HTMLElement>();

function track(): void {
  const headings = body.value?.querySelectorAll<HTMLElement>('h2[id],h3[id]');
  if (!headings || headings.length === 0) {
    current.value = '';
    return;
  }
  let active = headings[0]?.id ?? '';
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top > 116) break;
    active = heading.id;
  }
  current.value = active;
}

watch(
  () => entry.value?.slug,
  () => {
    railExpanded.value = false;
    current.value = entry.value?.headings[0]?.id ?? '';
  },
);

watchPostEffect(() => {
  const id = current.value;
  const nav = rail.value;
  const list = railList.value;
  if (!id || !nav) return;
  const scroller = list && list.scrollHeight > list.clientHeight ? list : nav;
  if (!scroller.clientHeight) return;
  const active = scroller.querySelector<HTMLElement>('[aria-current="location"]');
  if (!active) return;
  const offset = active.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  if (offset < 0 || offset + active.offsetHeight > scroller.clientHeight) {
    scroller.scrollTop += offset - scroller.clientHeight / 2;
  }
});

onMounted(() => {
  track();
  window.addEventListener('scroll', track, { passive: true });
});

onBeforeUnmount(() => {
  window.removeEventListener('scroll', track);
});
</script>

<template>
  <div class="ref-layout">
    <template v-if="entry">
      <nav
        v-if="entry.headings.length > 0"
        ref="rail"
        class="ref-rail"
        :aria-label="`Symbols in ${entry.packageName}`"
        data-testid="api-rail"
      >
        <p class="ref-rail-title eyebrow">On this page <span>{{ entry.exports }}</span></p>
        <button
          type="button"
          class="ref-rail-toggle"
          :aria-expanded="railExpanded"
          @click="railExpanded = !railExpanded"
        >
          Symbols ({{ entry.exports }})
          <span aria-hidden="true">{{ railExpanded ? '−' : '+' }}</span>
        </button>
        <ul ref="railList">
          <li v-for="heading in entry.headings" :key="heading.id">
            <a
              class="rail-link"
              :class="{ entry: heading.depth === 2 }"
              :aria-current="current === heading.id ? 'location' : undefined"
              :href="`#${heading.id}`"
              @click="railExpanded = false"
            >
              <span class="rail-name">{{ heading.text }}</span>
            </a>
          </li>
        </ul>
      </nav>

      <div class="ref-page">
        <div class="ref-subnav">
          <a class="ref-back" href="/api-reference">← API reference</a>
          <div class="ref-actions">
            <a class="ref-action" :href="entry.markdownPath" rel="alternate" type="text/markdown">
              Raw .md
            </a>
          </div>
        </div>

        <article ref="body" class="ref-detail">
          <div class="ref-meta">
            <code class="ref-code-pill">{{ entry.packageName }}</code>
            <span class="ref-group">{{ entry.exports }} exports</span>
          </div>

          <h1>{{ entry.packageName }}</h1>

          <div v-if="entry.subpaths.length > 0" class="subpaths-bar">
            <span class="subpaths-label">Subpaths:</span>
            <code v-for="subpath in entry.subpaths" :key="subpath">{{ subpath }}</code>
          </div>

          <ProseBody :html="entry.html" test-id="api-body" />
        </article>

        <nav class="ref-pager" aria-label="Adjacent packages">
          <a v-if="entry.prev" class="instrument ref-pager-link" :href="entry.prev.path" rel="prev">
            <span class="ref-pager-label">← {{ entry.prev.slug }}</span>
            <span class="ref-pager-title">{{ entry.prev.packageName }}</span>
          </a>
          <span v-else />
          <a
            v-if="entry.next"
            class="instrument ref-pager-link next"
            :href="entry.next.path"
            rel="next"
          >
            <span class="ref-pager-label">{{ entry.next.slug }} →</span>
            <span class="ref-pager-title">{{ entry.next.packageName }}</span>
          </a>
        </nav>
      </div>
    </template>

    <section v-else class="not-found" data-testid="not-found">
      <h1>Unknown package</h1>
      <p>No documented Flamme package matches this route.</p>
      <p><a href="/api-reference">Browse the API reference</a></p>
    </section>
  </div>
</template>

<style scoped>
.ref-layout {
  --outline-width: clamp(13rem, 17vw, 17rem);
  --gutter: clamp(2rem, 4vw, 4.5rem);
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--outline-width);
  gap: var(--gutter);
  align-items: start;
  min-width: 0;
}
.ref-page {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  max-width: var(--prose-measure);
  overflow-wrap: anywhere;
}
.ref-rail {
  position: sticky;
  top: calc(var(--topbar-height) + 2rem);
  grid-column: 2;
  grid-row: 1;
  max-height: calc(100dvh - var(--topbar-height) - 4rem);
  overflow-y: auto;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.ref-rail-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 0.85rem;
  font-size: 0.68rem;
}
.ref-rail-title span {
  color: var(--text-faint);
  font-weight: 500;
}
.ref-rail ul {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0.25rem 0;
}
.ref-rail ul::before {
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
.rail-link {
  position: relative;
  display: block;
  padding: 0.3rem 0.55rem 0.3rem 1rem;
  border-radius: 0 8px 8px 0;
  text-decoration: none;
  color: var(--text-soft);
  font-size: 0.78rem;
  line-height: 1.4;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}
.rail-link.entry {
  margin-top: 0.4rem;
  color: var(--text-strong);
  font-weight: 650;
}
.rail-link::before {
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
.rail-link:hover {
  color: var(--text-strong);
  background: linear-gradient(90deg, var(--wash), transparent 85%);
}
.rail-link[aria-current] {
  color: var(--accent-strong);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 13%, transparent),
    transparent 90%
  );
  font-weight: 650;
}
.rail-link[aria-current]::before {
  opacity: 1;
  transform: scaleY(1);
}
.rail-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 0.75rem;
}
.ref-rail-toggle {
  display: none;
}
.ref-subnav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  margin-bottom: 1.5rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--border);
}
.ref-actions {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.ref-back,
.ref-action {
  display: inline-flex;
  align-items: center;
  min-height: 2.25rem;
  padding: 0.25rem 0.6rem;
  border-radius: 6px;
  color: var(--accent);
  font: 600 0.84rem/1.4 var(--sans);
  text-decoration: none;
}
.ref-back {
  padding-left: 0;
}
.ref-action {
  border: 1px solid var(--border);
  background: var(--bg-raised);
  font-family: var(--mono);
  font-size: 0.78rem;
}
.ref-back:hover,
.ref-action:hover {
  background: var(--wash);
  border-color: var(--border-strong);
  color: var(--accent-strong);
}
.ref-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.55rem 0.75rem;
  margin-bottom: 0.75rem;
}
.ref-code-pill {
  padding: 0.22rem 0.55rem;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--accent-strong);
  font: 700 0.9rem/1.3 var(--mono);
  letter-spacing: 0.02em;
}
.ref-group {
  color: var(--text-soft);
  font: 500 0.82rem/1.4 var(--sans);
}
.ref-detail h1 {
  margin: 0 0 1.25rem;
  font-size: clamp(1.65rem, 3vw, 2.3rem);
  letter-spacing: -0.035em;
  line-height: 1.2;
}
@media (forced-colors: none) {
  .ref-detail h1 {
    background: var(--spectral) 0% 50% / 175% 100%;
    background-clip: text;
    color: transparent;
    padding-bottom: 0.16em;
    padding-inline-end: 0.04em;
    animation: refracted-light 15s ease-in-out alternate infinite;
  }
}
.subpaths-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: -0.5rem 0 1.5rem;
}
.subpaths-label {
  color: var(--text-faint);
  font: 600 0.75rem/1.4 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.subpaths-bar code {
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--code-bg);
  color: var(--text-soft);
  font: 500 0.74rem/1.4 var(--mono);
}
.ref-pager {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-top: 2.75rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
}
.ref-pager-link {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.9rem 1rem;
  text-decoration: none;
  color: var(--text-strong);
}
.ref-pager-link.next {
  text-align: right;
}
.ref-pager-label {
  color: var(--accent);
  font: 650 0.78rem/1.4 var(--mono);
}
.ref-pager-title {
  font-size: 0.9rem;
  color: var(--text-soft);
}
@media (max-width: 74rem) {
  .ref-layout {
    display: block;
  }
  .ref-rail {
    position: static;
    max-height: none;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid var(--border);
  }
  .ref-rail-title,
  .ref-rail-toggle[aria-expanded='false'] + ul {
    display: none;
  }
  .ref-rail-toggle {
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
  .ref-rail ul {
    max-height: 50dvh;
    overflow-y: auto;
    padding-bottom: 0.75rem;
  }
}
@media (max-width: 40rem) {
  .ref-pager {
    grid-template-columns: 1fr;
  }
  .ref-pager-link.next {
    text-align: left;
  }
}
</style>
