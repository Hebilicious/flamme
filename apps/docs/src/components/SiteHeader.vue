<script setup lang="ts">
/**
 * The header: the site's name, the tagline, the repository link and the theme toggle.
 *
 * The fragment is declared here, next to the component that reads it (`REQ-2.3`), and the layout's
 * `Chrome` document is what spreads it. This component therefore cannot read `site.repo` unless the
 * fragment names it, and the compiler says so at build time.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { graphql } from '$flamme';
import type { SiteBrand$key } from '$flamme';
import { computed, onMounted, ref, watch } from 'vue';

import { useRoute } from 'vue-router';
import { destinations } from '../navigation.js';
import SiteSearch from './SiteSearch.vue';

const props = defineProps<{
  readonly site: SiteBrand$key;
}>();

const siteBrand = graphql(`
  fragment SiteBrand on Site {
    name
    tagline
    nav {
      title
      items {
        path
      }
    }
    repo
  }
`);

const { data } = useFragment(() => props.site, siteBrand);

const repository = computed(() => {
  const value = data.value;
  return value === null || isPending(value.repo) ? undefined : value.repo;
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
const dark = ref(true);
const route = useRoute();
const expanded = ref(false);
watch(
  () => route.fullPath,
  () => {
    expanded.value = false;
  },
);
const active = computed(() => {
  const current = destinations.find(([, path]) => path === route.path.replace(/\/$/, ''));
  if (current) return current[0];
  const nav = data.value?.nav;
  if (!nav || isPending(nav)) return '';
  const section = nav.find((entry) =>
    entry.items.some((item) => item.path === route.path.replace(/\/$/, '')),
  );
  if (!section || route.path === '/') return '';
  return section.title === 'Guides' ? 'Guides' : 'Docs';
});

onMounted(() => {
  dark.value = document.documentElement.dataset['theme'] === 'dark';
});

function closeOutside(event: FocusEvent) {
  if (
    event.currentTarget instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    !event.currentTarget.contains(event.relatedTarget)
  )
    expanded.value = false;
}

function toggleTheme(): void {
  dark.value = !dark.value;
  document.documentElement.dataset['theme'] = dark.value ? 'dark' : 'light';
  try {
    localStorage.setItem('flamme-docs-theme', dark.value ? 'dark' : 'light');
  } catch {}
}
</script>

<template>
  <header class="header" @keydown.esc="expanded = false" @focusout="closeOutside">
    <a
      class="brand"
      href="/"
      @click="expanded = false"
      data-testid="site-brand"
      :title="brand?.tagline"
    >
      <img src="/mark.svg" alt="" width="40" height="40" />
      <span class="wordmark" role="img" :aria-label="brand?.name ?? 'Flamme'" />
    </a>
    <button
      class="menu"
      aria-label="Site navigation"
      :aria-expanded="expanded"
      aria-controls="site-links"
      @click="expanded = !expanded"
    >
      <svg
        width="23"
        height="23"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="1.6"
        aria-hidden="true"
      >
        <path :d="expanded ? 'M5 5L19 19M5 19L19 5' : 'M2 7H22M2 16H22'" />
      </svg>
    </button>
    <nav id="site-links" class="header-links" :class="{ expanded }" aria-label="Site">
      <a
        class="facet"
        v-for="[label, path] in destinations"
        :key="path"
        :href="path"
        @click="expanded = false"
        :aria-current="active === label ? 'location' : undefined"
        >{{ label }}</a
      >
    </nav>
    <SiteSearch @focusin="expanded = false" />
    <a
      class="repo"
      :href="repository"
      target="_blank"
      rel="noreferrer"
      aria-label="GitHub"
      title="GitHub"
    >
      <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
          d="M12 .7a11.6 11.6 0 0 0-3.7 22.6c.6.1.8-.2.8-.6v-2.2c-3.2.7-3.9-1.4-3.9-1.4-.6-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.7.4-1.2.7-1.5-2.6-.3-5.3-1.3-5.3-5.8 0-1.2.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0C17.1 5.1 18.1 5.4 18.1 5.4c.6 1.6.2 2.8.1 3.1.7.8 1.2 1.9 1.2 3.1 0 4.5-2.7 5.5-5.3 5.8.4.4.8 1.1.8 2.2v3.1c0 .4.2.7.8.6A11.6 11.6 0 0 0 12 .7Z"
        />
      </svg>
      <span>GitHub</span>
    </a>
    <button
      class="theme-toggle"
      type="button"
      :aria-pressed="dark"
      aria-label="Dark mode"
      :title="dark ? 'Switch to light' : 'Switch to dark'"
      @click="toggleTheme"
    >
      <svg
        viewBox="0 0 28 28"
        width="24"
        height="24"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="14" cy="14" r="6.5" />
        <path class="rays" d="M14 1v3m0 20v3M1 14h3m20 0h3M5 5l2 2m14 14 2 2M5 23l2-2M21 7l2-2" />
        <path class="moon" fill="currentColor" d="M14 7.5a6.5 6.5 0 0 0 0 13Q7 14 14 7.5" />
      </svg>
    </button>
    <div class="progress" aria-hidden="true" />
  </header>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  gap: clamp(1rem, 1.8vw, 2rem);
  padding: 0 3.6vw;
  background: color-mix(in srgb, var(--bg) 86%, transparent);
  backdrop-filter: blur(26px) saturate(145%);
  border-bottom: 1px solid var(--border);
  box-shadow: 0 1px 12px #0001;
  font-size: 0.88rem;
  font-weight: 650;
}
.header a {
  text-decoration: none;
  color: var(--text-soft);
}
.header .brand {
  display: flex;
  align-items: center;
  gap: 0.12rem;
  font-size: 1.38rem;
  letter-spacing: -0.048em;
  font-weight: 800;
  color: var(--text-strong);
  flex: none;
}
.brand .wordmark {
  width: clamp(6.25rem, 8.8vw, 8.75rem);
}
.brand img {
  animation: glow 6s infinite ease-in-out;
}
@keyframes glow {
  50% {
    filter: drop-shadow(0 0 9px #ffb30070);
    transform: rotate(-6deg);
  }
}
.header-links {
  display: flex;
  height: 100%;
  align-items: center;
  gap: 0.15vw;
  white-space: nowrap;
}
.header-links a {
  padding: 0.48rem clamp(0.55rem, 0.9vw, 1rem);
  border-radius: var(--radius-sm);
}
.header-links a,
.repo {
  display: flex;
  align-items: center;
  position: relative;
  gap: 0.55rem;
}
.header a:hover,
.header a[aria-current] {
  color: var(--accent);
}
.header a[aria-current]::after {
  content: '';
  position: absolute;
  bottom: 0;
  inset-inline: 15%;
  height: 2px;
  background: var(--beam);
  box-shadow: 0 -2px 14px #ffb30077;
}
.theme-toggle {
  padding: 0;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--metal);
  width: 2.45rem;
  height: 2.45rem;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--wash);
}
.theme-toggle:hover {
  color: var(--accent);
  border-color: var(--metal);
}
.theme-toggle svg,
.rays,
.moon {
  transition:
    transform 0.6s,
    opacity 0.4s;
  transform-origin: center;
}
.moon {
  opacity: 0;
}
html[data-theme='light'] .theme-toggle svg {
  transform: rotate(-35deg) scale(1.25);
}
html[data-theme='light'] .rays {
  transform: scale(0.2);
  opacity: 0;
}
html[data-theme='light'] .moon {
  opacity: 1;
}
.progress {
  position: absolute;
  inset: auto 0 -1px;
  height: 1px;
  background: linear-gradient(90deg, var(--metal), var(--accent-bright) 96%, #fffbe6);
  transform-origin: left;
  transform: scaleX(0);
  box-shadow: 0 0 6px #ffb30077;
}
@supports (animation-timeline: scroll()) {
  .progress {
    animation: read linear both;
    animation-timeline: scroll(root);
  }
  @keyframes read {
    to {
      transform: scaleX(1);
    }
  }
}
@media (max-width: 73rem) {
  .repo span {
    display: none;
  }
}
.menu {
  display: none;
}
@media (max-width: 62rem) {
  .menu {
    display: grid;
    place-items: center;
    order: 1;
    border: none;
    background: none;
    padding: 0.4rem;
  }
  .header-links {
    display: none;
  }
  .header-links.expanded {
    display: grid;
    position: absolute;
    inset: 100% 0 auto;
    height: auto;
    padding: 1rem 5vw;
    background: var(--bg-raised);
    border-block: 1px solid var(--border);
    box-shadow: 0 18px 26px #0003;
    gap: 0;
  }
  .header-links a {
    padding: 0.8rem;
  }
}
@media (max-width: 23rem) {
  .header .brand {
    gap: 0.2rem;
    margin: 0;
  }
  .header .repo {
    display: none;
  }
}
@media (max-width: 45rem) {
  .header {
    gap: 0.65rem;
    padding: 0 4vw;
  }
  .brand .wordmark {
    width: clamp(5.4rem, 26vw, 7rem);
  }
  .brand img {
    width: 34px;
    height: 34px;
  }
  .repo {
    padding: 0.3rem;
  }
}
</style>
