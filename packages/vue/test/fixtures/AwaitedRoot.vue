<script setup lang="ts">
/**
 * The page shell: an async `setup` (the awaited query) resolves during the server render and
 * suspends the client's first render, so both sides go through the same boundary.
 */
import { Suspense } from 'vue';

import AwaitedPage from './AwaitedPage.vue';

const props = defineProps<{ id: number }>();
</script>

<template>
  <Suspense>
    <AwaitedPage :id="props.id" />
  </Suspense>
</template>
