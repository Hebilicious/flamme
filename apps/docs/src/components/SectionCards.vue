<script setup lang="ts">
/**
 * The landing page's card grid: one card per sidebar section, its pages as links.
 *
 * The fragment is the navigation, read from the content: the landing page and the sidebar cannot
 * disagree about which pages exist or what order they are in, because both render the same records.
 */
import { isPending, useFragment } from '@flamme-graphql/vue';
import { computed } from 'vue';
import { graphql } from '$flamme';
import type { SiteSections$key } from '$flamme';

const props = defineProps<{
  readonly site: SiteSections$key;
}>();

const siteSections = graphql(`
  fragment SiteSections on Site {
    nav {
      title
      slug
      items {
        title
        slug
        path
        group
      }
    }
  }
`);

const { data } = useFragment(() => props.site, siteSections);

/** The sections, or `[]` while the fragment is a loading frame. */
const sections = computed(() => {
  const value = data.value;
  if (value === null) return [];
  const nav = value.nav;
  if (isPending(nav)) return [];
  return nav.map((section) => ({
    title: section.title,
    slug: section.slug,
    items: section.items.map((item) => ({
      title: item.title,
      path: item.path,
      pending: isPending(item.title) || isPending(item.path),
    })),
  }));
});
</script>

<template>
  <section class="sections" aria-labelledby="sections-title" data-testid="landing-sections">
    <h2 id="sections-title" class="sections-title">Browse the documentation</h2>
    <div class="cards">
      <div v-for="section in sections" :key="section.slug" class="card">
        <p class="card-title">{{ section.title }}</p>
        <ul class="card-items">
          <li v-for="item in section.items" :key="item.path">
            <a :href="item.pending ? undefined : item.path">{{ item.title }}</a>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sections {
  margin: 3.5rem 0 0;
}
.sections-title {
  margin: 0 0 1.1rem;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  gap: 1rem;
}
.card {
  padding: 1.1rem 1.2rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  transition: border-color 120ms ease;
}
.card:hover {
  border-color: var(--border-strong);
}
.card-title {
  margin: 0 0 0.6rem;
  font-size: 0.95rem;
  font-weight: 650;
  color: var(--text-strong);
}
.card-items {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.9rem;
}
.card-items a {
  display: block;
  padding: 0.18rem 0;
  color: var(--text-soft);
  text-decoration: none;
}
.card-items a:hover {
  color: var(--accent);
}
</style>
