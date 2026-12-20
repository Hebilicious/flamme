<script setup lang="ts">
/**
 * Dedicated per-code error reference route (`/errors/:code`).
 *
 * Reads the compiled `ErrorCodePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, onBeforeUnmount, ref, watch, watchPostEffect } from 'vue';
import type { ErrorCodePage$result } from '$flamme';

import { errorGroupByTitle } from '../../../content.js';

const { data } = usePageQuery<ErrorCodePage$result>();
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

          <div class="body" data-testid="error-body" v-html="entry.html" />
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
