<script setup vapor lang="ts">
/**
 * The root layout: the site chrome the routed page renders inside.
 *
 * Its document is the colocated `+layout.gql`, which `flamme.config.ts` gives to the **cms** client.
 * The route generator turns it into this record's loader, so a navigation runs it as part of the
 * chain; the component then reads the same document through this barrel's `useQuery`, which finds the
 * payload in the cms cache the loader just wrote (and issues nothing). The import is the whole client
 * binding: `useQuery` comes from `$flamme/cms` and so does the artifact, so no call site here names a
 * client, a cache or an endpoint.
 */
import { RouterView } from 'vue-router/experimental/vapor';

import { Chrome, useQuery } from '$flamme/cms';

const { data } = useQuery(Chrome);
</script>

<template>
  <header class="site-header">
    <h1 data-testid="site-title">{{ data?.page?.title ?? 'Storefront' }}</h1>
    <p v-if="data?.page" data-testid="site-intro" class="intro">{{ data.page.intro }}</p>
  </header>
  <main class="site-main">
    <RouterView />
  </main>
</template>

<style scoped>
.site-header {
  border-bottom: 1px solid #d8d8d8;
  padding: 1rem 1.5rem;
}
h1 {
  margin: 0;
  font-size: 1.4rem;
}
.intro {
  margin: 0.25rem 0 0;
  color: #555;
}
.site-main {
  padding: 1rem 1.5rem;
}
</style>
