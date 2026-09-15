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
      <!--
        Both labels are in the markup and the stylesheet shows the one the current theme asks for, so
        the button reads correctly on the prerendered page and does not change its text when
        hydration flips `dark`. Nothing moves after the first paint.
      -->
      <button class="theme-toggle" type="button" :aria-pressed="dark" @click="toggleTheme">
        <span class="theme-label light">Dark</span>
        <span class="theme-label dark">Light</span>
      </button>
    </nav>
  </header>
</template>

<style scoped>
.header {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  gap: 0.8rem 1.25rem;
  align-items: center;
  justify-content: space-between;
  min-height: var(--topbar-height);
  padding: 0.55rem 1.5rem;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  backdrop-filter: saturate(160%) blur(12px);
  view-transition-name: topbar;
}
.brand {
  display: flex;
  gap: 0.55rem;
  align-items: baseline;
  text-decoration: none;
  color: inherit;
}
.brand-name {
  font-size: 1.08rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-strong);
}
.brand-tagline {
  color: var(--text-faint);
  font-size: 0.88rem;
}
.header-links {
  display: flex;
  gap: 0.4rem;
  align-items: center;
}
.header-link,
.theme-toggle {
  font: inherit;
  font-size: 0.88rem;
  font-weight: 500;
  color: var(--text-soft);
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: 0.3rem 0.6rem;
  cursor: pointer;
  text-decoration: none;
}
.header-link:hover,
.theme-toggle:hover {
  color: var(--text-strong);
  border-color: var(--border-strong);
  background: var(--bg-raised);
}
/* The theme toggle's two labels: the stylesheet picks one, hydration does not. */
.theme-toggle .dark {
  display: none;
}
html[data-theme='dark'] .theme-toggle .light {
  display: none;
}
html[data-theme='dark'] .theme-toggle .dark {
  display: inline;
}
@media (max-width: 40rem) {
  .brand-tagline {
    display: none;
  }
}
</style>
