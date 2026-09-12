<script setup lang="ts">
import { computed } from 'vue';

import { useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';
import type { SpriteInfo$key } from '../fakes/artifacts.js';
import TypeHandoffChild from './TypeHandoffChild.vue';

/**
 * The parent half of the §8.4/§8.9 handoff proof. `species` is the field's union: the loaded branch
 * *and* its loading frame. Both carry ` $fragments`, so both are assignable to the child's `$key`
 * prop with no `as` and no `!`; a raw unmasked payload is rejected (the `@ts-expect-error` below).
 */
const props = defineProps<{ id: number }>();

const { data } = useQuery(Info, () => ({ id: props.id }));

const species = computed(() => data.value?.species ?? null);
defineExpose({ species });

// @ts-expect-error a raw payload has no ` $fragments` marker, so it is not a fragment `$key`
const rejected: SpriteInfo$key | null = { id: 1, name: 'Bulbasaur', sprites: { front: '/x.png' } };
void rejected;
</script>

<template>
  <TypeHandoffChild :species="species" />
</template>
