<script setup lang="ts">
/**
 * The footer: the site's name, its description and the repository link, from its own fragment.
 *
 * The sync badge beside it is the local-first story on every page: it reads the store's status
 * (`useSyncStatus` from `@flamme-graphql/vue`), so a queued write or a lost connection is visible without the
 * reader opening a developer tool.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';
import { graphql } from '$flamme';
import type { SiteFooter$key } from '$flamme';

import SyncBadge from './SyncBadge.vue';

const props = defineProps<{
  readonly site: SiteFooter$key;
}>();

const siteFooter = graphql(`
  fragment SiteFooter on Site {
    name
    description
    repo
  }
`);

const { data } = useFragment(() => props.site, siteFooter);

const footer = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const name = value.name;
  const repo = value.repo;
  const description = value.description;
  if (isPending(name) || isPending(repo) || isPending(description)) return null;
  return { name, repo, description };
});
</script>

<template>
  <footer class="footer">
    <div class="seal"><img src="/mark.svg" alt="" width="54" height="54" /></div>
    <div class="row">
      <div class="signature">
        <a href="/"><img src="/wordmark.svg" width="240" height="48" :alt="footer?.name" /></a>
        <p>{{ footer?.description }}</p>
        <SyncBadge />
      </div>
      <nav aria-label="Footer">
        <div>
          <p class="eyebrow">Learn</p>
          <a href="/getting-started">Getting started</a><a href="/architecture">Architecture</a
          ><a href="/tutorial-pokedex">Tutorial</a>
        </div>
        <div>
          <p class="eyebrow">Reference</p>
          <a href="/api-reference">API reference</a><a href="/proofs">Proofs</a
          ><a href="/client-benchmarks">Benchmarks</a>
        </div>
        <div>
          <p class="eyebrow">Project</p>
          <a :href="footer?.repo" rel="noreferrer">Repository ↗</a
          ><a href="/limitations">Limitations</a><a href="#app">Back to top ↑</a>
        </div>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.footer {
  position: relative;
  background: radial-gradient(ellipse 60% 100% at 50% 0, var(--wash), transparent), var(--bg);
  padding-bottom: 5rem;
}
.seal {
  display: flex;
  align-items: center;
  gap: 2rem;
  margin-bottom: 3rem;
}
.seal::before,
.seal::after {
  content: '';
  height: 1px;
  flex: 1;
  background: linear-gradient(to right, transparent, var(--metal));
}
.seal::after {
  transform: scaleX(-1);
}
.seal img {
  filter: drop-shadow(0 0 24px #ffb30070);
}
.row,
nav {
  display: flex;
  gap: 2rem;
  justify-content: space-between;
}
.row {
  width: min(80rem, 90%);
  margin: auto;
}
.signature {
  max-width: 23rem;
}
.signature img {
  margin: -0.5rem 0 0 -0.8rem;
}
html[data-theme='light'] .signature img {
  filter: brightness(0.5);
}
.signature p {
  font-size: 0.9rem;
  line-height: 1.7;
  margin: 0.75rem 0 1.6rem;
  color: var(--text-soft);
}
nav {
  width: 53%;
  flex-wrap: wrap;
}
nav a {
  display: block;
  color: var(--text-soft);
  font-size: 0.9rem;
  text-decoration: none;
  padding: 0.35rem 0;
}
nav a:hover {
  color: var(--accent);
}
.eyebrow {
  margin-bottom: 1rem;
}
@media (max-width: 62rem) {
  .row {
    display: grid;
  }
  nav {
    width: 100%;
  }
}
</style>
