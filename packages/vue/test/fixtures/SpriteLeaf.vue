<script setup lang="ts">
import { useFragment } from '../../src/index.js';
import { SpriteInfo } from '../fakes/artifacts.js';
import type { SpriteInfo$key } from '../fakes/artifacts.js';

/** The nested fragment component: it reads the fragment the grandparent spread, one level down. */
const props = defineProps<{ sprite: SpriteInfo$key | null }>();

const { data, pending } = useFragment(() => props.sprite, SpriteInfo);

defineExpose({ snapshot: () => data.value, isPending: () => pending.value });
</script>

<template>
  <span data-testid="sprite">
    <span data-testid="front">{{ data?.sprites?.front ?? '-' }}</span>
    <span data-testid="sprite-pending">{{ String(pending) }}</span>
  </span>
</template>
