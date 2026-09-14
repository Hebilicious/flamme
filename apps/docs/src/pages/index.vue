<script setup lang="ts">
/**
 * The landing page, `src/pages/index.vue`, at `/`.
 *
 * Its document is the colocated `index.gql`, and the document does the one thing the URL cannot: the
 * page it renders is the content's `index` page, named as a literal in the query. The route has no
 * parameter, so there is nothing to coerce and no loader variable to bind.
 *
 * The body is the same `PageArticle` every other page renders, through the same `ArticleBody`
 * fragment: the landing page is not a special case in the content model, it is the page whose slug is
 * `index`.
 */
import { usePageQuery } from '@flamme/router/auto';
import { computed } from 'vue';
import type { Home$result } from '$flamme';

import PageArticle from '../components/PageArticle.vue';

const { data } = usePageQuery<Home$result>();

const page = computed(() => data.value?.page ?? null);
</script>

<template>
  <PageArticle v-if="page" :page="page" />
  <p v-else class="missing" data-testid="home-missing">The landing page is missing from the content.</p>
</template>

<style scoped>
.missing {
  color: var(--danger);
}
</style>
