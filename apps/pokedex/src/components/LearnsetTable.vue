<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { prepareSpriteMorph } from '../sprite-slot.js';
import { MOVE_METHODS, TYPE_NAMES } from '../../data/compact.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import type { MoveEntry } from '../species-types.js';
import DexSelect from './DexSelect.vue';
import RouteIndicator from './RouteIndicator.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';
import TypeBadge from './TypeBadge.vue';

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
const moveTypes = [
  { label: 'All types', value: '' },
  ...TYPE_NAMES.toSorted().map((value) => ({
    value,
    label: value.charAt(0).toUpperCase() + value.slice(1),
    swatch: 'var(--type-color)',
  })),
];
const sorts = columns.map(([value, label]) => ({ value, label }));
const methodRank = new Map<string, number>(MOVE_METHODS.map((method, i) => [method, i]));
const search = ref('');
const method = ref('');
const damage = ref('');
const moveType = ref('');
const column = ref<Column>('level');
const reverse = ref(false);
const page = ref(1);
const all = ref(false);
const expanded = ref('');
const small = window.matchMedia?.('(max-width: 60rem)');
const compact = ref(small?.matches);
function resize() {
  compact.value = small?.matches;
}
small?.addEventListener('change', resize);
onBeforeUnmount(() => small?.removeEventListener('change', resize));

function sort(next: Column) {
  reverse.value = column.value === next && !reverse.value;
  column.value = next;
}
function reset() {
  search.value = method.value = damage.value = moveType.value = '';
  column.value = 'level';
  reverse.value = all.value = false;
  page.value = 1;
  expanded.value = '';
}
watch(() => props.id, reset);
watch(
  [
    search,
    method,
    damage,
    moveType,
    column,
    reverse,
    all,
    compact,
    () => props.generation,
    () => props.game,
  ],
  () => {
    page.value = 1;
    expanded.value = '';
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
      all: all.value,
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
const size = computed(() => (compact.value ? 8 : 12));
const pages = computed(() => Math.max(1, Math.ceil(matched.value.length / size.value)));
function rowKey(entry: MoveEntry) {
  return [entry.generation, entry.move.slug, entry.method, entry.learned_at].join('/');
}
watch(
  [() => props.id, () => props.generation, () => route.query['move']],
  async ([id, generation, slug]) => {
    if (typeof slug === 'string' && generation) {
      const index = matched.value.findIndex((entry) => entry.move.slug === slug);
      if (index >= 0) {
        page.value = Math.floor(index / size.value) + 1;
        expanded.value = rowKey(matched.value[index]!);
        await nextTick();
        document
          .querySelector<HTMLElement>('.learnset .effect')
          ?.scrollIntoView?.({ block: 'center' });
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
    all.value = saved['all'] === true;
    const index = matched.value.findIndex((entry) => rowKey(entry) === expandedKey);
    if (index < 0) return;
    page.value = Math.floor(index / size.value) + 1;
    expanded.value = expandedKey;
    await nextTick();
    document
      .querySelector<HTMLElement>('.learnset .effect a')
      ?.scrollIntoView?.({ block: 'center' });
  },
  { immediate: true, flush: 'post' },
);
const visible = computed(() => {
  const start = (page.value - 1) * size.value;
  return (all.value ? matched.value : matched.value.slice(start, start + size.value)).map(
    (entry) => {
      const { move } = entry;
      const stab =
        move.damageClass !== 'Status' &&
        move.type !== null &&
        props.types.some((type) => type.toLowerCase() === move.type?.toLowerCase());
      const key = rowKey(entry);
      return {
        key,
        codes: entry.gameCodes.map((code, i) => ({ code, title: entry.games[i] })),
        move,
        stab,
        level:
          entry.method === 'level-up'
            ? 'Lv. ' + entry.learned_at
            : entry.method === 'machine'
              ? 'TM'
              : entry.method,
        icon: classes.find(([name]) => name === move.damageClass)?.[1],
      };
    },
  );
});
</script>

<template>
  <div class="learnset">
    <div class="filters">
      <label class="field"
        ><InstrumentIcon name="search" :size="18" /><input
          type="search"
          aria-label="Search learnset"
          placeholder="Search moves"
          v-model="search"
      /></label>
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
          :aria-pressed="name === damage"
          @click="damage = name === damage ? '' : name"
        >
          <InstrumentIcon :name="icon" :size="17" />{{ name }}
        </button>
      </div>
      <button
        type="button"
        class="key"
        @click="
          reset();
          emit('reset');
        "
      >
        Reset
      </button>
    </div>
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
    <div class="results">
      <span role="status" class="digits"
        >{{ matched.length }} {{ matched.length === 1 ? 'move' : 'moves' }}</span
      >
      <small>STAB · Same-type attack bonus</small>
    </div>
    <div v-if="compact" class="mobile-sort">
      <DexSelect
        aria-label="Sort moves"
        :model-value="column"
        :options="sorts"
        @update:model-value="column = columns.find(([key]) => key === $event)?.[0] ?? 'level'"
      />
      <button class="key" type="button" @click="reverse = !reverse">
        {{ reverse ? 'Descending ↓' : 'Ascending ↑' }}
      </button>
    </div>
    <table aria-label="Learnset">
      <thead :class="{ 'visually-hidden': compact }">
        <tr>
          <th
            scope="col"
            v-for="[key, label] in columns"
            :key="key"
            :aria-sort="column === key ? (reverse ? 'descending' : 'ascending') : 'none'"
          >
            <button type="button" :disabled="compact" @click="sort(key)">
              {{ label }}<span v-if="column === key">{{ reverse ? ' ↓' : ' ↑' }}</span>
            </button>
          </th>
          <th scope="col" class="game-head">Games</th>
        </tr>
      </thead>
      <tbody v-for="row in visible" :key="row.key">
        <tr
          class="result"
          :data-type="row.move.type?.toLowerCase()"
          :class="{ open: expanded === row.key }"
          @click="expanded = expanded === row.key ? '' : row.key"
        >
          <td>{{ row.level }}</td>
          <th scope="row">
            <button type="button" :aria-expanded="expanded === row.key">
              <InstrumentIcon name="chevron-down" :size="16" />
              <span>{{ row.move.name }}</span>
              <span
                class="stab"
                v-if="row.stab"
                title="Damaging move matching a species type"
                aria-label="Same-type attack bonus"
                >STAB</span
              >
            </button>
          </th>
          <td>
            <TypeBadge v-if="row.move.type" :type="row.move.type" /><span
              v-else
              aria-label="Unknown type"
              >—</span
            >
          </td>
          <td>
            <span class="class-icon" :title="row.move.damageClass"
              ><InstrumentIcon v-if="row.icon" :name="row.icon" :size="20" /><span
                :class="{ 'visually-hidden': compact }"
                >{{ row.move.damageClass }}</span
              ></span
            >
          </td>
          <td class="power">
            <span v-if="compact" class="short">Pow</span>
            {{ row.move.power ?? '—' }}
            <span aria-hidden="true" class="gauge"
              ><i
                :style="{ transform: 'scaleX(' + Math.min(1, (row.move.power ?? 0) / 250) + ')' }"
              ></i
            ></span>
          </td>
          <td>
            <span v-if="compact" class="short">Acc</span
            >{{ row.move.accuracy === null ? '—' : row.move.accuracy + '%' }}
          </td>
          <td><span v-if="compact" class="short">PP</span>{{ row.move.pp }}</td>
          <td class="priority">
            <span v-if="compact" class="short">Pri</span>
            <b :class="{ boost: row.move.priority > 0, delay: row.move.priority < 0 }"
              >{{ row.move.priority > 0 ? '+' : '' }}{{ row.move.priority }}</b
            >
          </td>
          <td class="codes">
            <span
              v-for="item in row.codes"
              :key="item.code"
              :title="item.title"
              :class="{ chosen: item.code === game }"
              >{{ item.code }}</span
            >
          </td>
        </tr>
        <tr v-if="expanded === row.key">
          <td colspan="9" class="effect">
            <p>{{ row.move.shortEffect || 'Effect unknown' }}</p>
            <p class="availability">{{ row.codes.map((item) => item.title).join(' · ') }}</p>
            <small
              >Target · {{ row.move.target.replaceAll('-', ' ') }}
              <span v-if="row.move.effectChance !== null">
                · Effect chance {{ row.move.effectChance }}%</span
              >
            </small>
            <NavLink
              :prepare="rememberPosition"
              :to="{ path: '/moves', query: { move: row.move.slug } }"
              :aria-label="'Inspect ' + row.move.name"
              >Inspect Move ↗</NavLink
            >
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!visible.length" class="empty">No matches. Adjust filters or reset.</p>
    <footer>
      <small>— Unknown or inapplicable</small>
      <div class="pages">
        <button type="button" class="key" :aria-pressed="all" @click="all = !all">
          {{ all ? 'Pages' : 'All' }}
        </button>
        <template v-if="!all">
          <button
            type="button"
            class="icon-key"
            aria-label="First page"
            :disabled="page === 1"
            @click="page = 1"
          >
            «
          </button>
          <button
            type="button"
            class="icon-key"
            aria-label="Previous page"
            :disabled="page === 1"
            @click="page--"
          >
            ‹
          </button>
          <span class="digits">{{ page }} / {{ pages }}</span>
          <button
            type="button"
            class="icon-key"
            aria-label="Next page"
            :disabled="page === pages"
            @click="page++"
          >
            ›
          </button>
          <button
            type="button"
            class="icon-key"
            aria-label="Last page"
            :disabled="page === pages"
            @click="page = pages"
          >
            »
          </button>
        </template>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.filters,
.results,
.mobile-sort,
footer,
.pages {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.results,
footer {
  justify-content: space-between;
  margin-block: 12px;
}
.field {
  flex: 1 1 180px;
}
.field input {
  min-height: 40px;
}
.filters :deep(.dex-select) {
  flex: 0 1 10rem;
}
.methods {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin-top: 12px;
  padding: 0 4px;
  border-radius: 9px;
  box-shadow: var(--seam);
  --ring-offset: -3px;
}
.methods button {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  height: 52px;
  font: 600 0.875rem var(--body);
  border-radius: var(--radius);
}
.methods button span {
  min-width: 3ch;
  padding: 2px 4px;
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
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  text-align: left;
  font: 500 0.875rem var(--digits);
}
thead {
  background: var(--inset);
  color: var(--ink);
  font: 600 0.875rem var(--body);
}
thead th:first-child {
  width: 9%;
}
thead th:nth-child(2) {
  width: 24%;
}
thead th:nth-child(3) {
  width: 12%;
}
thead th:nth-child(4) {
  width: 12%;
}
thead th:nth-child(5) {
  width: 10%;
}
thead th:nth-child(6) {
  width: 8%;
}
thead th:nth-child(7) {
  width: 6%;
}
thead th:nth-child(8) {
  width: 9%;
}
th,
td {
  height: 56px;
  padding: 0 6px;
}
thead th {
  height: 44px;
}
th button {
  text-align: left;
  min-height: 44px;
  font: 600 0.875rem var(--body);
  width: 100%;
}
th[aria-sort]:not([aria-sort='none']) button {
  color: var(--key);
}
tbody {
  border-bottom: 1px solid var(--divider);
}
.result {
  cursor: pointer;
  background: linear-gradient(to right, var(--type-color) 3px, transparent 3px);
  transition: background-color 120ms ease;
}
.result th button {
  display: flex;
  align-items: center;
  gap: 6px;
}
@media (hover: hover) and (pointer: fine) {
  .result:hover th button {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
.result:active th button {
  transform: scale(0.97);
}
.result th :deep(svg) {
  flex: none;
  transition: transform 150ms var(--snap);
}
.result.open th :deep(svg) {
  transform: rotate(180deg);
}
.result.open {
  background-color: color-mix(in srgb, var(--type-color) 22%, transparent);
}
@media (hover: hover) and (pointer: fine) {
  .methods button:hover:enabled {
    background: #ffffff13;
    color: var(--on-rail);
  }
  .result:hover {
    background-color: color-mix(in srgb, var(--type-color) 15%, transparent);
    box-shadow: inset 0 0 0 1px var(--type-color);
  }
}
.result td:first-child {
  padding-left: 12px;
  text-transform: capitalize;
}
.gauge {
  display: block;
  height: 5px;
  width: 80%;
  margin-top: 3px;
  background: var(--inset);
  box-shadow: inset 0 0 0 1px var(--divider);
  border-radius: 2px;
  overflow: hidden;
}
.gauge i {
  display: block;
  height: 100%;
  transform-origin: left;
  background: var(--type-fg);
}
.class-icon {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font: 400 0.8125rem var(--body);
}
.class-icon :deep(svg) {
  color: var(--type-fg);
}
.stab,
.codes span,
.priority b {
  display: inline-block;
  border-radius: 4px;
  font: 600 0.6875rem/1.5 var(--digits);
  padding: 1px 4px;
  white-space: nowrap;
}
.stab {
  background: var(--type-color);
  color: var(--chip-ink);
}
.codes span {
  margin: 2px 3px 2px 0;
  border: 1px solid var(--rule);
}
.priority b {
  font-size: 0.8125rem;
}
.codes .chosen,
.priority .boost {
  color: var(--on-key);
  background: var(--key);
  border-color: var(--key);
}
.priority .delay {
  background: var(--rail);
  color: var(--on-rail);
}
.effect,
.empty {
  background: var(--deck);
  font: 400 0.9375rem/1.5 var(--body);
  padding: 14px 18px 6px;
}
.effect .availability {
  font: 600 0.8125rem/1.6 var(--body);
  margin-top: 6px;
}
.effect a {
  display: flex;
  align-items: center;
  color: var(--key);
  font-weight: 600;
  min-height: 44px;
  width: fit-content;
}
.pages {
  gap: 0;
}
.pages .icon-key {
  font: 600 1.375rem var(--digits);
}
.pages .digits {
  min-width: 7ch;
  text-align: center;
}
@media (max-width: 60rem) {
  .mobile-sort {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    margin-bottom: 10px;
  }
  table,
  tbody,
  tr,
  td,
  th {
    display: block;
  }
  .result {
    display: grid;
    grid-template-columns: auto auto auto repeat(4, minmax(0, 1fr));
    align-items: center;
    min-height: 92px;
    gap: 2px 8px;
    padding: 0 10px 8px 12px;
  }
  th,
  td {
    padding: 0;
    height: auto;
    font-size: 0.8125rem;
    text-align: center;
  }
  .result td:first-child {
    padding-left: 0;
  }
  .result th {
    grid-row: 1;
    grid-column: 1 / 5;
  }
  .codes {
    grid-row: 1;
    grid-column: 5 / -1;
    text-align: right;
  }
  .short {
    display: block;
    font-size: 0.6875rem;
    color: var(--muted);
  }
  .gauge {
    margin: 2px auto 0;
  }
  .effect {
    text-align: left;
  }
}
@media (max-width: 52rem) {
  .filters .segments {
    order: 4;
    flex: 1 1 100%;
  }
  .filters .segments button {
    padding-inline: 4px;
  }
  .methods {
    grid-template-columns: 0.8fr 1.3fr 0.8fr 0.8fr 1fr 1.1fr;
  }
  .methods button {
    flex-direction: column;
    gap: 3px;
    height: 60px;
    font-size: 0.75rem;
  }
}
@media (max-width: 32rem) {
  .result {
    gap: 3px;
    padding-inline: 9px 4px;
  }
  .result td,
  .priority b {
    font-size: 0.75rem;
  }
  .result th {
    grid-column: 1 / 5;
  }
  .field {
    flex-basis: 100%;
  }
  .filters :deep(.dex-select) {
    flex: 1;
  }
  .filters .segments button {
    font-size: 0.75rem;
  }
  .codes span {
    padding-inline: 3px;
    margin-right: 2px;
  }
}
@media (max-width: 23rem) {
  .result :deep(.type-emblem) {
    display: none;
  }
  .result th button {
    font-size: 0.8125rem;
    gap: 2px;
  }
  .methods button {
    font-size: 0.6875rem;
  }
  .methods {
    padding: 0;
  }
  .filters .segments button {
    gap: 2px;
    padding: 0;
  }
  .pages .key {
    padding-inline: 6px;
  }
  .pages .digits {
    font-size: 0.75rem;
  }
}
</style>
