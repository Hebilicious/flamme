<script setup vapor lang="ts">
/**
 * The sidebar: the sections for the active destination, in the order the content's page table gives them.
 *
 * The fragment is the whole navigation, so this component reads one masked object and renders the
 * list itself. The current page is marked from the router, not from the content: which page the
 * reader is on is a fact about the URL, and the content does not need to know it.
 */
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed, onMounted, ref, watchPostEffect } from 'vue';
import { useRoute } from 'vue-router';

import SiteNav from './SiteNav.gql';
import { apiPackages, errorCodeByCode, errorGroups } from '../../content.js';
import { hasSidebar } from '../../navigation.js';

const props = defineProps({
  site: fragmentProp(SiteNav),
});

const { data } = useFragment(() => props.site, SiteNav);
const route = useRoute();
const expanded = ref(false);
const sidebar = ref<HTMLElement>();
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
const currentPath = computed(() => route.path.replace(/\/$/, ''));
const inErrors = computed(
  () => currentPath.value === '/errors' || currentPath.value.startsWith('/errors/'),
);
const inApiReference = computed(
  () => currentPath.value === '/api-reference' || currentPath.value.startsWith('/api-reference/'),
);
const activeErrorGroupId = computed(() => {
  if (currentPath.value.startsWith('/errors/')) {
    const code = currentPath.value.slice('/errors/'.length);
    return errorCodeByCode(code)?.group.toLowerCase() ?? '';
  }
  if (mounted.value && currentPath.value === '/errors' && route.hash.length > 1) {
    return route.hash.slice(1).toLowerCase();
  }
  return '';
});
const activeApiSlug = computed(() =>
  currentPath.value.startsWith('/api-reference/')
    ? currentPath.value.slice('/api-reference/'.length).toLowerCase()
    : '',
);
/** The sections with their loaded entries, or `[]` while the fragment is a loading frame. */
const sections = computed(() => {
  const value = data.value;
  if (value === null) return [];
  const nav = value.nav;
  if (isPending(nav)) return [];
  const path = currentPath.value;
  const guides = nav.some(
    (section) => section.slug === 'guides' && section.items.some((item) => item.path === path),
  );
  return nav
    .filter((section) => (section.slug === 'guides') === guides)
    .map((section) => ({
      title: section.title,
      slug: section.slug,
      items: section.items
        .filter((item) => hasSidebar(item.path))
        .map((item) => ({
          title: item.title,
          path: item.path,
          current:
            item.path === path ||
            (item.path === '/errors' && path.startsWith('/errors/')) ||
            (item.path === '/api-reference' && path.startsWith('/api-reference/')),
          nested:
            item.path === '/errors' && inErrors.value
              ? {
                  label: 'Error categories',
                  items: errorGroups.map((group) => ({
                    id: group.id,
                    title: group.title,
                    href: group.href,
                    count: group.items.length,
                    active: activeErrorGroupId.value === group.id,
                    ariaCurrent: 'location' as const,
                  })),
                }
              : item.path === '/api-reference' && inApiReference.value
                ? {
                    label: 'Packages',
                    items: apiPackages.map((pkg) => ({
                      id: pkg.slug,
                      title: pkg.slug,
                      href: `/api-reference/${pkg.slug}`,
                      count: pkg.exports,
                      active: activeApiSlug.value === pkg.slug,
                      ariaCurrent: 'page' as const,
                    })),
                  }
                : null,
          pending: isPending(item.path) || isPending(item.title),
        })),
    }));
});
const title = computed(() => (sections.value[0]?.slug === 'guides' ? 'Guides' : 'Documentation'));
watchPostEffect(() => {
  const nav = sidebar.value;
  if (!nav || !sections.value.length) return;
  const item = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!item || !nav.clientHeight) return;
  const offset = item.getBoundingClientRect().top - nav.getBoundingClientRect().top;
  if (offset < 0 || offset + item.offsetHeight > nav.clientHeight) {
    nav.scrollTop += offset - nav.clientHeight / 2;
  }
});
</script>

<template>
  <nav ref="sidebar" class="sidebar" :aria-label="title" data-testid="site-nav">
    <button
      class="nav-toggle"
      type="button"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ title }} <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
    </button>
    <section v-for="(section, index) in sections" :key="section.slug" class="section">
      <p class="section-title"><span>0{{ index + 1 }}</span>{{ section.title }}</p>
      <ul class="items">
        <li v-for="item in section.items" :key="item.path">
          <a
            class="item"
            @click="expanded = false"
            :class="{ current: item.current }"
            :href="item.pending ? undefined : item.path"
            :aria-current="item.current ? 'page' : undefined"
            >{{ item.title }}</a
          >
          <ul
            v-if="item.nested && item.nested.items.length > 0"
            class="subitems"
            :aria-label="item.nested.label"
          >
            <li v-for="sub in item.nested.items" :key="sub.id">
              <a
                class="subitem"
                :class="{ current: sub.active }"
                :href="sub.href"
                :aria-current="sub.active ? sub.ariaCurrent : undefined"
                @click="expanded = false"
              >
                <span>{{ sub.title }}</span>
                <span class="subcount">{{ sub.count }}</span>
              </a>
            </li>
          </ul>
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
.sidebar {
  position: sticky;
  top: calc(var(--topbar-height) + 2rem);
  scrollbar-width: thin;
  align-self: flex-start;
  max-height: calc(100vh - var(--topbar-height) - 3rem);
  overflow-y: auto;
  padding-right: 0.35rem;
  font-size: 0.875rem;
}
.section + .section {
  margin-top: 1.5rem;
}
.section-title {
  margin: 0 0 0.4rem 0.6rem;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: var(--metal);
  font-family: var(--mono);
  display: flex;
  align-items: center;
  gap: 0.8rem;
}
.items {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0.2rem 0;
}
.items::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(
    180deg,
    transparent,
    var(--border-strong) 10%,
    var(--border-strong) 90%,
    transparent
  );
}
.item {
  position: relative;
  display: block;
  padding: 0.5rem 0.9rem 0.5rem 1.05rem;
  border-radius: 0 8px 8px 0;
  color: var(--text-soft);
  text-decoration: none;
  line-height: 1.35;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}
.item::before,
.subitem::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0.28rem;
  bottom: 0.28rem;
  width: 2.5px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--accent-strong), var(--accent-bright), var(--sky));
  box-shadow: 0 0 12px color-mix(in srgb, var(--accent-bright) 55%, transparent);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}
.item:hover,
.subitem:hover {
  color: var(--text-strong);
  background: linear-gradient(90deg, var(--wash), transparent 85%);
}
.item.current {
  color: var(--accent-strong);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 13%, transparent),
    transparent 90%
  );
  font-weight: 700;
}
.item.current::before,
.subitem.current::before {
  opacity: 1;
  transform: scaleY(1);
}
.subitems {
  list-style: none;
  margin: 0.15rem 0 0.4rem;
  padding: 0;
}
.subitem {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.36rem 0.75rem 0.36rem 1.75rem;
  border-radius: 0 8px 8px 0;
  color: var(--text-soft);
  text-decoration: none;
  font-size: 0.82rem;
  line-height: 1.35;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}
.subitem.current {
  color: var(--accent);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--accent) 11%, transparent),
    transparent 90%
  );
  font-weight: 650;
}
.subcount {
  color: var(--text-faint);
  font: 500 0.72rem/1 var(--mono);
}
.section-title span {
  font-size: 0.64rem;
  color: var(--text-faint);
  letter-spacing: 0;
  border-right: 1px solid var(--border-strong);
  padding-right: 0.8rem;
}
.nav-toggle {
  display: none;
}
@media (max-width: 62rem) {
  .nav-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 0.65rem 0;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--text);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .nav-toggle[aria-expanded='false'] ~ .section {
    display: none;
  }
  .nav-toggle + .section {
    margin-top: 1rem;
  }
  .sidebar {
    position: static;
    align-self: stretch;
    flex: 1 1 auto;
    max-height: 65dvh;
    overflow: auto;
    padding-right: 0;
  }
}
</style>
