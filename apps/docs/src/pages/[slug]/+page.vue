<script setup vapor lang="ts">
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
import DocPage from './+page.gql';

import BenchmarksChart from '../../components/BenchmarksChart.vue';
import LinkedFrom from '../../components/LinkedFrom/LinkedFrom.vue';
import PageArticle from '../../components/PageArticle/PageArticle.vue';
import ProofLab from '../../components/ProofLab.vue';
import ProofCard from '../../components/ProofCard/ProofCard.vue';

const { data } = usePageQuery(DocPage);

const page = computed(() => data.value?.page ?? null);
const hideOutline = computed(() => page.value?.slug === 'proofs');

/** The proofs, or `[]`. The document declares no `@loading`, so a list is a list. */
const proofs = computed(() => page.value?.proofs ?? []);
</script>

<template>
  <div class="page" :class="{ wide: hideOutline }">
    <template v-if="page">
      <PageArticle
        :page="page"
        :outline="!hideOutline"
        :key="page.slug"
        :class="{ 'benchmark-article': page.slug === 'client-benchmarks' }"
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
        <template v-if="hideOutline || page.slug === 'client-benchmarks'" #afterTitle>
          <BenchmarksChart v-if="page.slug === 'client-benchmarks'" class="page-benchmarks" />
          <ProofLab v-else class="page-lab" />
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
.page-benchmarks,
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
.benchmark-article,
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
@media (forced-colors: none) {
  .proofs-title {
    background: var(--spectral) 0% 50% / 175% 100%;
    background-clip: text;
    color: transparent;
    padding-bottom: 0.16em;
    padding-inline-end: 0.04em;
    animation: refracted-light 15s ease-in-out alternate infinite;
  }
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

.benchmark-article :deep(.benchmark-table) {
  background: linear-gradient(155deg, var(--wash), transparent 38%), var(--code-bg);
  box-shadow: var(--shadow);
  container-type: inline-size;
  overflow-x: auto;
  width: 100%;
  overscroll-behavior-inline: contain;
  scrollbar-width: thin;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  margin: 1.25rem 0 2rem;
  font-variant-numeric: tabular-nums;
}
.benchmark-article :deep(.benchmark-table table) {
  margin: 0;
  font-size: 0.84rem;
  line-height: 1.4;
}
.benchmark-article :deep(.benchmark-table :is(td, th)) {
  padding: 0.88rem clamp(0.5rem, 1.5cqi, 1.25rem);
  overflow-wrap: normal;
  vertical-align: middle;
}
.benchmark-article :deep(.benchmark-table th) {
  background: var(--bg-sunken);
  color: var(--text-soft);
  font-size: 0.78rem;
  letter-spacing: 0.01em;
  text-transform: none;
  text-wrap: balance;
}
.benchmark-article
  :deep(.benchmark-table:not(:has([data-version])) table:has(th:nth-child(4):last-child)) {
  table-layout: fixed;
  min-width: 20rem;
}
.benchmark-article
  :deep(
    .benchmark-table:not(:has([data-version])) table:has(th:nth-child(4):last-child) th:first-child
  ) {
  width: 37%;
}
.benchmark-article :deep(.benchmark-table tbody tr:last-child td) {
  border-bottom: 0;
}
.benchmark-article :deep(.benchmark-table td:first-child) {
  font-weight: 600;
  min-width: 10rem;
}
.benchmark-article :deep(.benchmark-table [data-stack]) {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  max-width: 18rem;
}
.benchmark-article :deep(.benchmark-table .stack-icon) {
  flex: none;
  width: 26px;
  height: 26px;
  padding: 3px;
  object-fit: contain;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
}
.benchmark-article :deep(.benchmark-table .stack-text) {
  overflow-wrap: anywhere;
  color: var(--text-strong);
}
.benchmark-article :deep(.benchmark-table small) {
  display: block;
  margin-top: 0.15rem;
  font-weight: 400;
  font-size: 0.74rem;
  color: var(--text-soft);
}
.benchmark-article :deep(.benchmark-table:not(:has([data-version])) :is(th, td):not(:first-child)) {
  text-align: right;
}
.benchmark-article :deep(.benchmark-table:not(:has([data-version])) td:not(:first-child)) {
  white-space: nowrap;
}
.benchmark-article :deep(.benchmark-table:has([data-version]) :is(td, th)) {
  min-width: 10.5rem;
}
.benchmark-article :deep(.benchmark-table tr:has([data-stack='flamme'])) {
  background: var(--wash);
}
.benchmark-article :deep(.bench-median) {
  position: relative;
  display: inline-block;
  color: var(--text-strong);
  font-weight: 600;
  text-decoration: underline dotted var(--text-faint);
  text-underline-offset: 0.22em;
  cursor: help;
}
.benchmark-article :deep(.bench-median [role='tooltip']) {
  position: absolute;
  z-index: 1;
  bottom: 100%;
  right: -0.4rem;
  padding: 0.35rem 0.55rem;
  border-radius: var(--radius-sm);
  background: var(--text-strong);
  color: var(--bg);
  font-size: 0.76rem;
  white-space: nowrap;
  visibility: hidden;
}
.benchmark-article :deep(.bench-median:is(:hover, :focus) [role='tooltip']) {
  visibility: visible;
}

.page :deep(.error-index),
.page :deep(.api-index),
.page :deep(.proof-index) {
  margin: 1.5rem 0 2.5rem;
}
.page :deep(.error-index-section + .error-index-section) {
  margin-top: 2.25rem;
}
.page :deep(.error-index-heading) {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}
.page :deep(.error-index-heading h2) {
  margin: 0 0 0.75rem;
  border-top: 0;
  padding-top: 0;
}
.page :deep(.error-index-count) {
  color: var(--text-faint);
  font: 500 0.75rem/1.4 var(--mono);
  white-space: nowrap;
}
.page :deep(.error-index-list),
.page :deep(.proof-index-list) {
  list-style: none;
  margin: 0;
  padding: 0;
  border-bottom: 1px solid var(--border);
}
.page :deep(.error-index-list > li),
.page :deep(.proof-index-list > li) {
  margin: 0;
  max-width: none;
  scroll-margin-top: calc(var(--topbar-height) + 1rem);
}
.page :deep(.error-index-list > li:target) {
  background: var(--wash);
  box-shadow: inset 3px 0 var(--accent-bright);
}
.page :deep(.error-index-row) {
  display: grid;
  grid-template-columns: 5.75rem minmax(0, 1fr) 1rem;
  align-items: center;
  gap: 0.75rem;
  min-height: 2.75rem;
  padding: 0.55rem 0.4rem;
  border-top: 1px solid var(--border);
  text-decoration: none;
  color: var(--text-strong);
}
.page :deep(.proof-index-row) {
  display: grid;
  grid-template-columns: minmax(12rem, 16.5rem) minmax(0, 1fr);
  align-items: baseline;
  gap: 0.45rem 1.25rem;
  padding: 0.65rem 0.5rem;
  border-top: 1px solid var(--border);
  color: var(--text-strong);
}
.page :deep(.proof-index-row:hover) {
  background: var(--wash);
}
.page :deep(.proof-index-id) {
  color: var(--accent);
  font: 650 0.78rem/1.45 var(--mono);
  overflow-wrap: anywhere;
}
.page :deep(.proof-index-desc) {
  color: var(--text-soft);
  font-size: 0.88rem;
  line-height: 1.5;
}
.page :deep(.error-index-row:hover),
.page :deep(.error-index-row:focus-visible),
.page :deep(.api-index-row:hover),
.page :deep(.api-index-row:focus-visible) {
  background: var(--wash);
}
.page :deep(.error-index-code) {
  color: var(--accent);
  font: 650 0.85rem/1.4 var(--mono);
  letter-spacing: 0.015em;
}
.page :deep(.error-index-title) {
  min-width: 0;
  font-size: 0.94rem;
  line-height: 1.45;
}
.page :deep(.error-index-arrow) {
  color: var(--text-faint);
  font: 500 1.15rem/1 var(--sans);
  text-align: right;
}
.page :deep(.error-index-row:hover .error-index-code),
.page :deep(.error-index-row:hover .error-index-arrow) {
  color: var(--accent-strong);
}
.page :deep(.api-index-row) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 1rem;
  align-items: center;
  gap: 0.75rem 1rem;
  padding: 0.85rem 0.5rem;
  border-top: 1px solid var(--border);
  text-decoration: none;
  color: var(--text-strong);
}
.page :deep(.api-index-main) {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
}
.page :deep(.api-index-pkg) {
  color: var(--accent);
  font: 650 0.92rem/1.35 var(--mono);
  overflow-wrap: anywhere;
}
.page :deep(.api-index-summary) {
  color: var(--text-soft);
  font-size: 0.9rem;
  line-height: 1.45;
}
.page :deep(.api-index-subpaths) {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: 0.15rem;
}
.page :deep(.api-index-subpaths code) {
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--code-bg);
  color: var(--text-soft);
  font: 500 0.74rem/1.4 var(--mono);
}
.page :deep(.api-index-count) {
  color: var(--text-faint);
  font: 500 0.75rem/1.4 var(--mono);
  white-space: nowrap;
}

@media (max-width: 40rem) {
  .pager {
    grid-template-columns: 1fr;
  }
  .benchmark-article :deep(:is(h2, h3)) {
    scroll-margin-top: 3rem;
  }
  .benchmark-article :deep(.benchmark-table :is(td, th)) {
    padding: 0.72rem 0.35rem;
  }
  .benchmark-article :deep(.benchmark-table th) {
    font-size: 0.7rem;
  }
  .benchmark-article :deep(.benchmark-table td) {
    font-size: 0.76rem;
  }
  .benchmark-article :deep(.benchmark-table small) {
    font-size: 0.68rem;
  }
  .benchmark-article :deep(.benchmark-table td:first-child) {
    min-width: 8rem;
  }
  .benchmark-article :deep(.benchmark-table [data-stack]) {
    gap: 0.35rem;
  }
  .benchmark-article :deep(.benchmark-table .stack-icon) {
    width: 22px;
    height: 22px;
    padding: 2px;
  }
  .page :deep(.error-index-row) {
    grid-template-columns: 5rem minmax(0, 1fr) 0.9rem;
    gap: 0.5rem;
    padding: 0.65rem 0.2rem;
  }
  .page :deep(.proof-index-row) {
    grid-template-columns: 1fr;
    gap: 0.2rem;
  }
  .page :deep(.error-index-code) {
    font-size: 0.8rem;
  }
  .page :deep(.api-index-row) {
    grid-template-columns: minmax(0, 1fr) 0.9rem;
    gap: 0.35rem 0.5rem;
    padding: 0.75rem 0.2rem;
  }
  .page :deep(.api-index-count) {
    grid-column: 1;
  }
}
@media (max-width: 24rem) {
  .benchmark-article :deep(:is(h2, h3)) {
    scroll-margin-top: 5.5rem;
  }
}
</style>
