<script setup lang="ts">
import QueryRow from './QueryRow.vue';

/** Hosts N query rows under one app, so a teardown test has one plugin install to dispose. */
const props = defineProps<{ count: number }>();
</script>

<template>
  <QueryRow v-for="index in props.count" :key="index" :id="index" />
</template>
