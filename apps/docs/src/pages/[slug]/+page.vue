<script setup lang="ts">
/**
 * The page, `src/pages/[slug]/+page.vue`: the prose, the proofs the page declares, and the pager.
 *
 * `src/pages/[slug]/+page.gql` is the route's document, compiled by the generator and run by the
 * route's loader: `$slug: String!` is taken from the URL's `slug` segment, with no call-site wiring.
 * Its component is this file, which reads the same loader with `usePageQuery()`.
 *
 * The document selects the page's prose by spreading `...ArticleBody` and each proof by spreading
 * `...ProofCard`, so one payload carries everything this route renders. Both fragments are declared
 * next to the components that read them (`src/components/PageArticle.vue`, `src/components/ProofCard.vue`),
 * which is where the fragment is the contract: a component reads only the fields its own fragment
 * names, and the document decides which fragments a route pays for.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed } from 'vue';
import type { DocPage$result } from '$flamme';

import LinkedFrom from '../../components/LinkedFrom.vue';
import PageArticle from '../../components/PageArticle.vue';
import ProofCard from '../../components/ProofCard.vue';

const { data } = usePageQuery<DocPage$result>();

const page = computed(() => data.value?.page ?? null);

/** The proofs, or `[]`. The document declares no `@loading`, so a list is a list. */
const proofs = computed(() => page.value?.proofs ?? []);
</script>

<template>
  <div class="page">
    <template v-if="page">
      <PageArticle
        :page="page"
        :class="{ 'benchmark-article': page.slug === 'client-benchmarks' }"
      />
      <section
        v-if="proofs.length > 0"
        class="proofs"
        aria-label="Proofs"
        data-testid="page-proofs"
      >
        <h2 class="proofs-title">Proofs</h2>
        <ProofCard v-for="(proof, index) in proofs" :key="index" :proof="proof" />
      </section>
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
      <LinkedFrom :slug="page.slug" />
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
.proofs {
  margin-top: 2rem;
}
.proofs-title {
  font-size: 1.1rem;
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
