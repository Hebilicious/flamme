<script setup lang="ts">
/**
 * The single error surface (spec §12.3). It renders the fixture's `errors[].message` verbatim, so
 * `No Pokémon found with id 152` needs no client-side special case.
 */
import type { GraphQLResponseError } from '@flamme/runtime';

import Display from './Display.vue';
import Panel from './Panel.vue';

defineProps<{
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly retry?: () => void;
}>();
</script>

<template>
  <Panel side="left" id="error" title="Error" data-testid="error-panel">
    <Display message="Something went wrong." />
    <ul class="error-list">
      <li v-for="(error, index) in errors ?? []" :key="index">{{ error.message }}</li>
    </ul>
    <button v-if="retry" type="button" class="retry" data-testid="error-retry" @click="retry()">
      retry
    </button>
  </Panel>
</template>

<style scoped>
.error-list {
  margin: 0.4rem 0 0;
  padding: 0.4rem 0.5rem 0.4rem 1.6rem;
  border: inset var(--lcd-border) 3px;
  border-radius: 3px;
  background: rgb(255 255 255 / 45%);
  font-family: var(--readout);
  font-size: 1.25rem;
}
.retry {
  align-self: flex-start;
  margin-top: 0.5rem;
  padding: 0.15rem 0.9rem;
  border: 3px solid var(--outline);
  border-radius: 3px;
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1.2rem;
  cursor: pointer;
}
/* The retry slab follows the app's one interaction language. */
.retry:hover {
  background: var(--ink-soft);
  border-color: var(--shell-light);
}
.retry:active {
  background: var(--shell-deep);
  transform: translateY(1px);
}
</style>
