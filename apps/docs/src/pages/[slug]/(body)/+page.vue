<script setup lang="ts">
/**
 * The page's prose, as a route group: `src/pages/[slug]/(body)/+page.vue`.
 *
 * `(body)` contributes no URL segment, so this component renders inside `[slug].vue` at the
 * `<RouterView />` the page puts where the body goes. Its document is the colocated `+page.gql`
 * (`DocBody`), compiled like any page document: `$slug: String!` is coerced from the URL's `slug`
 * segment by name, and the request is issued during the navigation by the group record's own loader.
 *
 * What it renders is `PageArticle`, the same component the landing page uses, over the same
 * `ArticleBody` fragment. The group's document is what makes that possible without the page and the
 * landing page sharing a query: both spread `...ArticleBody`, and the fragment is the contract.
 *
 * Its own `<RouterView />` renders the `(proofs)` group, which is nested inside this section: the
 * page has one `<RouterView />` per level, so the proofs panel is a section of the body section
 * rather than a sibling record that could never match.
 */
import { usePageQuery } from '@flamme/router/auto';
import { computed } from 'vue';
import { RouterView } from 'vue-router';
import type { DocBody$result } from '$flamme';

import PageArticle from '../../../components/PageArticle.vue';

const { data } = usePageQuery<DocBody$result>();

const page = computed(() => data.value?.page ?? null);
</script>

<template>
  <PageArticle v-if="page" :page="page" />
  <RouterView />
</template>
