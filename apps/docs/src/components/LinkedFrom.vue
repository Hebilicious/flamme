<script setup lang="ts">
/**
 * "Linked from": the pages whose prose links to this one, and this site's own example of a
 * **component-owned query**.
 *
 * The document is the colocated `LinkedFrom.gql`, and this component is the only thing that reads it.
 * No route's document selects `backlinks`: the page record's document is the page, and the pages that
 * link to it are a property of the whole corpus, not of the record. A region that needs data no
 * loader in its chain selected owns a query of its own with `useQuery(LinkedFrom, { slug })`, which
 * issues its own request, has its own `fetching` and `errors`, and arrives in its own frame.
 * `/routing` is where the shape is documented, and the proof below it is the check that this region
 * really does cost its own request rather than riding the page's.
 *
 * The query is **enabled on mount**, which is what makes the first paint deterministic and the second
 * visit free. A render on the server, and the first render after hydration, shows the same "looking"
 * line, so hydration has nothing to reconcile and the server starts no request of its own. The
 * request then belongs to the region: the default cache-first policy means the first visit to a page
 * sends one `LinkedFrom` request, and a client navigation back to a page already answered paints the
 * list straight from the cache and sends nothing at all. A navigation to another page re-points the
 * query by itself, because the `slug` getter is reactive and the handle switches with it.
 */
import { useQuery } from '@flamme/vue';
import { computed, onMounted, ref } from 'vue';

import LinkedFrom from './LinkedFrom.gql';

const props = defineProps<{
  /** The slug of the page whose backlinks this region reads. The route's own document selects it. */
  readonly slug: string;
}>();

/** `false` until the component has mounted, so no server render starts the region's request. */
const mounted = ref(false);

const { data, errors } = useQuery(LinkedFrom, () => ({ slug: props.slug }), {
  enabled: () => mounted.value,
});

/** The pages that link here, or `[]`. The document declares no `@loading`, so a list is a list. */
const links = computed(() => data.value?.backlinks ?? []);

/** `true` once the region has an answer of its own, whether that answer is a list or an error. */
const answered = computed(() => data.value !== null || errors.value !== null);

onMounted(() => {
  mounted.value = true;
});
</script>

<template>
  <section class="linked-from" aria-label="Linked from" data-testid="linked-from">
    <h2 class="linked-from-title">Linked from</h2>
    <div class="linked-from-body">
      <p v-if="!answered" class="note" data-testid="linked-from-loading">
        Looking for pages that link here…
      </p>
      <ul v-else-if="links.length > 0" class="linked-from-list" data-testid="linked-from-list">
        <li v-for="link in links" :key="link.slug">
          <a :href="link.path">{{ link.title }}</a>
        </li>
      </ul>
      <p v-else-if="errors !== null" class="note failed" data-testid="linked-from-failed">
        The backlinks could not be read.
      </p>
      <p v-else class="note" data-testid="linked-from-empty">No page's prose links here.</p>
    </div>
  </section>
</template>

<style scoped>
.linked-from {
  margin-top: 2.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
}
.linked-from-title {
  margin: 0 0 0.6rem;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-faint);
}
/* The body keeps the answer's height reserved, so the footer does not move when the list lands. */
.linked-from-body {
  min-height: 1.5rem;
}
.linked-from-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 1.1rem;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.9rem;
}
.linked-from-list a {
  color: var(--text-soft);
  text-decoration: none;
}
.linked-from-list a:hover {
  color: var(--text-strong);
  text-decoration: underline;
}
.note {
  margin: 0;
  font-size: 0.85rem;
  color: var(--text-faint);
}
.note.failed {
  color: var(--danger);
}
</style>
