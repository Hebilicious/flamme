<script setup lang="ts">
import { useMutation } from '../../src/index.js';
import { ToggleFavorite } from '../fakes/artifacts.js';

/**
 * The §8.5 favourite button: the mutation handle drives the disabled state, and the optimistic value
 * flips the star before the network answers. `toggle` swallows the rejection because the handle's
 * `errors`/`data` are the UI's error surface (§12.3).
 */
const handle = useMutation(ToggleFavorite);

async function toggle(): Promise<void> {
  try {
    await handle.mutate({
      variables: { id: 1 },
      optimistic: { toggleFavorite: { id: 1, favorite: true } },
    });
  } catch {
    // surfaced through `errors`, not through the click handler
  }
}

defineExpose({ handle, toggle });
</script>

<template>
  <button
    type="button"
    data-testid="favorite"
    :disabled="handle.pending.value"
    :data-pending="String(handle.pending.value)"
    :data-favorite="String(handle.data.value?.toggleFavorite.favorite ?? false)"
    @click="toggle"
  >
    ★
  </button>
</template>
