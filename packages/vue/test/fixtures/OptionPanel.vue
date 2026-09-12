<script setup lang="ts">
import { useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';

/**
 * Drives `useQuery`'s `enabled` option and a variables getter that may resolve to `null`. A null
 * result means "no variables yet": the runtime reads it as `{}` and still knows nothing is paused.
 */
const props = defineProps<{
  variables: { id: number } | null;
  enabled: boolean;
}>();

const handle = useQuery(
  Info,
  () => props.variables as { id: number },
  { enabled: () => props.enabled },
);

defineExpose({ handle });
</script>

<template>
  <span data-testid="option-variables">{{ JSON.stringify(handle.variables.value) }}</span>
</template>
