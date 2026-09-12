<script setup lang="ts">
import { useHoudini } from '../../src/index.js';

/**
 * Renders through the injected client, so the test can prove `useHoudini()` resolved the same
 * instance the app was given (and that `$houdiniVue` is the same object).
 */
const client = useHoudini();
defineExpose({ client });
</script>

<template>
  <span data-testid="probe">{{ client.config.cachePolicy }}</span>
</template>
