<script setup lang="ts">
import { onBeforeUpdate } from 'vue';

import { useFragment } from '../../src/index.js';
import { LocalizedName } from '../fakes/bound.js';
import type { LocalizedName$key } from '../fakes/bound.js';

/**
 * Reads `LocalizedName` through whatever reference its parent hands it, and counts its own
 * re-renders, so a test can prove a write under one binding does not re-render the other.
 */
const props = defineProps<{ name: LocalizedName$key | null | undefined }>();

const { data } = useFragment(() => props.name, LocalizedName);

let updates = 0;
onBeforeUpdate(() => {
  updates += 1;
});

defineExpose({ updates: () => updates, snapshot: () => data.value });
</script>

<template>
  <span data-testid="bound-name">{{
    data && typeof data.name === 'string' ? data.name : '-'
  }}</span>
</template>
