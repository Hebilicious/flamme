<script setup lang="ts">
/**
 * Dedicated per-code error reference route (`/errors/:code`).
 *
 * Reads the compiled `ErrorCodePage` loader via `usePageQuery()` so both SSR prerendering and
 * client-side navigation resolve from the bundled content module with zero network round-trips.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ErrorCodePage$result } from '$flamme';

const { data } = usePageQuery<ErrorCodePage$result>();
const entry = computed(() => data.value?.errorCode ?? null);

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
  },
);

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
  <div class="error-page">
    <template v-if="entry">
      <div class="error-subnav">
        <a class="error-back" href="/errors">← Error index</a>
        <div class="error-actions">
          <button
            type="button"
            class="error-action"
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
        <a v-if="entry.prev" class="instrument error-pager-link" :href="entry.prev.path" rel="prev">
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
    </template>

    <section v-else class="not-found" data-testid="not-found">
      <h1>Unknown error code</h1>
      <p>No documented Flamme error matches this code.</p>
      <p><a href="/errors">Browse the error index</a></p>
    </section>
  </div>
</template>
