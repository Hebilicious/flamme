<script setup lang="ts">
import { useSubscription } from '../../src/index.js';
import { SpeciesFavoriteToggled } from '../fakes/artifacts.js';

/** The §8.6 subscription consumer: the live favourite plus the transport's connection state. */
const props = defineProps<{ id: number }>();

const handle = useSubscription(SpeciesFavoriteToggled, () => ({ id: props.id }));

defineExpose({ handle });
</script>

<template>
  <span data-testid="live">{{
    String(handle.data.value?.speciesFavoriteToggled.favorite ?? '-')
  }}</span>
  <span data-testid="connected">{{ String(handle.connected.value) }}</span>
</template>
