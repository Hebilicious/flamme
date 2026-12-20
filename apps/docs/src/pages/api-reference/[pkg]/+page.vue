<script setup lang="ts">
/**
 * Dedicated per-package API reference route (`/api-reference/:pkg`).
 *
 * Reads the compiled `ApiPackagePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, ref, watch } from 'vue';
import type { ApiPackagePage$result } from '$flamme';

const { data } = usePageQuery<ApiPackagePage$result>();
const entry = computed(() => data.value?.apiPackage ?? null);
const railExpanded = ref(false);

watch(
  () => entry.value?.slug,
  () => {
    railExpanded.value = false;
  },
);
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
