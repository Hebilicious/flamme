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
  <section class="sections" aria-label="Documentation sections" data-testid="landing-sections">
    <div class="cards">
      <div v-for="(section, index) in sections" :key="section.slug" class="card instrument">
        <div class="eyebrow">0{{ index + 1 }}</div>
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
.cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem;
}
.card {
  padding: 1.5rem;
  position: relative;
  transition:
    border-color 0.3s,
    box-shadow 0.3s;
}
.card::after {
  content: '';
  position: absolute;
  top: 0.85rem;
  right: 0.85rem;
  width: 0.6rem;
  height: 0.6rem;
  border-top: 1px solid var(--metal);
  border-right: 1px solid var(--metal);
}
.card:hover {
  border-color: var(--metal);
  box-shadow: 0 0 24px var(--wash);
}
.card-title {
  letter-spacing: -0.04em;
  font-size: 1.4rem;
  font-weight: 700;
  color: var(--text-strong);
  margin: 0.6rem 0 1rem;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 0.9rem;
}
a {
  display: block;
  text-decoration: none;
  color: var(--text-soft);
  padding: 0.52rem 0;
  border-top: 1px solid var(--border);
  line-height: 1.45;
}
a:hover {
  color: var(--accent);
}
@media (max-width: 65rem) {
  .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 36rem) {
  .cards {
    grid-template-columns: 1fr;
  }
}
</style>
