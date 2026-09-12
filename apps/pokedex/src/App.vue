<script setup lang="ts">
import { ref } from 'vue';

import { formatCount } from './counter.js';

/**
 * Scaffolding placeholder shell: the Pokédex UI, the runtime client and the
 * generated artifacts land with the Pokedex slice. It imports only `vue` and its
 * own module so the shell keeps building while the client packages are
 * implemented.
 */
const count = ref(1);
</script>

<template>
  <main>
    <h1>Pokedex</h1>
    <p data-testid="count">{{ formatCount(count) }}</p>
    <button type="button" data-testid="increment" @click="count += 1">catch one more</button>
    <footer>Placeholder shell: the real Pokédex UI lands in a later slice.</footer>
  </main>
</template>
