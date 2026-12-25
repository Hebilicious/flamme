<script setup vapor lang="ts">
import { computed, shallowRef } from 'vue';
import {
  changeOrder,
  defaultOrder,
  sortColumns,
  type SortKey,
  type SortTerm,
} from '../dex-query.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

const props = defineProps<{ readonly order: readonly SortTerm[] }>();
const emit = defineEmits<{ readonly apply: [order: readonly SortTerm[]]; readonly close: [] }>();
const directions = [
  { value: 'asc', label: 'Asc', meta: 'Low → high', icon: 'arrow-up' },
  { value: 'desc', label: 'Desc', meta: 'High → low', icon: 'arrow-down' },
] as const;
const draft = shallowRef(
  props.order.length === 1 && props.order[0]?.key === 'id' && !props.order[0].desc
    ? []
    : props.order,
);
const selected = computed(() => draft.value.map(({ key }) => key));

function toggleKey(key: SortKey): void {
  draft.value = selected.value.includes(key)
    ? draft.value.filter((term) => term.key !== key)
    : changeOrder(draft.value, key, true);
}

function setDirection(term: SortTerm, direction: string | number): void {
  if (term.desc !== (direction === 'desc')) draft.value = changeOrder(draft.value, term.key, true);
}

function move(index: number, delta: number): void {
  const item = draft.value[index];
  if (!item) return;
  const next = draft.value.slice();
  next.splice(index, 1);
  next.splice(index + delta, 0, item);
  draft.value = next;
}
</script>

<template>
  <InstrumentSheet class="sort-sheet" title="Sort National Dex" @close="emit('close')">
    <div class="add" role="group" aria-label="Sort keys">
      <button
        v-for="column in sortColumns"
        :key="column.key"
        type="button"
        class="key"
        :aria-pressed="selected.includes(column.key)"
        @click="toggleKey(column.key)"
      >
        {{ column.label }}
      </button>
    </div>
    <p class="legend">{{ draft.length ? 'Priority' : 'Default · # ↑' }}</p>
    <ol class="priority">
      <li v-for="(term, index) in draft" :key="term.key">
        <span>{{ index + 1 }}</span>
        <strong>{{ sortColumns.find((column) => column.key === term.key)?.label }}</strong>
        <DexSelect
          :aria-label="`Direction for ${term.key}`"
          :model-value="term.desc ? 'desc' : 'asc'"
          :options="directions"
          @update:model-value="setDirection(term, $event)"
        />
        <button
          type="button"
          class="icon-key"
          title="Move up"
          aria-label="Move up"
          :disabled="index === 0"
          @click="move(index, -1)"
        >
          <InstrumentIcon name="arrow-up" :size="18" />
        </button>
        <button
          type="button"
          class="icon-key"
          title="Move down"
          aria-label="Move down"
          :disabled="index === draft.length - 1"
          @click="move(index, 1)"
        >
          <InstrumentIcon name="arrow-down" :size="18" />
        </button>
        <button
          type="button"
          class="icon-key"
          title="Remove"
          aria-label="Remove"
          @click="toggleKey(term.key)"
        >
          <InstrumentIcon name="close" :size="18" />
        </button>
      </li>
    </ol>
    <template #actions>
      <button type="button" class="key" @click="draft = []">Reset</button>
      <button
        type="button"
        class="key primary"
        @click="emit('apply', draft.length ? draft : defaultOrder)"
      >
        Apply sort
      </button>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.priority {
  margin: 0;
  padding: 0;
  list-style: none;
}
.priority li {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr) 7rem repeat(3, var(--hit));
  align-items: center;
  padding-block: 0.25rem;
  border-bottom: 1px solid var(--divider);
}
.priority strong {
  font: 600 0.9375rem/1.25 var(--body);
}
.priority span {
  font: 500 0.8125rem var(--digits);
  color: var(--muted);
}
.priority button:disabled {
  opacity: 0.35;
}
.sort-sheet :deep(.sheet-body) {
  height: min(26rem, 80dvh);
}
.sort-sheet :deep(.sheet-content) {
  scrollbar-gutter: stable;
}
.legend {
  margin: 1rem 0 0.5rem;
  color: var(--muted);
}
.add {
  display: grid;
  gap: 0.375rem;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.add button {
  padding-inline: 0.25rem;
}
@media (max-width: 23rem) {
  .sort-sheet :deep(.sheet-content) {
    padding-inline: 0.5rem;
  }
  .priority li {
    grid-template-columns: 1rem minmax(0, 1fr) 6rem repeat(3, var(--hit));
  }
  .priority :deep(.trigger) {
    padding-inline: 0.25rem;
    gap: 0.25rem;
  }
}
</style>
