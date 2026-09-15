<script setup lang="ts">
/**
 * The landing page's three claims: what Flamme asserts, and the proof that decides each one.
 *
 * The cards read `src/landing.ts`, so the claim and the proof it links to are one record. The link
 * goes to the anchor the markdown pipeline leaves in the prose of the page that declares the proof,
 * which is where a reader can press **Run check**.
 */
import { CLAIMS, claimHref } from '../landing.js';
</script>

<template>
  <ul class="claims" data-testid="landing-claims">
    <li v-for="claim in CLAIMS" :key="claim.proof" class="claim">
      <h2 class="claim-title">{{ claim.title }}</h2>
      <p class="claim-detail">{{ claim.detail }}</p>
      <a class="claim-link" :href="claimHref(claim)">
        The check that decides it
        <span aria-hidden="true">→</span>
      </a>
    </li>
  </ul>
</template>

<style scoped>
.claims {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: 1rem;
  margin: 3rem 0 0;
  padding: 0;
  list-style: none;
}
.claim {
  display: flex;
  flex-direction: column;
  padding: 1.25rem 1.3rem 1.1rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-raised);
  transition: border-color 120ms ease;
}
.claim:hover {
  border-color: var(--border-strong);
}
.claim-title {
  margin: 0 0 0.5rem;
  font-size: 1.05rem;
  line-height: 1.3;
  color: var(--text-strong);
}
.claim-detail {
  margin: 0 0 1rem;
  font-size: 0.92rem;
  color: var(--text-soft);
}
.claim-link {
  margin-top: auto;
  font-size: 0.88rem;
  font-weight: 600;
  text-decoration: none;
}
.claim-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
