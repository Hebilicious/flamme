<script setup lang="ts">
import { computed } from 'vue';

import { isPending, useFragment } from '../../src/index.js';
import { SpriteInfo } from '../fakes/artifacts.js';
import { SpriteInfoProp } from '../fakes/props.js';

/**
 * The child half of the runtime-prop handoff proof (§8.9): `defineProps(SpriteInfoProp)` is a
 * *runtime* declaration, so the generated `validator` runs in the browser, which
 * `defineProps<{ species: SpriteInfo$key }>()` can never do (the SFC compiler erases the type
 * argument without evaluating it). `type: Object as PropType<SpriteInfo$key>` keeps the same
 * vue-tsc checking the type-only form had.
 */
const props = defineProps(SpriteInfoProp);

const { data, pending } = useFragment(() => props.species, SpriteInfo);

const front = computed(() => {
  const sprites = data.value?.sprites;
  if (sprites === undefined) {
    return null;
  }
  // `isPending` is a real predicate: the false branch is `string`, with no cast and no `!`
  return isPending(sprites.front) ? null : sprites.front;
});

defineExpose({ front, pending });
</script>

<template>
  <span v-if="pending || front === null" data-testid="sprite">-</span>
  <img v-else data-testid="sprite" :src="front" :alt="`${data?.name ?? ''} sprite`" />
</template>
