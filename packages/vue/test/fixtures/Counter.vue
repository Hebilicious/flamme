<script setup lang="ts">
import { computed, ref } from 'vue';

/**
 * Fixture SFC used by the `@houdini-vue/vue` test suite to prove that `.vue`
 * component tests run: props render, prop updates re-render, and local
 * reactive state re-renders.
 *
 * The displayed count is derived (`props.start` + local `delta`), so changing
 * the prop re-runs the computed. That is the reactivity contract under test; a
 * plain `ref(props.start)` would intentionally not track later prop changes.
 */
const props = defineProps<{
  /** Text rendered inside the heading. */
  label: string;
  /** Starting value of the counter. */
  start: number;
}>();

const delta = ref(0);
const count = computed(() => props.start + delta.value);

function increment(): void {
  delta.value += 1;
}
</script>

<template>
  <div class="counter">
    <h1 data-testid="label">{{ props.label }}</h1>
    <span data-testid="count">{{ count }}</span>
    <button type="button" data-testid="increment" @click="increment">increment</button>
  </div>
</template>
