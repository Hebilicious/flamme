<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { prepareSpriteMorph } from '../sprite-slot.js';
import { MOVE_METHODS, TYPE_NAMES } from '../../data/compact.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import type { MoveEntry } from '../species-types.js';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly moves: readonly MoveEntry[];
  readonly types: readonly string[];
  readonly generation: number | null;
  readonly id: number;
}>();
const methods = [
  ['', 'All'],
  ['level-up', 'Level-up'],
  ['machine', 'TM/Machine'],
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
const small = window.matchMedia?.('(max-width: 48rem)');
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
  [search, method, damage, moveType, column, reverse, all, compact, () => props.generation],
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
const matched = computed(() => {
  const query = normalizeSearchText(search.value);
  return props.moves
    .filter(
      (entry) =>
        (!method.value || entry.method === method.value) &&
        (!damage.value || entry.move.damageClass === damage.value) &&
        (!moveType.value || entry.move.type?.toLowerCase() === moveType.value) &&
        (!query || normalizeSearchText(entry.move.name + ' ' + entry.move.slug).includes(query)),
    )
    .toSorted(compare);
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
      <select aria-label="Move type" v-model="moveType">
        <option value="">All types</option>
        <option v-for="type in TYPE_NAMES" :key="type" :value="type">{{ type }}</option>
      </select>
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
      <button type="button" class="key" @click="reset">Reset</button>
    </div>
    <div class="methods">
      <div class="segments" role="group" aria-label="Learn method">
        <button
          v-for="[key, label] in methods"
          :key="key"
          type="button"
          :aria-pressed="key === method"
          @click="method = key"
        >
          {{ label }}
        </button>
      </div>
      <span class="digits" role="status">{{ matched.length }} results</span>
    </div>
    <div v-if="compact" class="mobile-sort">
      <select aria-label="Sort moves" v-model="column">
        <option v-for="[key, label] in columns" :key="key" :value="key">{{ label }}</option>
      </select>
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
        </tr>
      </thead>
      <tbody v-for="row in visible" :key="row.key">
        <tr class="result">
          <td>{{ row.level }}</td>
          <th scope="row">
            <button
              type="button"
              :aria-expanded="expanded === row.key"
              @click="expanded = expanded === row.key ? '' : row.key"
            >
              <span aria-hidden="true">{{ expanded === row.key ? '−' : '+' }}</span>
              {{ row.move.name }}
              <span
                class="stab"
                v-if="row.stab"
                title="Damaging move matching a species type"
                aria-label="Same-type attack bonus"
                >» STAB</span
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
          <td v-for="key in ['power', 'accuracy', 'pp'] as const" :key="key">
            <span v-if="compact" class="short">{{
              key === 'power' ? 'Pow' : key === 'accuracy' ? 'Acc' : 'PP'
            }}</span
            >{{ row.move[key] ?? '—' }}
          </td>
          <td v-if="!compact">{{ row.move.priority }}</td>
        </tr>
        <tr v-if="expanded === row.key">
          <td colspan="8" class="effect">
            <p>{{ row.move.shortEffect || 'Effect unknown' }}</p>
            <p v-if="row.stab">STAB · This damaging move matches a species type.</p>
            <small
              >Target · {{ row.move.target.replaceAll('-', ' ') }}　 Priority ·
              {{ row.move.priority
              }}<span v-if="row.move.effectChance !== null"
                >　 Effect chance · {{ row.move.effectChance }}%</span
              ></small
            >
            <NavLink
              :prepare="rememberPosition"
              :to="{ path: '/moves', query: { move: row.move.slug } }"
              >Inspect {{ row.move.name }} ↗</NavLink
            >
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!visible.length" class="empty">No matching moves. Try another filter.</p>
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
.methods,
.mobile-sort,
footer,
.pages {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.methods,
footer {
  justify-content: space-between;
  margin-block: 12px;
}
.mobile-sort {
  margin-bottom: 8px;
}
.field {
  flex: 1 1 180px;
}
.field input {
  min-height: 40px;
  background: none;
  border: 0;
}
select {
  text-transform: capitalize;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font: 500 0.875rem var(--digits);
}
thead {
  background: var(--rail);
  color: var(--on-rail);
}
th,
td {
  height: 48px;
  padding-inline: 8px;
}
th button {
  text-align: left;
  min-height: 44px;
  font: 600 0.875rem var(--body);
  width: 100%;
}
tbody {
  border-bottom: 1px solid var(--divider);
}
tbody:hover,
.effect,
.empty {
  background: var(--deck);
}
tbody td:first-child {
  text-transform: capitalize;
}
.class-icon {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font: 400 0.8125rem var(--body);
}
.stab {
  display: inline-block;
  color: var(--key);
  border: 1px solid currentColor;
  border-radius: 4px;
  font: 600 0.6875rem var(--digits);
  padding: 1px 3px;
  margin-left: 4px;
  white-space: nowrap;
}
.effect,
.empty {
  font: 400 0.9375rem/1.5 var(--body);
  padding: 12px;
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
@media (max-width: 48rem) {
  table,
  tbody,
  tr,
  td,
  th {
    display: block;
  }
  .result {
    display: grid;
    grid-template-columns: auto auto auto repeat(3, minmax(0, 1fr));
    align-items: center;
    min-height: 84px;
    gap: 3px 6px;
    padding-bottom: 6px;
  }
  th,
  td {
    padding: 0;
    height: auto;
    font-size: 0.75rem;
    text-align: center;
  }
  .result th {
    grid-row: 1;
    grid-column: 1/-1;
  }
  .short {
    display: block;
    font-size: 0.6875rem;
    color: var(--muted);
  }
  .filters .segments {
    order: 4;
    flex: 1 1 100%;
  }
  .filters .segments button {
    padding-inline: 4px;
  }
  .methods .segments {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    width: 100%;
  }
  .methods .segments button {
    padding: 0 3px;
  }
  .effect {
    text-align: left;
  }
  .field {
    flex-basis: 100%;
  }
  .filters select {
    flex: 1;
  }
}
@media (max-width: 22rem) {
  .result {
    gap: 2px;
  }
  .result :deep(.type-emblem) {
    display: none;
  }
  .filters .segments button {
    font-size: 0.75rem;
  }
  .pages .key {
    padding-inline: 6px;
  }
  .pages .digits {
    font-size: 0.75rem;
  }
}
</style>
