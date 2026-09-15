<script setup lang="ts">
/**
 * The page shell, `src/pages/[slug].vue`: the pager, the not-found case, and the two sections.
 *
 * `src/pages/[slug]/+page.gql` is the route's own document, compiled by the generator and run by the
 * route's loader: `$slug: String!` is taken from the URL's `slug` segment, with no call-site wiring.
 * Its component is this file, which reads the same loader with `usePageQuery()`.
 *
 * The page's **sections** are route groups. `(body)` is a pathless record nested in this one, and the
 * proofs panel is a group nested inside it: each declares its own document and its own loader, each
 * is issued in the same navigation, and each renders through a `<RouterView />` - this record's, and
 * then the body's. (Two sibling groups under one record would be a mistake vue-router cannot report:
 * a `<RouterView />` renders one child, so the second group would never match.) A group cannot read
 * this record's document and this record cannot read a group's, which is what makes the sections
 * independent: the proofs panel is a document about proofs, not a field the page happened to select.
 */
import { usePageQuery } from '@flamme/router/auto';
import { computed } from 'vue';
import { RouterView } from 'vue-router';
import type { DocPage$result } from '$flamme';

const { data } = usePageQuery<DocPage$result>();

const page = computed(() => data.value?.page ?? null);
</script>

<template>
  <div class="page">
    <template v-if="page">
      <RouterView />
      <nav class="pager" aria-label="Pagination">
        <a v-if="page.prev" class="pager-link" :href="page.prev.path" rel="prev">
          <span class="pager-label">Previous</span>
          <span class="pager-title">{{ page.prev.title }}</span>
        </a>
        <span v-else />
        <a v-if="page.next" class="pager-link next" :href="page.next.path" rel="next">
          <span class="pager-label">Next</span>
          <span class="pager-title">{{ page.next.title }}</span>
        </a>
      </nav>
    </template>
    <section v-else class="not-found" data-testid="not-found">
      <h1>No such page</h1>
      <p>
        The content has no page with this slug. Nothing was requested to find that out: the local
        transport answered from the bundle, and the answer is <code>page(slug:) = null</code>.
      </p>
      <p><a href="/">Back to the overview</a></p>
    </section>
  </div>
</template>

<style scoped>
.page {
  min-width: 0;
}
.pager {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-top: 3rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
}
.pager-link {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  text-decoration: none;
  color: inherit;
  transition: border-color 120ms ease;
}
.pager-link:hover {
  border-color: var(--border-strong);
}
.pager-link.next {
  text-align: right;
}
.pager-label {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.pager-title {
  font-weight: 600;
  color: var(--text-strong);
}
.not-found {
  max-width: 40rem;
}
@media (max-width: 40rem) {
  .pager {
    grid-template-columns: 1fr;
  }
}
</style>
