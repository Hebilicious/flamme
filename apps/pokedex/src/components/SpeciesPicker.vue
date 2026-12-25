<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { computePartyTypeCoverage } from '../../shared/type-chart.js';
import { loadedSpeciesList } from '../dex-types.js';
import SpeciesList from '../pages/dex/+page.gql';
import SpeciesListPicker from './SpeciesListPicker.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import TypeEmblem from './TypeEmblem.vue';

const props = defineProps<{
  readonly ids: readonly number[];
  readonly index: number;
}>();
const emit = defineEmits<{ select: [id: number]; close: [] }>();
const { data, errors, refetch } = useQuery(SpeciesList);
const species = computed(() => loadedSpeciesList(data.value)?.speciesList);
const choice = ref<number | null>(null);
const replacing = computed(() => props.index < props.ids.length);
const selected = computed(() => species.value?.find((s) => s.id === choice.value));
const preview = computed(() => {
  const candidate = selected.value;
  if (!candidate) return [];
  const types = props.ids.map((id) => species.value?.find((s) => s.id === id)?.types ?? []);
  const before = computePartyTypeCoverage(types);
  types.splice(props.index, 1, candidate.types);
  return computePartyTypeCoverage(types).flatMap((row, i) => {
    const old = before[i]!;
    if (row.weakCount === old.weakCount && row.quadWeakCount === old.quadWeakCount) return [];
    return [
      {
        type: row.attackType,
        from: old.weakCount,
        to: row.weakCount,
        quad: row.quadWeakCount - old.quadWeakCount,
      },
    ];
  });
});
</script>

<template>
  <InstrumentSheet
    class="species-picker"
    :title="replacing ? 'Replace a member' : 'Add a member'"
    @close="emit('close')"
  >
    <div v-if="!species && errors?.length" class="tool-empty">
      Roster unavailable.<button class="key" type="button" @click="refetch()">Retry</button>
    </div>
    <p v-else-if="!species" class="tool-empty">Loading species…</p>
    <SpeciesListPicker
      v-else
      :species="species"
      :ids="ids"
      :replacing="replacing"
      @choose="emit('select', $event)"
      @highlight="choice = $event"
    />
    <template #actions>
      <section class="coverage-preview" aria-live="polite" aria-atomic="true">
        <header>
          <strong>Team weakness impact</strong>
          <span v-if="selected">
            <img
              class="sprite-icon"
              :src="'/sprites/' + selected.id + '.png'"
              width="32"
              height="32"
              alt=""
            />
            {{ selected.name }}
          </span>
        </header>
        <p v-if="!selected">Highlight a Pokémon to preview changes.</p>
        <p v-else-if="!preview.length">No change in team weaknesses</p>
        <div v-else :key="selected.id" class="changes">
          <span
            v-for="row in preview"
            :key="row.type"
            :data-type="row.type"
            :class="{ relief: row.to < row.from || row.quad < 0 }"
          >
            <TypeEmblem :type="row.type" :size="17" />{{ row.type }}
            <b>
              <template v-if="row.to !== row.from">{{ row.to > row.from ? '+1' : '−1' }}</template>
              <template v-else>{{ row.quad > 0 ? '↑' : '↓' }}</template>
              <template v-if="row.quad"> 4×</template>
            </b>
            <span class="visually-hidden"
              >Members weak to {{ row.type }} change from {{ row.from }} to {{ row.to
              }}<template v-if="row.quad"
                >, with 4× weaknesses {{ row.quad > 0 ? 'increasing' : 'decreasing' }}</template
              >.</span
            >
          </span>
        </div>
      </section>
    </template>
  </InstrumentSheet>
</template>
<style scoped>
.species-picker :deep(.sheet-body) {
  height: min(37.5rem, 86dvh);
}
.species-picker :deep(.sheet-content) {
  display: flex;
  flex-direction: column;
  flex: 1;
  padding: 0 10px;
}
.species-picker :deep(.sheet-actions) {
  height: 6rem;
  padding: 4px 12px 6px;
  background: linear-gradient(105deg, var(--glass-face, var(--panel)), transparent), var(--inset);
  flex: none;
}
.species-picker[open] {
  animation: none;
}
.coverage-preview {
  width: 100%;
  height: 100%;
  display: grid;
  grid-template-rows: 30px minmax(0, 1fr);
  gap: 3px;
  font-size: 0.8125rem;
}
.coverage-preview header,
.coverage-preview header span,
.changes,
.changes > span {
  display: flex;
  align-items: center;
  gap: 5px;
}
.coverage-preview header {
  justify-content: space-between;
  font: 700 1rem/1.1 var(--display);
}
.coverage-preview header span {
  color: var(--muted);
  font: 600 0.8125rem var(--body);
}
.coverage-preview p {
  margin: 0;
  color: var(--muted);
}
.changes {
  flex-wrap: wrap;
  align-content: safe center;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  gap: 3px 6px;
}
.changes > span {
  border-radius: 9px;
  padding: 2px 3px 2px 6px;
  background: color-mix(in srgb, var(--type-color) 22%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--type-fg) 45%, var(--panel));
  font-weight: 600;
  text-transform: capitalize;
}
.changes svg {
  color: var(--type-fg);
}
.changes b {
  background: var(--damage-weak);
  color: var(--on-damage);
  font: 600 0.75rem/1.5 var(--digits);
  padding-inline: 5px;
  border-radius: 6px;
}
.changes .relief b {
  background: var(--damage-resist);
}
@media (max-width: 25rem) {
  .coverage-preview header {
    font-size: 0.875rem;
  }
  .changes > span {
    font-size: 0.75rem;
    gap: 3px;
  }
}
</style>
