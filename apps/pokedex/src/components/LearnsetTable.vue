<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { prepareSpriteMorph } from '../sprite-slot.js';
import { MOVE_METHODS, TYPE_NAMES } from '../../data/compact.js';
import { queryValue, sameQuery, withoutQueryKeys } from '../query-value.js';
import { useSheets } from '../sheet.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import { moveTypes } from '../move-options.js';
import type { MoveEntry } from '../species-types.js';
import CatalogList from './CatalogList.vue';
import RecordBar from './RecordBar.vue';
import TypeEmblem from './TypeEmblem.vue';
import InstrumentSheet from './InstrumentSheet.vue';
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
const sheets = useSheets();
const filtering = computed(() => sheets.sheet.value === 'filters');
const search = ref('');
const method = ref('');
const damage = ref('');
const moveType = ref('');
const column = ref<Column>('level');
const reverse = ref(false);
const activeFilters = computed(
  () =>
    [moveType.value, damage.value, column.value !== 'level' || reverse.value].filter(Boolean)
      .length,
);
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
watch(preview, () => {
  if (effect.value) effect.value.scrollTop = 0;
});
watch(
  [search, method, damage, moveType, column, reverse, () => props.generation, () => props.game],
  () => {
    preview.value = '';
    expanded.value = '';
    if (effect.value) effect.value.scrollTop = 0;
  },
  { flush: 'sync' },
);

const route = useRoute();
const router = useRouter();
const FILTER_KEYS = ['q', 'method', 'class', 'type', 'sort', 'move'];
function leaveForMove() {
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
/** The filters and the open move as the URL spells them; defaults have no key. */
const spelled = computed(() => ({
  q: search.value || undefined,
  method: method.value || undefined,
  class: damage.value.toLowerCase() || undefined,
  type: moveType.value || undefined,
  sort:
    column.value === 'level' && !reverse.value
      ? undefined
      : (reverse.value ? '-' : '') + column.value,
  move: matched.value.find((entry) => rowKey(entry) === expanded.value)?.move.slug,
}));
function read() {
  const value = (key: string) => queryValue(route.query[key]) ?? '';
  search.value = value('q');
  method.value = methods.find(([key]) => key === value('method'))?.[0] ?? '';
  damage.value = classes.find(([, key]) => key === value('class'))?.[0] ?? '';
  moveType.value = TYPE_NAMES.find((key) => key === value('type')) ?? '';
  column.value = columns.find(([key]) => key === value('sort').replace(/^-/, ''))?.[0] ?? 'level';
  reverse.value = value('sort').startsWith('-');
  const open = matched.value.find((entry) => entry.move.slug === value('move'));
  expanded.value = open ? rowKey(open) : '';
}
const matchesUrl = () => {
  const own = Object.fromEntries(FILTER_KEYS.map((key) => [key, route.query[key]]));
  return sameQuery(own, spelled.value);
};
watch(
  [
    () => props.id,
    () => props.generation,
    () => FILTER_KEYS.map((key) => route.query[key]).join('/'),
  ],
  () => {
    if (!matchesUrl()) read();
  },
  { immediate: true },
);
watch(spelled, (query, before) => {
  if (!sameQuery(query, before) && !matchesUrl())
    void router.replace({
      query: { ...withoutQueryKeys(route.query, FILTER_KEYS), ...query },
      hash: route.hash,
    });
});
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
    <div class="toolbar">
      <slot />
      <button type="button" class="key dismiss" aria-label="Back to moves" @click="close">
        <InstrumentIcon name="chevron-left" :size="18" />Back
      </button>
      <label class="field"
        ><InstrumentIcon name="search" :size="18" /><input
          type="search"
          aria-label="Search learnset"
          placeholder="Find"
          @keydown.down.prevent="list?.focus(0)"
          v-model="search"
      /></label>
      <button
        type="button"
        class="key filter-toggle"
        aria-label="Filters and sorting"
        aria-haspopup="dialog"
        :aria-pressed="activeFilters > 0"
        @click="sheets.open('filters')"
      >
        <InstrumentIcon name="filter" :size="19" /><span>Filters</span>
        <b v-if="activeFilters">{{ activeFilters }}</b>
      </button>
    </div>
    <InstrumentSheet
      v-if="filtering"
      title="Filters and sorting"
      class="filters"
      @close="sheets.close()"
    >
      <h3>Sort by</h3>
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
      <h3>Move type</h3>
      <DexSelect
        aria-label="Move type"
        :model-value="moveType"
        :options="moveTypes"
        @update:model-value="moveType = String($event)"
      />
      <h3>Damage class</h3>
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
      <template #actions>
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
        <button type="button" class="key primary" @click="sheets.close()">
          Show {{ matched.length }} {{ matched.length === 1 ? 'move' : 'moves' }}
        </button>
      </template>
    </InstrumentSheet>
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
          <RecordBar v-if="current" :key="current.key">
            <TypeEmblem v-if="current.move.type" :type="current.move.type" />
            <InstrumentIcon v-else name="moves" />
            {{ current.move.name }}
          </RecordBar>
          <template v-if="current">
            <div :key="current.key" class="reading">
              <MoveSummary :move="current.move" />
              <div class="availability">
                <GameBadges v-for="title in current.learned.games" :key="title" :version="title" />
              </div>
              <NavLink
                class="key"
                :prepare="leaveForMove"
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
  flex: 1;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  min-width: 0;
  gap: 8px;
}
.toolbar {
  display: grid;
  grid-template-columns: minmax(17rem, 32%) minmax(0, 1fr) 7.5rem;
  gap: 8px;
}
.dismiss {
  display: none;
}
.filter-toggle {
  gap: 6px;
}
.filters h3 {
  margin: 14px 0 8px;
}
.filters h3:first-child {
  margin-block-start: 0;
}
.mobile-sort {
  display: flex;
  gap: 6px;
}
.mobile-sort :deep(.dex-select) {
  flex: 1;
}
.filters .segments button {
  padding-inline: 6px;
}
@container lcd (width < 41rem) or (height < 22rem) {
  .toolbar {
    grid-template-columns: minmax(8rem, 43%) minmax(0, 1fr) 44px;
    gap: 5px;
  }
  .toolbar .field {
    padding-inline: 6px;
    gap: 4px;
  }
  .filter-toggle {
    padding: 0;
    gap: 2px;
  }
  .filter-toggle span {
    display: none;
  }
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
  padding: 4px 10px;
  scroll-padding-block-start: 54px;
  overscroll-behavior: contain;
  border-radius: 14px;
  overflow-anchor: none;
}
.reading {
  display: grid;
  gap: clamp(6px, 2.5cqh, 12px);
}
.availability {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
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
  border-radius: calc(var(--radius) + 4px);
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
@container move-panel (height < 30rem) and (width >= 22rem) {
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
@container scene (width < 62rem) {
  .methods {
    grid-template-columns: 0.8fr 1.3fr 0.8fr 0.8fr 1fr 1.2fr;
  }
  .methods button {
    gap: 3px;
    font-size: 0.8125rem;
  }
  .effect {
    padding-inline: 4px;
  }
}
@container lcd (width < 45rem) or (height < 22rem) {
  .catalogue:has(.opened) {
    grid-template-rows: minmax(0, 1fr);
  }
  .learnset:has(.opened) .dismiss {
    display: inline-flex;
    grid-column: 2/-1;
    justify-self: end;
  }
  .learnset:has(.opened) .toolbar :is(.field, .filter-toggle),
  .catalogue:has(.opened) .methods {
    display: none;
  }
  .catalog-panels {
    display: contents;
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
}
@container lcd (width < 24rem) or (height < 22rem) {
  .toolbar .field svg {
    display: none;
  }
  .methods button {
    font-size: 0.6875rem;
  }
  .methods {
    grid-template-columns: 0.9fr 1.3fr 0.9fr 0.9fr 1fr 1.2fr;
  }
  .methods button span {
    font-size: 0.6875rem;
  }
}
@container lcd (width >= 38rem) and (height < 22rem) {
  .learnset:not(:has(.opened)) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 8px;
  }
  .catalogue:not(:has(.opened)) {
    display: contents;
  }
  .methods button {
    height: 54px;
  }
  .catalog-panels :deep(.records) {
    grid-column: 1 / -1;
  }
}
</style>
