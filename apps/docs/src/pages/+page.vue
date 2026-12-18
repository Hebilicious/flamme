<script setup lang="ts">
/**
 * The landing page, `src/pages/+page.vue`, at `/`.
 *
 * A real page rather than the content's `index` document rendered as prose: the hero states what
 * Flamme is, `ClaimCards` lists the three claims with a link to the proof that decides each one,
 * `LiveProof` runs one of those checks in the reader's browser, and `SectionCards` is the whole
 * navigation as a grid. The page's prose still comes from the markdown pipeline, rendered below all
 * of it by the same `PageArticle` every other page uses: the landing page keeps its content, the app
 * owns the arrangement.
 *
 * Its document is the colocated `+page.gql`. It selects the `index` page by literal slug (the route
 * has no parameter to coerce) and the site facts the hero reads.
 */
import { usePageQuery } from '@flamme-graphql/router/auto';
import { computed } from 'vue';
import type { Home$result } from '$flamme';

import ClaimCards from '../components/ClaimCards.vue';
import LiveProof from '../components/LiveProof.vue';
import LivingPlateHero from '../components/LivingPlateHero.vue';
import PageArticle from '../components/PageArticle.vue';
import SectionCards from '../components/SectionCards.vue';

const { data } = usePageQuery<Home$result>();

const page = computed(() => data.value?.page ?? null);
const site = computed(() => data.value?.site ?? null);
</script>

<template>
  <div class="landing">
    <LivingPlateHero />

    <section class="hero">
      <p class="hero-kicker">
        {{ site?.name ?? 'Flamme' }}
        <span class="hero-dot" aria-hidden="true">·</span>
        {{ site?.tagline ?? 'GraphQL for Vue' }}
      </p>
      <h1 class="hero-title">A compiler-first GraphQL client for Vue.</h1>
      <p class="hero-lede">
        Every document compiles to a typed artifact before the app runs, a navigation loads the
        documents its route declares, and components read the result from one normalized cache.
      </p>
      <p class="hero-note">Three claims, each next to the check that decides it.</p>
      <p class="hero-actions">
        <a class="button primary" href="/getting-started">Start here</a>
        <a class="button" href="/proofs">Every proof</a>
      </p>
    </section>

    <ClaimCards />

    <LiveProof label="One composed request per navigation" check="composition-one-request" />

    <SectionCards v-if="site" :site="site" />

    <PageArticle v-if="page" :page="page" :outline="false" />
    <p v-else class="missing" data-testid="home-missing">
      The landing page is missing from the content.
    </p>
  </div>
</template>

<style scoped>
.hero {
  padding: 0.5rem 0 0;
}
.hero-kicker {
  margin: 0 0 1rem;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--accent);
}
.hero-dot {
  color: var(--text-faint);
}
.hero-title {
  max-width: 22ch;
  margin: 0 0 1.1rem;
  font-size: clamp(2.1rem, 1.4rem + 3vw, 3.4rem);
  line-height: 1.06;
  letter-spacing: -0.025em;
  color: var(--text-strong);
}
.hero-lede {
  max-width: 44rem;
  margin: 0 0 1rem;
  font-size: 1.1rem;
  color: var(--text-soft);
}
.hero-note {
  max-width: 44rem;
  margin: 0 0 1.6rem;
  font-size: 0.95rem;
  color: var(--text-faint);
}
.hero-actions {
  display: flex;
  gap: 0.7rem;
  flex-wrap: wrap;
  margin: 0;
}
.button {
  display: inline-block;
  padding: 0.5rem 1.05rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  color: var(--text-strong);
  font-size: 0.92rem;
  font-weight: 600;
  text-decoration: none;
  transition:
    border-color 120ms ease,
    background-color 120ms ease;
}
.button:hover {
  border-color: var(--text-strong);
}
.button.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--accent-on);
}
.button.primary:hover {
  background: var(--accent-strong);
  border-color: var(--accent-strong);
}
.missing {
  color: var(--danger);
}
</style>
