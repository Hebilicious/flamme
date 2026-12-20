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

import ErrorCatalogBar from '../../components/ErrorCatalogBar.vue';
import LinkedFrom from '../../components/LinkedFrom.vue';
import PageArticle from '../../components/PageArticle.vue';
import ProofLab from '../../components/ProofLab.vue';
import ProofCard from '../../components/ProofCard.vue';

const { data } = usePageQuery<DocPage$result>();

const page = computed(() => data.value?.page ?? null);
const fullWidth = computed(
  () => page.value?.slug === 'proofs' || page.value?.slug === 'client-benchmarks',
);

/** The proofs, or `[]`. The document declares no `@loading`, so a list is a list. */
const proofs = computed(() => page.value?.proofs ?? []);
</script>

<template>
  <div class="page" :class="{ wide: fullWidth }">
    <template v-if="page">
      <PageArticle
        :page="page"
        :outline="!fullWidth"
        :key="page.slug"
        :class="{
          'benchmark-article': page.slug === 'client-benchmarks',
          'error-article': page.slug === 'errors',
        }"
      >
        <div class="chapter">
          <span class="eyebrow">{{
            page.slug === 'api-reference'
              ? 'Package reference'
              : page.slug === 'proofs'
                ? 'Live verification'
                : page.slug === 'client-benchmarks'
                  ? 'Benchmarks'
                  : page.group
          }}</span
          ><i aria-hidden="true" />
        </div>
        <template v-if="page.slug === 'proofs'" #afterTitle>
          <ProofLab class="page-lab" />
        </template>
        <template v-else-if="page.slug === 'errors'" #afterTitle>
          <ErrorCatalogBar />
        </template>
      </PageArticle>
      <section
        v-if="proofs.length > 0"
        class="proofs"
        :key="page.slug + '-proofs'"
        aria-label="Proofs"
        data-testid="page-proofs"
      >
        <h2 class="proofs-title">Proofs</h2>
        <ProofCard v-for="(proof, index) in proofs" :key="index" :proof="proof" />
      </section>
      <nav class="pager" aria-label="Pagination">
        <a v-if="page.prev" class="instrument pager-link" :href="page.prev.path" rel="prev">
          <span class="pager-label">← Previous</span>
          <span class="pager-title">{{ page.prev.title }}</span>
        </a>
        <span v-else />
        <a v-if="page.next" class="instrument pager-link next" :href="page.next.path" rel="next">
          <span class="pager-label">Next →</span>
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
.page-lab {
  margin: 1.8rem 0 2rem;
}
.chapter {
  display: flex;
  align-items: center;
  gap: 1.2rem;
  margin-bottom: 1.3rem;
}
.chapter i {
  height: 1px;
  background: linear-gradient(90deg, var(--border-strong), var(--border));
  flex: 1;
  position: relative;
}
.chapter i::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 6rem;
  background: var(--beam);
}
.page {
  --outline-width: clamp(12rem, 16.5vw, 16.5rem);
  --gutter: clamp(2rem, 4vw, 5rem);
}
@media (min-width: 74.01rem) {
  .page:not(.wide) > :not(.article) {
    margin-right: calc(var(--outline-width) + var(--gutter));
  }
}
.page {
  min-width: 0;
  overflow-wrap: anywhere;
}
.wide {
  --prose-measure: 48rem;
}
.proofs {
  margin-top: 2rem;
}
.proofs-title {
  font-size: 1.85rem;
  letter-spacing: -0.04em;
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
  gap: 0.6rem;
  padding: 1.25rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  text-decoration: none;
  color: inherit;
  transition: border-color 120ms ease;
}
.pager-link:hover {
  border-color: var(--accent);
}
.pager-link.next {
  text-align: right;
}
.pager-label {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--metal);
  font-family: var(--mono);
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
