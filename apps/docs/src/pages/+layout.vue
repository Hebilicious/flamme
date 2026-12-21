<script setup vapor lang="ts">
/**
 * The chrome, as the root layout (`src/pages/+layout.vue`).
 *
 * The route generator turns this file into the outermost route record and nests every page under it
 * through `<RouterView>`. The header and footer persist across routes. Docs and Guides each have their own sidebar.
 * `.shell` creates the stacking context (`position: relative; z-index: 1`) above `<AmbientBackdrop />`
 * (`z-index: 0`) so `<SiteFooter />`'s upward-bleeding `::before` glow (`z-index: -1`) stays above the backdrop.
 *
 * Its `Chrome` document is the colocated `+layout.gql`, which is the one query in the app that every
 * route needs: the site's name, its tagline, the repository and the navigation sections. The
 * components below take the *masked* object and read their own fragments from it, which is what
 * `...SiteBrand`, `...SiteNav` and `...SiteFooter` in the document are for: the layout names the
 * fragments, each component declares one, and neither can read a field the other selected.
 */
import { useQuery } from '@flamme-graphql/vue';
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { RouterView } from 'virtual:docs-router-view';
import Chrome from './+layout.gql';

import AmbientBackdrop from '../components/AmbientBackdrop.vue';
import SiteFooter from '../components/SiteFooter/SiteFooter.vue';
import SiteHeader from '../components/SiteHeader/SiteHeader.vue';
import { hasSidebar } from '../navigation.js';
import SiteNav from '../components/SiteNav/SiteNav.vue';
import { mountTwoslashPopover } from '../twoslash.js';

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
const route = useRoute();
const sidebar = computed(() => hasSidebar(route.path));
const { data } = useQuery(Chrome);

/** The site facts, or `null` while the document is still a loading frame. */
const site = computed(() => data.value?.site ?? null);

let cleanupTwoslash: (() => void) | undefined;
onMounted(() => {
  cleanupTwoslash = mountTwoslashPopover();
});
onBeforeUnmount(() => {
  cleanupTwoslash?.();
  cleanupTwoslash = undefined;
});
</script>

<template>
  <AmbientBackdrop />
  <div class="shell">
    <a class="skip-link" href="#content">Skip to content</a>
    <SiteHeader v-if="site" :site="site" />
    <div class="shell-body" :class="{ reading: route.path !== '/', split: sidebar }">
      <SiteNav v-if="site && sidebar" :site="site" />
      <main id="content" class="doc">
        <RouterView />
      </main>
    </div>
    <SiteFooter v-if="site" :site="site" />
  </div>
</template>

<style scoped>
.shell {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}
.reading.split {
  display: grid;
  grid-template-columns: minmax(13rem, 16rem) minmax(0, 1fr);
  gap: clamp(2rem, 4vw, 5rem);
}
.reading {
  width: min(100%, 100rem);
  margin: 0 auto;
  padding: clamp(2rem, 4vw, 4rem) 3.5vw 3rem;
}
.reading:not(.split) {
  width: min(93%, 66rem);
  padding-inline: 0;
}
.shell:has(.reading) {
  background: radial-gradient(ellipse 50% 34rem at 48% 0, var(--wash), transparent);
}
.skip-link:focus {
  left: 0.5rem;
  top: 0.5rem;
  z-index: 30;
  padding: 0.5rem;
  background: var(--bg-raised);
}
@media (max-width: 62rem) {
  .reading:not(.split) {
    width: 90%;
  }
  .reading.split {
    display: block;
  }
  .reading {
    padding: 1rem 5vw 2rem;
  }
}
</style>
