<script setup vapor lang="ts">
import { ref, type Ref } from 'vue';

import { useVirtualWindow } from '../../../src/use-virtual-window.js';

const props = defineProps<{
  readonly count: Ref<number>;
  readonly rowHeight: number;
  readonly overscan: number;
  readonly fallbackHeight: number;
  readonly register: (win: ReturnType<typeof useVirtualWindow>) => void;
}>();

const container = ref<HTMLElement | null>(null);
const virtual = useVirtualWindow({
  container,
  count: props.count,
  rowHeight: props.rowHeight,
  overscan: props.overscan,
  fallbackHeight: props.fallbackHeight,
});
props.register(virtual);
</script>

<template>
  <div ref="container" style="overflow-y: auto">
    <ul :style="{ height: `${String(virtual.totalHeight.value)}px` }">
      <li v-for="index in virtual.indexes.value" :key="index" :data-index="index">{{ index }}</li>
    </ul>
  </div>
</template>
