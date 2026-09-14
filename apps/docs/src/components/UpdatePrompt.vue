<script setup lang="ts">
/**
 * The update prompt: the page's half of the service worker's update path.
 *
 * `src/sw.ts` sets `updateReady` when a new build's worker has installed and is waiting. Nothing
 * happens until the reader presses the button, which posts `SKIP_WAITING`; the `controllerchange`
 * that follows reloads the page once. That is the whole point of an explicit cache version: a reader
 * is never moved onto a half-loaded worker mid-sentence.
 *
 * The banner renders nothing until a mount has happened (`onMounted`), so the prerendered HTML and the
 * first client render agree.
 */
import { onMounted, ref } from 'vue';

import { applyUpdate, updateReady } from '../sw.js';

const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
</script>

<template>
  <div v-if="mounted && updateReady" class="update" role="status" data-testid="update-prompt">
    <span>A new version of this site is ready.</span>
    <button type="button" @click="applyUpdate()">Reload</button>
  </div>
</template>

<style scoped>
.update {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  justify-content: center;
  padding: 0.5rem 1rem;
  background: var(--accent-soft);
  border-bottom: 1px solid var(--accent);
  font-size: 0.9rem;
}
.update button {
  font: inherit;
  padding: 0.15rem 0.6rem;
  border: 1px solid var(--accent);
  background: var(--bg-raised);
  color: inherit;
  cursor: pointer;
}
</style>
