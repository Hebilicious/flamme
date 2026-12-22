<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { computePartyTypeCoverage } from '../../shared/type-chart.js';
import { loadedSpeciesList } from '../dex-types.js';
import SpeciesList from '../pages/dex/+page.gql';
import SpeciesListPicker from './SpeciesListPicker.vue';
import InstrumentSheet from './InstrumentSheet.vue';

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
        oldQuad: old.quadWeakCount,
        quad: row.quadWeakCount,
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
      :choice="choice"
      @choose="choice = $event"
      @reset="choice = null"
    />
    <template #actions>
      <section v-if="selected" class="coverage-preview" aria-live="polite">
        <strong>{{ selected.name }} · Weak members</strong>
        <p v-if="!preview.length">No change in weaknesses</p>
        <div v-else class="type-line">
          <span v-for="row in preview" :key="row.type"
            >{{ row.type }} {{ row.from }} → {{ row.to
            }}<b v-if="row.oldQuad !== row.quad"> (4× {{ row.oldQuad }} → {{ row.quad }})</b></span
          >
        </div>
      </section>
      <p v-else class="tool-note">Coverage preview</p>
      <button
        class="key primary confirm"
        type="button"
        :disabled="!selected"
        @click="selected && emit('select', selected.id)"
      >
        {{ replacing ? 'Replace' : 'Add to party' }}
      </button>
    </template>
  </InstrumentSheet>
</template>
<style scoped>
.species-picker :deep(.sheet-body) {
  height: min(37.5rem, 86dvh);
}
.species-picker :deep(.sheet-content) {
  scrollbar-gutter: stable;
}
.species-picker :deep(.sheet-actions:has(.confirm)) {
  height: 6rem;
}
.confirm {
  flex: none;
  max-width: 38%;
}
.coverage-preview {
  max-height: 100%;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  overflow: auto;
  font-size: 0.8125rem;
}
.coverage-preview .type-line {
  margin-top: 6px;
}
.coverage-preview span {
  padding: 3px 5px;
  background: var(--inset);
  border-radius: 3px;
}
</style>
