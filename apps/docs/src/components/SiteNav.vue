<script setup lang="ts">
/**
 * The sidebar: every section of the site, in the order the content's page table gives them.
 *
 * The fragment is the whole navigation, so this component reads one masked object and renders the
 * list itself. The current page is marked from the router, not from the content: which page the
 * reader is on is a fact about the URL, and the content does not need to know it.
 */
import { isPending, useFragment } from '@flamme/vue';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { graphql } from '$flamme';
import type { SiteNav$key } from '$flamme';

const props = defineProps<{
  readonly site: SiteNav$key;
}>();

const siteNav = graphql(`
	fragment SiteNav on Site {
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

const { data } = useFragment(() => props.site, siteNav);
const route = useRoute();

/** The sections with their loaded entries, or `[]` while the fragment is a loading frame. */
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
      current: item.path === route.path,
      pending: isPending(item.path) || isPending(item.title),
    })),
  }));
});
</script>

<template>
  <nav class="sidebar" aria-label="Documentation" data-testid="site-nav">
    <section v-for="section in sections" :key="section.slug" class="section">
      <p class="section-title">{{ section.title }}</p>
      <ul class="items">
        <li v-for="item in section.items" :key="item.path">
          <a
            class="item"
            :class="{ current: item.current }"
            :href="item.pending ? undefined : item.path"
            :aria-current="item.current ? 'page' : undefined"
            >{{ item.title }}</a
          >
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
.sidebar {
  flex: 0 0 15rem;
  font-size: 0.9rem;
}
.section {
  margin-bottom: 1.1rem;
}
.section-title {
  margin: 0 0 0.35rem;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.items {
  list-style: none;
  margin: 0;
  padding: 0;
}
.item {
  display: block;
  padding: 0.2rem 0.5rem;
  border-left: 2px solid transparent;
  color: var(--text-soft);
  text-decoration: none;
}
.item:hover {
  color: var(--text-strong);
}
.item.current {
  border-left-color: var(--accent);
  color: var(--text-strong);
  font-weight: 600;
}
@media (max-width: 60rem) {
  .sidebar {
    flex: 1 1 auto;
  }
}
</style>
