<script setup lang="ts">
import { version } from '@houdini-vue/core';
import { useStore } from '@houdini-vue/vue';
import { createStore } from '@houdini-vue/runtime';
import { ref } from 'vue';

import { formatCount } from './counter.js';

const count = ref(1);
const store = useStore(createStore('pokedex'));
</script>

<template>
  <main>
    <h1>Pokedex</h1>
    <p>{{ formatCount(count) }}</p>
    <p>Store: {{ store.name }}</p>
    <p>Cached keys: {{ store.keys.value.length }}</p>
    <footer>core v{{ version }}</footer>
  </main>
</template>
