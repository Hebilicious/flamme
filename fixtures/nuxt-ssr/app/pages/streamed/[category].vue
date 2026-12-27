<script setup vapor lang="ts">
/**
 * Streaming SSR `@stream` page: renders the `initialCount: 1` item during SSR while remaining
 * list items stream in post-hydration `<script>` chunks before `</body>`.
 */
import { computed } from 'vue';
import { useDeferred } from '@flamme-graphql/vue';

import StreamedCategoryPage from './[category].page.gql';

const query = usePageQuery(StreamedCategoryPage);
const { data } = query;
const items = useDeferred(query, 'items');
const products = computed(() =>
  (data.value?.products ?? []).filter(
    (entry): entry is NonNullable<typeof entry> => entry !== undefined,
  ),
);
</script>

<template>
  <section data-test="streamed-category">
    <ul data-test="streamed-list">
      <li v-for="item in products" :key="item.id" :data-test="`stream-item-${item.id}`">
        {{ item.name }}
      </li>
    </ul>
    <p v-if="items.pending.value" data-test="stream-pending">Loading more items...</p>
    <p v-else data-test="stream-done">All items loaded</p>
  </section>
</template>
