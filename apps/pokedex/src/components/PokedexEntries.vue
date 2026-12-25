<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import type { InfoSpecies } from '../species-types.js';
import GameBadges from './GameBadges.vue';

const props = defineProps<{ readonly entries: InfoSpecies['flavorEntries'] }>();
const emit = defineEmits<{ collapse: [] }>();
const previewSize = 6;
const expanded = ref(false);
const visible = computed(() =>
  expanded.value ? props.entries : props.entries.slice(0, previewSize),
);
function toggle() {
  expanded.value = !expanded.value;
  if (!expanded.value) emit('collapse');
}
</script>

<template>
  <section class="chapter archive" aria-labelledby="entries-title">
    <header class="chapter-head">
      <h2 id="entries-title">Pokédex Entries</h2>
      <small>{{ visible.length }} of {{ entries.length }}</small>
    </header>
    <dl id="entry-list">
      <div v-for="entry in visible" :key="entry.version">
        <dt><GameBadges :version="entry.version" /></dt>
        <dd>{{ entry.text }}</dd>
      </div>
    </dl>
    <button
      v-if="entries.length > previewSize"
      type="button"
      class="key"
      aria-controls="entry-list"
      :aria-expanded="expanded"
      @click="toggle"
    >
      {{ expanded ? 'Show fewer entries' : 'Show all ' + entries.length + ' entries' }}
    </button>
  </section>
</template>

<style scoped>
.archive {
  container: archive / inline-size;
}
dl > div {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: var(--s8);
  border-block-start: 1px solid var(--divider);
  padding-block: var(--s5);
}
dd {
  max-width: 65ch;
  font: 1rem/1.6 var(--body);
  text-wrap: pretty;
}
.archive button {
  display: flex;
  margin-inline: auto;
}
@container archive (max-width: 42rem) {
  dl > div {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s2);
    padding-block: var(--s4);
  }
}
</style>
