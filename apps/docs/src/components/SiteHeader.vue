<script setup lang="ts">
/**
 * The header: the site's name, the tagline, the repository link and the theme toggle.
 *
 * The fragment is declared here, next to the component that reads it (`REQ-2.3`), and the layout's
 * `Chrome` document is what spreads it. This component therefore cannot read `site.repo` unless the
 * fragment names it, and the compiler says so at build time.
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SiteBrand$key } from '$flamme';
import { computed, onMounted, ref } from 'vue';

import SiteSearch from './SiteSearch.vue';

const props = defineProps<{
  readonly site: SiteBrand$key;
}>();

const siteBrand = graphql(`
	fragment SiteBrand on Site {
		name
		tagline
		repo
	}
`);

const { data } = useFragment(() => props.site, siteBrand);

/**
 * The repository link. The header carries only what the sidebar cannot: the pages are the sidebar's,
 * and the one place to go from here is the source.
 */
const repository = computed(() => {
  const value = data.value;
  return value === null || isPending(value.repo) ? 'https://github.com/flamme-graphql/flamme' : value.repo;
});

const brand = computed(() => {
  const value = data.value;
  if (value === null) return null;
  const name = value.name;
  const tagline = value.tagline;
  if (isPending(name) || isPending(tagline)) return null;
  return { name, tagline };
});

/**
 * The theme, applied to `<html>` (the attribute `index.html` sets before the first paint and the
 * stylesheet reads). It is read in `onMounted` because the prerendered page has no reader preference
 * yet; the first client render must match the HTML.
 */
const dark = ref(false);

onMounted(() => {
  dark.value = document.documentElement.dataset['theme'] === 'dark';
});

function toggleTheme(): void {
  dark.value = !dark.value;
  document.documentElement.dataset['theme'] = dark.value ? 'dark' : 'light';
  try {
    localStorage.setItem('flamme-docs-theme', dark.value ? 'dark' : 'light');
  } catch {
    // A private-mode reader keeps the toggle for this page; only the preference is lost.
  }
}
</script>

<template>
  <header class="header">
    <a class="brand" href="/" data-testid="site-brand">
      <span class="brand-name">{{ brand?.name ?? 'Flamme' }}</span>
      <span class="brand-tagline">{{ brand?.tagline ?? 'GraphQL for Vue' }}</span>
    </a>
    <SiteSearch />
    <nav class="header-links" aria-label="Site">
      <a class="header-link" :href="repository" target="_blank" rel="noreferrer">Repository</a>
      <button class="theme-toggle" type="button" :aria-pressed="dark" @click="toggleTheme">
        {{ dark ? 'Light' : 'Dark' }}
      </button>
    </nav>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  align-items: baseline;
  justify-content: space-between;
  padding: 0.9rem 1.25rem;
  border-bottom: 1px solid var(--border);
  background: var(--bg-raised);
}
.brand {
  display: flex;
  gap: 0.6rem;
  align-items: baseline;
  text-decoration: none;
  color: inherit;
}
.brand-name {
  font-size: 1.2rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.brand-tagline {
  color: var(--text-soft);
  font-size: 0.9rem;
}
.header-links {
  display: flex;
  gap: 0.8rem;
  align-items: center;
}
.header-link,
.theme-toggle {
  font: inherit;
  font-size: 0.9rem;
  color: var(--text-soft);
  background: none;
  border: 1px solid transparent;
  padding: 0.25rem 0.5rem;
  cursor: pointer;
  text-decoration: none;
}
.header-link:hover,
.theme-toggle:hover {
  color: var(--text-strong);
  border-color: var(--border-strong);
}
</style>
