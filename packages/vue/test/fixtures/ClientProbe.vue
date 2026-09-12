<script setup lang="ts">
import { useFlamme } from '../../src/index.js';

/**
 * Renders through the injected client, so the test can prove `useFlamme()` resolved the same
 * instance the app was given (and that `$flamme` is the same object).
 */
const client = useFlamme();
defineExpose({ client });
</script>

<template>
  <span data-testid="probe">{{ client.config.cachePolicy }}</span>
</template>
