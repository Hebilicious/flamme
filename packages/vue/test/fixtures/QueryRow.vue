<script setup lang="ts">
import { useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';

/** A one-line query consumer, so a test can mount N of them and watch the subscription count. */
const props = defineProps<{ id: number }>();

const handle = useQuery(Info, () => ({ id: props.id }));

defineExpose({ handle });
</script>

<template>
  <span data-testid="id">{{ props.id }}</span>
</template>
