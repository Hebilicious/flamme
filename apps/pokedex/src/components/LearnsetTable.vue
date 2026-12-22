<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { prepareSpriteMorph } from '../sprite-slot.js';
import { MOVE_METHODS, TYPE_NAMES } from '../../data/compact.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import { moveTypes } from '../move-options.js';
import type { MoveEntry } from '../species-types.js';
import CatalogList from './CatalogList.vue';
import MoveSummary from './MoveSummary.vue';
import GameBadges from './GameBadges.vue';
import DexSelect from './DexSelect.vue';
import RouteIndicator from './RouteIndicator.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';

const props = defineProps<{
  readonly moves: readonly MoveEntry[];
  readonly types: readonly string[];
  readonly generation: number | null;
  readonly game: string;
  readonly id: number;
}>();
const emit = defineEmits<{ reset: [] }>();
const methods = [
  ['', 'All'],
  ['level-up', 'Level-Up'],
  ['machine', 'TM'],
  ['egg', 'Egg'],
  ['tutor', 'Tutor'],
  ['special', 'Special'],
] as const;
const classes = [
  ['Physical', 'physical'],
  ['Special', 'special'],
  ['Status', 'status'],
] as const;
const columns = [
  ['level', 'Level'],
  ['name', 'Move'],
  ['type', 'Type'],
  ['damageClass', 'Class'],
  ['power', 'Power'],
  ['accuracy', 'Acc.'],
  ['pp', 'PP'],
  ['priority', 'Priority'],
] as const;
type Column = (typeof columns)[number][0];
const sorts = columns.map(([value, label]) => ({ value, label }));
const methodRank = new Map<string, number>(MOVE_METHODS.map((method, i) => [method, i]));
const search = ref('');
const method = ref('');
const damage = ref('');
const moveType = ref('');
const column = ref<Column>('level');
const reverse = ref(false);
const expanded = ref('');
const preview = ref('');
const list = shallowRef<{ focus: (index: number) => Promise<void> } | null>(null);
const effect = shallowRef<HTMLElement | null>(null);
function inspect(key: string) {
  if (effect.value) effect.value.scrollTop = 0;
  expanded.value = key;
  preview.value = '';
  void nextTick(() => {
    if (!effect.value?.closest('.catalogue')?.querySelector<HTMLElement>('.records')?.offsetWidth)
      effect.value?.focus({ preventScroll: true });
  });
}
function close() {
  const position = rows.value.findIndex((row) => row.key === expanded.value);
  expanded.value = '';
  void nextTick(() => list.value?.focus(position));
}
function reset() {
  search.value = method.value = damage.value = moveType.value = '';
  column.value = 'level';
  reverse.value = false;
  preview.value = '';
  expanded.value = '';
}
watch(() => props.id, reset);
watch(preview, () => {
  if (effect.value) effect.value.scrollTop = 0;
});
watch(
  [
    search,
    method,
    damage,
    moveType,
    column,
    reverse,

    () => props.generation,
    () => props.game,
  ],
  () => {
    preview.value = '';
    expanded.value = '';
    if (effect.value) effect.value.scrollTop = 0;
  },
  { flush: 'sync' },
);

const route = useRoute();
const navigation = useRouter().options.history;
function rememberPosition() {
  navigation.replace(navigation.location, {
    ...navigation.state,
    learnset: {
      id: props.id,
      generation: props.generation,
      game: props.game,
      search: search.value,
      method: method.value,
      damage: damage.value,
      type: moveType.value,
      column: column.value,
      reverse: reverse.value,
      expanded: expanded.value,
    },
  });
  prepareSpriteMorph(null);
}
function compare(a: MoveEntry, b: MoveEntry) {
  const key = column.value;
  const direction = reverse.value ? -1 : 1;
  if (key === 'level') {
    const rank = (methodRank.get(a.method) ?? 5) - (methodRank.get(b.method) ?? 5);
    if (rank || a.learned_at !== b.learned_at)
      return direction * (rank || a.learned_at - b.learned_at);
  } else {
    const left = a.move[key];
    const right = b.move[key];
    if (left !== right) {
      if (left === null) return 1;
      if (right === null) return -1;
      return direction * (left < right ? -1 : 1);
    }
  }
  return a.move.name.localeCompare(b.move.name);
}
const candidates = computed(() => {
  const query = normalizeSearchText(search.value);
  return props.moves.filter(
    (entry) =>
      (!damage.value || entry.move.damageClass === damage.value) &&
      (!moveType.value || entry.move.type?.toLowerCase() === moveType.value) &&
      (!query || normalizeSearchText(entry.move.name + ' ' + entry.move.slug).includes(query)),
  );
});
const counts = computed(() =>
  methods.map(([key, label]) => ({
    key,
    label,
    count: key
      ? candidates.value.filter((entry) => entry.method === key).length
      : candidates.value.length,
  })),
);
const matched = computed(() =>
  candidates.value
    .filter((entry) => !method.value || entry.method === method.value)
    .toSorted(compare),
);
watch(counts, (options) => {
  if (!options.some(({ key, count }) => key === method.value && count)) method.value = '';
});
function rowKey(entry: MoveEntry) {
  return [entry.generation, entry.move.slug, entry.method, entry.learned_at].join('/');
}
watch(
  [() => props.id, () => props.generation, () => route.query['move']],
  ([id, generation, slug]) => {
    if (typeof slug === 'string' && generation) {
      const index = matched.value.findIndex((entry) => entry.move.slug === slug);
      if (index >= 0) {
        expanded.value = rowKey(matched.value[index]!);
        return;
      }
    }
    const saved = navigation.state['learnset'];
    if (
      !generation ||
      !saved ||
      typeof saved !== 'object' ||
      Array.isArray(saved) ||
      saved['id'] !== id ||
      saved['generation'] !== generation
    )
      return;
    const expandedKey = saved['expanded'];
    if (typeof expandedKey !== 'string') return;
    search.value = typeof saved['search'] === 'string' ? saved['search'] : '';
    method.value = methods.find(([key]) => key === saved['method'])?.[0] ?? '';
    damage.value = classes.find(([key]) => key === saved['damage'])?.[0] ?? '';
    moveType.value = TYPE_NAMES.find((key) => key === saved['type']) ?? '';
    column.value = columns.find(([key]) => key === saved['column'])?.[0] ?? 'level';
    reverse.value = saved['reverse'] === true;
    if (matched.value.some((entry) => rowKey(entry) === expandedKey)) expanded.value = expandedKey;
  },
  { immediate: true, flush: 'post' },
);
const rows = computed(() =>
  matched.value.map((entry) => {
    const move = entry.move;
    const stab =
      move.damageClass !== 'Status' &&
      move.type !== null &&
      props.types.some((type) => type.toLowerCase() === move.type?.toLowerCase());
    const level =
      entry.method === 'level-up'
        ? entry.learned_at
          ? 'Lv. ' + entry.learned_at
          : 'Evolve'
        : entry.method === 'machine'
          ? 'TM'
          : entry.method;
    return {
      key: rowKey(entry),
      slug: move.slug,
      type: move.type,
      move,
      learned: { level, stab, codes: entry.gameCodes, games: entry.games },
    };
  }),
);
const current = computed(
  () => rows.value.find((row) => row.key === (preview.value || expanded.value)) ?? rows.value[0],
);
</script>

<template>
  <div class="learnset">
    <div class="filters">
      <h2 class="eyebrow">Filter</h2>
      <label class="field"
        ><InstrumentIcon name="search" :size="18" /><input
          type="search"
          aria-label="Search learnset"
          placeholder="Find"
          @keydown.down.prevent="list?.focus(0)"
          v-model="search"
      /></label>
      <div class="mobile-sort">
        <DexSelect
          aria-label="Sort moves"
          :model-value="column"
          :options="sorts"
          @update:model-value="column = columns.find(([key]) => key === $event)?.[0] ?? 'level'"
        />
        <button
          class="key"
          type="button"
          :aria-label="reverse ? 'Descending' : 'Ascending'"
          @click="reverse = !reverse"
        >
          <InstrumentIcon :name="reverse ? 'arrow-down' : 'arrow-up'" :size="18" />
        </button>
      </div>
      <DexSelect
        aria-label="Move type"
        :model-value="moveType"
        :options="moveTypes"
        @update:model-value="moveType = String($event)"
      />
      <div class="segments" role="group" aria-label="Damage class">
        <button
          v-for="[name, icon] in classes"
          :key="name"
          type="button"
          :title="name"
          :aria-label="name"
          :aria-pressed="name === damage"
          @click="damage = name === damage ? '' : name"
        >
          <InstrumentIcon :name="icon" :size="19" /><span>{{ name }}</span>
        </button>
      </div>
      <button
        type="button"
        class="key reset"
        title="Reset filters"
        aria-label="Reset filters"
        @click="
          reset();
          emit('reset');
        "
      >
        <InstrumentIcon name="reset" :size="17" /><span>Reset</span>
      </button>
    </div>
    <div class="catalogue">
      <div class="methods rail" role="group" aria-label="Learn method">
        <RouteIndicator :section="method" />
        <button
          v-for="{ key, label, count } in counts"
          :key="key"
          type="button"
          :aria-label="label"
          :aria-describedby="'learn-' + key"
          :disabled="!!key && !count"
          :class="{ 'is-on': key === method }"
          :aria-pressed="key === method"
          @click="method = key"
        >
          {{ label }}<span :id="'learn-' + key">{{ count }}</span>
        </button>
      </div>
      <div class="catalog-panels" :class="{ opened: !!expanded }" @keydown.esc="close">
        <CatalogList
          ref="list"
          label="Learnset"
          :selected="current?.key ?? ''"
          :rows="rows"
          @select="inspect"
          @preview="preview = $event"
        >
          <p class="empty">No matches. Adjust filters or reset.</p>
        </CatalogList>
        <aside ref="effect" class="effect" tabindex="-1">
          <button class="key dismiss" type="button" @click="close">
            <InstrumentIcon name="chevron-left" :size="18" />Moves
          </button>
          <template v-if="current">
            <div :key="current.key" class="reading">
              <MoveSummary :move="current.move" />
              <div class="availability">
                <GameBadges v-for="title in current.learned.games" :key="title" :version="title" />
              </div>
              <NavLink
                class="key"
                :prepare="rememberPosition"
                :to="{ path: '/moves', query: { move: current.move.slug } }"
                :aria-label="'Inspect ' + current.move.name"
                >Inspect Move ↗</NavLink
              >
            </div>
          </template>
        </aside>
      </div>
      <div class="results visually-hidden">
        <span role="status"
          >{{ matched.length }} {{ matched.length === 1 ? 'move' : 'moves' }}</span
        >
      </div>
    </div>
  </div>
</template>
<style scoped>
.learnset {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
  gap: 8px;
}
.filters,
.mobile-sort {
  display: flex;
  align-items: center;
  gap: 6px;
}
.filters h2 {
  display: none;
}
.filters .field {
  flex: 1;
}
.filters .segments {
  flex-wrap: nowrap;
}
.filters .segments button {
  padding-inline: 8px;
}
.mobile-sort {
  width: 11rem;
}
.mobile-sort :deep(.dex-select) {
  flex: 1;
}
.filters > .dex-select {
  width: 9rem;
}
.filters :deep(.trigger) {
  padding-inline: 7px;
  gap: 4px;
}
.catalogue {
  display: grid;
  min-height: 0;
  min-width: 0;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
}
.catalog-panels {
  display: grid;
  min-height: 0;
  grid-template-columns: minmax(17rem, 40%) minmax(0, 1fr);
  gap: 2cqw;
}
.effect {
  container: move-panel / size;
  min-width: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  padding: 6px 10px;
  border-radius: 14px;
  overflow-anchor: none;
}
.reading {
  display: grid;
  gap: 12px;
}
.availability {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.dismiss {
  display: none;
}
.empty {
  text-align: center;
  padding: 16px;
}
.methods {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  padding: 0 4px;
  border-radius: 12px;
  box-shadow: var(--lift), var(--seam);
  --ring-offset: -3px;
}
.methods button {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 7px;
  height: 50px;
  font: 600 0.875rem var(--body);
  border-radius: var(--radius);
}
.methods button span {
  width: 4ch;
  padding: 2px 3px;
  font: 600 0.75rem var(--digits);
  background: #ffffff19;
  border-radius: 4px;
}
.methods .is-on {
  color: var(--signal);
}
.methods .is-on span {
  background: var(--signal);
  color: var(--rail);
}

@media (hover: hover) and (pointer: fine) {
  .methods button:hover:enabled {
    background: #ffffff13;
    color: var(--on-rail);
  }
}
@container move-panel (height < 24rem) and (width >= 24rem) {
  .reading {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }
  .reading .move-reading {
    grid-column: 1/-1;
  }
  .reading .key {
    padding-inline: 8px;
  }
}
@container scene (width >= 73rem) {
  .learnset {
    display: contents;
  }
  .filters {
    flex-direction: column;
    align-items: stretch;
    align-self: start;
    gap: 8px;
  }
  .filters h2 {
    display: inline-flex;
  }
  .filters > .dex-select,
  .mobile-sort {
    width: 100%;
  }
  .catalogue {
    grid-area: 1 / 2 / 3 / 3;
  }
  .filters .segments button span {
    display: none;
  }
}
@container scene (width < 62rem) {
  .methods {
    grid-template-columns: 0.8fr 1.3fr 0.8fr 0.8fr 1fr 1.2fr;
  }
  .methods button {
    gap: 3px;
    font-size: 0.8125rem;
  }
  .filters .segments button span,
  .reset span {
    display: none;
  }
  .filters .segments button {
    min-width: 40px;
  }
  .effect {
    padding-inline: 4px;
  }
}
@container scene (width < 44rem) {
  .learnset:has(.opened),
  .catalogue:has(.opened),
  .catalog-panels.opened {
    display: contents;
  }
  .learnset:has(.opened) .filters,
  .catalogue:has(.opened) .methods {
    display: none;
  }
  .filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .mobile-sort {
    grid-column: span 2;
    width: 100%;
  }
  .filters > .dex-select {
    width: auto;
  }
  .catalog-panels {
    grid-template-columns: minmax(0, 1fr);
  }
  .catalog-panels:not(.opened) .effect,
  .opened .records {
    display: none;
  }
  .methods button {
    flex-direction: column;
    gap: 2px;
    font-size: 0.75rem;
  }
  .dismiss {
    display: inline-flex;
    margin-bottom: 12px;
  }
  .effect {
    padding-block: 4px;
  }
}
@container scene (width < 23rem) {
  .mobile-sort {
    gap: 3px;
  }
  .filters {
    gap: 4px;
    grid-template-columns: minmax(0, 1fr) 6.75rem auto;
  }
  .filters .field {
    padding-inline: 6px;
  }
  .filters .field svg {
    display: none;
  }
  .filters .segments button {
    padding-inline: 4px;
    min-width: 34px;
  }
  .methods button {
    font-size: 0.6875rem;
  }
  .filters :deep(.trigger) {
    font-size: 0.8125rem;
  }
  .methods {
    padding-inline: 2px;
  }
  .methods button span {
    font-size: 0.6875rem;
  }
}
</style>
