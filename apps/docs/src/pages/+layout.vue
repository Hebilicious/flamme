<script setup lang="ts">
/**
 * The chrome, as the root layout (`src/pages/+layout.vue`).
 *
 * The route generator turns this file into the outermost route record and nests every page under it
 * through `<RouterView>`, so the header, the navigation and the footer are not unmounted when the
 * reader moves between pages.
 *
 * Its `Chrome` document is the colocated `+layout.gql`, which is the one query in the app that every
 * route needs: the site's name, its tagline, the repository and the navigation sections. The
 * components below take the *masked* object and read their own fragments from it, which is what
 * `...SiteBrand`, `...SiteNav` and `...SiteFooter` in the document are for: the layout names the
 * fragments, each component declares one, and neither can read a field the other selected.
 */
import { useQuery } from '@flamme/vue';
import { computed } from 'vue';
import { RouterView } from 'vue-router';
import { Chrome } from '$flamme';

import SiteFooter from '../components/SiteFooter.vue';
import SiteHeader from '../components/SiteHeader.vue';
import SiteNav from '../components/SiteNav.vue';

/**
 * The layout's own read of its document.
 *
 * `usePageQuery()` is the *page* surface and skips layout records on purpose: it answers "the query of
 * the page currently rendering", so a page and its layout can each declare a document without either
 * call site saying which it means. A layout therefore reads its document with `useQuery`, the
 * component-level surface, exactly as the pokedex app's favourites bar does.
 *
 * The colocated `+layout.gql` is still what the route generator compiles and runs as the layout
 * record's loader, so this read finds the cache warm on every navigation: the request is the
 * loader's, and this is the handle that renders it.
 */
const { data } = useQuery(Chrome);

/** The site facts, or `null` while the document is still a loading frame. */
const site = computed(() => data.value?.site ?? null);
</script>

<template>
  <div class="shell">
    <a class="skip-link" href="#content">Skip to content</a>
    <SiteHeader v-if="site" :site="site" />
    <div class="shell-body">
      <SiteNav v-if="site" :site="site" />
      <main id="content" class="doc">
        <RouterView />
      </main>
    </div>
    <SiteFooter v-if="site" :site="site" />
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}
.shell-body {
  display: flex;
  flex: 1;
  gap: 2.5rem;
  width: 100%;
  max-width: 76rem;
  margin: 0 auto;
  padding: 2rem 1.5rem 4rem;
}
.doc {
  /* The reserved height is what keeps the footer still while a route's content resolves. This is the
     element `src/navigation.ts` fades in, and the only thing a route change animates; it is not a
     scroll container and it is not named for a view transition, so nothing here is ever snapshotted. */
  flex: 1;
  min-width: 0;
  min-height: 60vh;
}
.skip-link {
  position: absolute;
  left: -9999px;
}
.skip-link:focus {
  left: 0.5rem;
  top: 0.5rem;
  z-index: 30;
  padding: 0.5rem 0.8rem;
  background: var(--bg-raised);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
}
@media (max-width: 62rem) {
  .shell-body {
    flex-direction: column;
    gap: 1.5rem;
    padding: 1.5rem 1.25rem 3rem;
  }
}
</style>
