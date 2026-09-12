<script setup lang="ts">
import { useHoudini } from '../../src/index.js';

// Deliberately called with no provider installed: the composable must throw a loud error instead of
// returning `undefined` (§8.8). The test asserts on the thrown message.
const client = useHoudini();
defineExpose({ client });
</script>

<template>
  <span data-testid="probe">{{ client.config.cachePolicy }}</span>
</template>
