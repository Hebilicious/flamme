<script setup vapor lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { formatDexNumber, matchesDexSearch } from '../../shared/dex-search.js';
import { computePartyTypeCoverage } from '../../shared/type-chart.js';
import PartyRoster from '../documents/PartyRoster.gql';
import { inFavorites } from '../favorite-machine.js';
import { useFavoriteWrite } from '../favorite-write.js';
import { recordLocalRead } from '../telemetry.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly ids: readonly number[];
  readonly index: number;
  readonly party?: boolean;
}>();
const emit = defineEmits<{ select: [id: number]; close: [] }>();
const { data, errors, refetch } = useQuery(PartyRoster);
const favorite = useFavoriteWrite();
const search = ref('');
const favorites = ref(false);
const choice = ref<number | null>(null);
const page = ref(0);
const size = 12;
const replacing = computed(() => props.index < props.ids.length);
const results = computed(() =>
  (data.value?.speciesList ?? []).filter(
    (s) => (!favorites.value || inFavorites(s.id)) && matchesDexSearch(s, search.value),
  ),
);
const visible = computed(() => results.value.slice(page.value * size, (page.value + 1) * size));
watch([search, favorites], () => {
  page.value = 0;
  choice.value = null;
  if (data.value?.speciesList) recordLocalRead();
});
const selected = computed(() => visible.value.find((s) => s.id === choice.value));
const preview = computed(() => {
  const candidate = selected.value;
  if (!candidate || !props.party) return [];
  const types = props.ids.map(
    (id) => data.value?.speciesList?.find((s) => s.id === id)?.types ?? [],
  );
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
function pick(id: number) {
  if (props.party) choice.value = id;
  else emit('select', id);
}
</script>

<template>
  <InstrumentSheet
    class="species-picker"
    :title="replacing ? 'Replace a member' : 'Add a member'"
    @close="emit('close')"
  >
    <div class="picker">
      <label class="field"
        ><InstrumentIcon name="search" :size="18" /><input
          v-model="search"
          type="search"
          autofocus
          aria-label="Search species"
          placeholder="Name or number"
      /></label>
      <button type="button" class="key" :aria-pressed="favorites" @click="favorites = !favorites">
        Favorites
      </button>
    </div>
    <div v-if="!data?.speciesList && errors?.length" class="tool-empty">
      Roster unavailable.<button class="key" type="button" @click="refetch()">Retry</button>
    </div>
    <p v-else-if="!data?.speciesList" class="tool-empty">Loading species…</p>
    <p v-else-if="!results.length" class="tool-empty">No matching species</p>
    <template v-else>
      <div class="tool-row pages">
        <button
          type="button"
          class="icon-key"
          aria-label="Previous species"
          :disabled="!page"
          @click="page--"
        >
          <InstrumentIcon name="chevron-left" />
        </button>
        <span class="tool-meta"
          >{{ page * size + 1 }}–{{ Math.min(results.length, (page + 1) * size) }} of
          {{ results.length }}</span
        >
        <button
          type="button"
          class="icon-key"
          aria-label="Next species"
          :disabled="(page + 1) * size >= results.length"
          @click="page++"
        >
          <InstrumentIcon name="chevron-right" />
        </button>
      </div>
      <div class="option" v-for="s in visible" :key="s.id">
        <button
          type="button"
          :aria-label="'Choose ' + s.name"
          :aria-pressed="choice === s.id"
          :disabled="props.ids.includes(s.id)"
          @click="pick(s.id)"
        >
          <img class="sprite-icon" :src="s.sprites.front" alt="" width="48" height="48" />
          <span
            ><small class="tool-meta">{{ formatDexNumber(s.id) }}</small> {{ s.name }}
            <span class="type-line"
              ><TypeBadge v-for="type in s.types" :key="type" :type="type"
            /></span>
          </span>
          <InstrumentIcon
            v-if="props.ids.includes(s.id) || choice === s.id"
            name="check"
            :size="18"
          />
        </button>
        <button
          type="button"
          class="icon-key"
          :aria-label="'Favorite ' + s.name"
          :aria-pressed="inFavorites(s.id)"
          @click="favorite.write(s.id, !inFavorites(s.id))"
        >
          <InstrumentIcon name="star" :filled="inFavorites(s.id)" :size="20" />
        </button>
      </div>
    </template>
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
      <p v-else class="tool-note">
        {{ props.party ? 'Coverage preview' : 'Compare species' }}
      </p>
      <button
        v-if="props.party"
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
.picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  position: sticky;
  top: -16px;
  padding-block: 6px;
  background: var(--panel);
  z-index: 1;
}
.option,
.option > button:first-child {
  display: flex;
  align-items: center;
  gap: 6px;
}
.option {
  border-top: 1px solid var(--divider);
}
.option > button:first-child {
  flex: 1;
  min-width: 0;
  padding: 6px 0;
  text-align: left;
  font-weight: 600;
}
.option > button:first-child[aria-pressed='true'] {
  box-shadow: inset 3px 0 var(--key);
  background: var(--inset);
}
.option img {
  flex: none;
}
.option small {
  display: inline-block;
}
.option .type-line {
  margin-top: 3px;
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
