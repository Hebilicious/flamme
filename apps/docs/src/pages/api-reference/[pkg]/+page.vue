<script setup lang="ts">
/**
 * Dedicated per-package API reference route (`/api-reference/:pkg`).
 *
 * Reads the compiled `ApiPackagePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ApiPackagePage$result } from '$flamme';

const { data } = usePageQuery<ApiPackagePage$result>();
const entry = computed(() => data.value?.apiPackage ?? null);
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
  () => entry.value?.slug,
  () => {
    transitionCopy({ kind: 'idle' });
    railExpanded.value = false;
  },
);

async function copyPackage(): Promise<void> {
  const name = entry.value?.packageName;
  if (!name || copyState.value.kind === 'disposed') return;
  if (navigator.clipboard?.writeText === undefined) return;
  const id = ++nextCopyId;
  transitionCopy({ kind: 'pending', id });
  try {
    await navigator.clipboard.writeText(name);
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
  <div class="error-layout api-layout">
    <template v-if="entry">
      <nav
        v-if="entry.headings.length > 0"
        class="error-rail api-rail"
        :aria-label="`Symbols in ${entry.packageName}`"
        data-testid="api-rail"
      >
        <p class="error-rail-title eyebrow">On this page <span>{{ entry.exports }}</span></p>
        <button
          type="button"
          class="error-rail-toggle"
          :aria-expanded="railExpanded"
          @click="railExpanded = !railExpanded"
        >
          Symbols ({{ entry.exports }})
          <span aria-hidden="true">{{ railExpanded ? '−' : '+' }}</span>
        </button>
        <ul>
          <li v-for="heading in entry.headings" :key="heading.id">
            <a
              class="facet api-rail-link"
              :class="{ 'api-rail-entry': heading.depth === 2 }"
              :href="`#${heading.id}`"
              @click="railExpanded = false"
            >
              <span class="api-rail-name">{{ heading.text }}</span>
            </a>
          </li>
        </ul>
      </nav>

      <div class="error-page api-page">
        <div class="error-subnav">
          <a class="error-back" href="/api-reference">← API reference</a>
          <div class="error-actions">
            <button
              type="button"
              class="error-action"
              :data-copied="copied ? '' : undefined"
              :aria-label="`Copy package name ${entry.packageName}`"
              @click="void copyPackage()"
            >
              {{ copied ? 'Copied' : 'Copy package' }}
            </button>
            <a class="error-action" :href="entry.markdownPath" rel="alternate" type="text/markdown">
              Raw .md
            </a>
          </div>
        </div>

        <article class="error-detail api-detail">
          <div class="error-meta">
            <code class="error-code-pill">{{ entry.packageName }}</code>
            <span class="error-group">{{ entry.exports }} exports</span>
          </div>

          <h1>{{ entry.packageName }}</h1>

          <div v-if="entry.subpaths.length > 0" class="api-subpaths-bar">
            <span class="api-subpaths-label">Subpaths:</span>
            <code v-for="subpath in entry.subpaths" :key="subpath">{{ subpath }}</code>
          </div>

          <div class="body" data-testid="api-body" v-html="entry.html" />
        </article>

        <nav class="error-pager" aria-label="Adjacent packages">
          <a
            v-if="entry.prev"
            class="instrument error-pager-link"
            :href="entry.prev.path"
            rel="prev"
          >
            <span class="error-pager-label">← {{ entry.prev.slug }}</span>
            <span class="error-pager-title">{{ entry.prev.packageName }}</span>
          </a>
          <span v-else />
          <a
            v-if="entry.next"
            class="instrument error-pager-link next"
            :href="entry.next.path"
            rel="next"
          >
            <span class="error-pager-label">{{ entry.next.slug }} →</span>
            <span class="error-pager-title">{{ entry.next.packageName }}</span>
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
