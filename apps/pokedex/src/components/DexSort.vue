<script setup vapor lang="ts">
import { computed, shallowRef } from 'vue';
import { changeOrder, defaultOrder, sortColumns, type SortTerm } from '../dex-query.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';

const props = defineProps<{ readonly order: readonly SortTerm[] }>();
const emit = defineEmits<{ readonly apply: [order: readonly SortTerm[]]; readonly close: [] }>();
const draft = shallowRef(
  props.order.length === 1 && props.order[0]?.key === 'id' && !props.order[0].desc
    ? []
    : props.order,
);
const available = computed(() =>
  sortColumns.filter((column) => !draft.value.some(({ key }) => key === column.key)),
);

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
  <InstrumentSheet title="Sort National Dex" @close="emit('close')">
    <ol class="priority">
      <li v-for="(term, index) in draft" :key="term.key">
        <span>{{ index + 1 }}</span>
        <strong>{{ sortColumns.find((column) => column.key === term.key)?.label }}</strong>
        <button type="button" class="key" @click="draft = changeOrder(draft, term.key, true)">
          <InstrumentIcon :name="term.desc ? 'arrow-down' : 'arrow-up'" :size="16" />{{
            term.desc ? 'Desc' : 'Asc'
          }}
        </button>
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
          @click="draft = draft.filter((item) => item.key !== term.key)"
        >
          <InstrumentIcon name="close" :size="18" />
        </button>
      </li>
    </ol>
    <p v-if="!draft.length">National number, ascending</p>
    <p v-if="available.length" class="legend">Add sort key</p>
    <div class="add">
      <button
        v-for="column in available"
        :key="column.key"
        type="button"
        class="key"
        @click="draft = changeOrder(draft, column.key, true)"
      >
        {{ column.label }}
      </button>
    </div>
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
  display: flex;
  align-items: center;
  padding-block: 0.25rem;
  border-bottom: 1px solid var(--divider);
}
.priority strong {
  flex: 1;
  margin-left: 0.5rem;
}
.priority span {
  font: 500 0.8125rem var(--digits);
  color: var(--muted);
}
.priority button:disabled {
  opacity: 0.35;
}
.add {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
@media (max-width: 23rem) {
  .priority .key {
    padding-inline: 0.25rem;
    gap: 0.125rem;
  }
}
</style>
