<script setup lang="ts">
import { useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';

/** A query whose artifact is called with no variables at all: the handle reports `variables: null`. */
const handle = useQuery(Info);

defineExpose({ handle });
</script>

<template>
  <span data-testid="no-variables">{{ String(handle.variables.value) }}</span>
</template>
