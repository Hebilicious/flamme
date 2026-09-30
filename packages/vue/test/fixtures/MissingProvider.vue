<script setup lang="ts">
import { useFlamme } from '../../src/index.js';

const client = useFlamme();
defineExpose({ client });
</script>

<template>
  <span data-testid="probe">{{ client.config.cachePolicy }}</span>
</template>
