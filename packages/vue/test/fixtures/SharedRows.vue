<script setup lang="ts">
import QueryRow from './QueryRow.vue';

/** Two components asking for the same document and variables: they must share one store (§8.3). */
const props = defineProps<{ showFirst: boolean }>();
</script>

<template>
  <QueryRow v-if="props.showFirst" :id="1" />
  <QueryRow :id="1" />
</template>
