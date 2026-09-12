<script setup lang="ts">
import { computed } from 'vue';

import { isPending, useFragment } from '../../src/index.js';
import { SpriteInfo } from '../fakes/artifacts.js';
import type { SpriteInfo$key } from '../fakes/artifacts.js';

/**
 * The child half of the §8.4 handoff proof: the prop is the generated `$key` alias (a plain object
 * shape, so `@vue/compiler-sfc` resolves it), and the fragment's own fields are read with `isPending`
 * narrowing the leaf union.
 */
const props = defineProps<{ species: SpriteInfo$key | null }>();

const { data, pending } = useFragment(() => props.species, SpriteInfo);

const front = computed(() => {
  const sprites = data.value?.sprites;
  if (sprites === undefined) {
    return null;
  }
  // `isPending` is a real predicate: the false branch is `string`, with no cast and no `!`
  return isPending(sprites.front) ? null : sprites.front;
});

defineExpose({ data, front, pending });
</script>

<template>
  <span v-if="pending || front === null" data-testid="sprite">-</span>
  <img v-else data-testid="sprite" :src="front" :alt="`${data?.name ?? ''} sprite`" />
</template>
