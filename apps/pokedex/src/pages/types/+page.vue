<script setup vapor lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { useRoute, useRouter } from 'vue-router';
import { TYPE_NAMES } from '../../../data/compact.js';
import {
  buildFullTypeChart,
  computeTypeDefenses,
  formatMultiplier,
  normalizeTypeName,
  type PokemonTypeName,
} from '../../../shared/type-chart.js';
import DexSelect from '../../components/DexSelect.vue';
import { typeOptions } from '../../move-options.js';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import NavLink from '../../components/NavLink.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';
import TypeChart from '../../documents/TypeChart.gql';
import { queryValue } from '../../query-value.js';
import { recordLocalRead, setActiveSpecimenTypes } from '../../telemetry.js';

const { data, errors, refetch } = useQuery(TypeChart);
const route = useRoute();
const router = useRouter();
const fallback = buildFullTypeChart();
const verified = computed(() => {
  const cells = data.value?.typeChart;
  if (cells?.length !== fallback.length) return null;
  const lookup = new Map(
    cells.map((cell) => [
      cell.attack.toLowerCase() + '/' + cell.defense.toLowerCase(),
      cell.multiplier,
    ]),
  );
  return fallback.every(
    ({ attack, defense, multiplier }) => lookup.get(attack + '/' + defense) === multiplier,
  )
    ? lookup
    : null;
});
const factors = computed(
  () =>
    verified.value ??
    new Map(fallback.map((cell) => [cell.attack + '/' + cell.defense, cell.multiplier])),
);
const readType = (key: string) => normalizeTypeName(queryValue(route.query[key]) ?? '');
const attack = computed(() => readType('attack'));
const attacker = computed(() => attack.value ?? 'fire');
const first = computed(() => readType('type') ?? 'grass');
const second = computed(() => (readType('type2') === first.value ? null : readType('type2')));
const defenses = computed(() =>
  computeTypeDefenses(second.value ? [first.value, second.value] : [first.value]),
);
const incoming = computed(() => defenses.value.find((d) => d.type === attacker.value)!);
const mark = (value: number) =>
  value === 0
    ? '⊘'
    : value === 0.25
      ? '↓↓'
      : value === 0.5
        ? '↓'
        : value === 2
          ? '↑'
          : value === 4
            ? '↑↑'
            : '–';
function factor(a: PokemonTypeName, d: PokemonTypeName) {
  return factors.value.get(a + '/' + d)!;
}
function commit(a: PokemonTypeName | null, d: PokemonTypeName, other: PokemonTypeName | null) {
  void router
    .replace({
      query: {
        ...route.query,
        attack: a ?? undefined,
        type: d,
        type2: other && other !== d ? other : undefined,
      },
    })
    .then((failure) => {
      if (!failure) recordLocalRead();
      return failure;
    });
}
const secondOptions = computed(() => [
  { value: '', label: 'None' },
  ...typeOptions.filter((option) => option.value !== first.value),
]);
watch([first, second], ([primary, secondary]) => setActiveSpecimenTypes(primary, secondary), {
  immediate: true,
});
function select(input: string | number, key: 'attack' | 'type' | 'type2') {
  const value = normalizeTypeName(String(input));
  commit(
    key === 'attack' ? value : attack.value,
    key === 'type' && value ? value : first.value,
    key === 'type2' ? value : second.value,
  );
}
const root = shallowRef<HTMLElement | null>(null);
const width = ref(window.innerWidth - 40);
const compact = ref(window.innerWidth < 896);
const blocks = ref(false);
const columns = computed(() =>
  compact.value ? Math.max(1, Math.min(6, Math.floor((width.value - 44) / 44))) : 18,
);
const height = computed(() => (compact.value ? 6 : 18));
const row = ref(0);
const column = ref(0);
const rowStart = computed(() => Math.floor(row.value / height.value) * height.value);
const colStart = computed(() => Math.floor(column.value / columns.value) * columns.value);
const attacks = computed(() => TYPE_NAMES.slice(rowStart.value, rowStart.value + height.value));
const defenders = computed(() => TYPE_NAMES.slice(colStart.value, colStart.value + columns.value));
const gridMode = computed(() => !compact.value || blocks.value);
const position = computed(() => ({ a: TYPE_NAMES[row.value]!, d: TYPE_NAMES[column.value]! }));
const navigation = computed(() => [
  { label: 'Rows', start: rowStart.value, size: height.value },
  { label: 'Columns', start: colStart.value, size: columns.value },
]);
let observer: ResizeObserver | undefined;
function resize() {
  width.value = root.value?.clientWidth || window.innerWidth - 40;
  compact.value = window.innerWidth < 896 || width.value < 44 * 19;
}
onMounted(() => {
  resize();
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver === 'function' && root.value) {
    observer = new ResizeObserver(resize);
    observer.observe(root.value);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  observer?.disconnect();
});
function point(a: PokemonTypeName, d: PokemonTypeName) {
  row.value = TYPE_NAMES.indexOf(a);
  column.value = TYPE_NAMES.indexOf(d);
}
watch([attacker, first], ([a, d]) => point(a, d), { immediate: true });
function pin(a: PokemonTypeName, d: PokemonTypeName) {
  point(a, d);
  commit(a, d, second.value);
}
function page(axis: number, to: number) {
  if (axis === 0) row.value = to;
  else column.value = to;
}
async function move(event: KeyboardEvent) {
  const { key } = event;
  if (key === 'Escape') {
    commit(null, first.value, second.value);
    return;
  }
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  const limit = TYPE_NAMES.length - 1;
  if (key === 'ArrowUp') row.value = Math.max(0, row.value - 1);
  if (key === 'ArrowDown') row.value = Math.min(limit, row.value + 1);
  if (key === 'ArrowLeft') column.value = Math.max(0, column.value - 1);
  if (key === 'ArrowRight') column.value = Math.min(limit, column.value + 1);
  if (key === 'Home') column.value = 0;
  if (key === 'End') column.value = limit;
  await nextTick();
  root.value?.querySelector<HTMLElement>('.cell[tabindex="0"]')?.focus();
}
</script>
<template>
  <section class="power-tool chart" ref="root">
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon name="types" :size="28" />
        <h1>Type chart</h1>
      </div>
      <span class="tool-meta" role="status">{{
        verified ? '324 / 324 · Gen IX' : data ? 'Chart mismatch · Local' : 'Local · Gen IX'
      }}</span>
      <button v-if="errors?.length" type="button" class="key" @click="refetch()">Retry</button>
    </header>
    <div class="chart-body">
      <aside class="sandbox tool-paper">
        <h2>Defense</h2>
        <div class="picks">
          <div>
            Type 1
            <DexSelect
              :model-value="first"
              :options="typeOptions"
              aria-label="First defending type"
              searchable
              @update:model-value="select($event, 'type')"
            />
          </div>
          <div>
            Type 2
            <DexSelect
              :model-value="second ?? ''"
              :options="secondOptions"
              aria-label="Second defending type"
              searchable
              @update:model-value="select($event, 'type2')"
            />
          </div>
        </div>
        <NavLink
          class="key"
          :to="{ path: '/dex', query: { type: first, type2: second ?? undefined } }"
          >Find species ↗</NavLink
        >
        <div class="sandbox-results">
          <button
            v-for="cell in defenses"
            :key="cell.type"
            :data-type="cell.type"
            :aria-pressed="cell.type === attack"
            type="button"
            @click="pin(cell.type, first)"
          >
            <TypeEmblem :type="cell.type" :size="18" />{{ cell.type }}
            <b :data-factor="cell.multiplier"
              ><span aria-hidden="true">{{ mark(cell.multiplier) }}</span>
              {{ formatMultiplier(cell.multiplier) }}</b
            >
          </button>
        </div>
      </aside>
      <section class="matchups">
        <div v-if="compact" class="tool-switch" role="group" aria-label="Chart view">
          <button type="button" :aria-pressed="!blocks" @click="blocks = false">
            Single attack
          </button>
          <button type="button" :aria-pressed="blocks" @click="blocks = true">Full chart</button>
        </div>
        <div v-if="!gridMode" class="tool-row attacking">
          <span>Attacking type</span>
          <DexSelect
            :model-value="attacker"
            :options="typeOptions"
            aria-label="Attacking type"
            searchable
            @update:model-value="select($event, 'attack')"
          />
        </div>
        <p class="reading" aria-live="polite" v-if="attack || !gridMode">
          <strong>{{ attacker }}</strong> against <strong>{{ first }}</strong>
          {{ formatMultiplier(factor(attacker, first)) }}
          <template v-if="second">
            · <strong>{{ second }}</strong>
            {{ formatMultiplier(factor(attacker, second)) }}</template
          >
          · Total
          <b :data-factor="incoming.multiplier">{{ formatMultiplier(incoming.multiplier) }}</b>
        </p>
        <p v-else class="reading tool-note">Attacks ↓ · Defenders →</p>
        <template v-if="gridMode">
          <div class="pagers" v-if="compact">
            <div class="tool-row" v-for="(axis, i) in navigation" :key="axis.label">
              <button
                type="button"
                class="key"
                :aria-label="'Previous ' + axis.label.toLowerCase()"
                :disabled="!axis.start"
                @click="page(i, axis.start - axis.size)"
              >
                ‹
              </button>
              <span class="tool-meta"
                >{{ axis.label }} {{ axis.start + 1 }}–{{ Math.min(18, axis.start + axis.size) }} /
                18</span
              >
              <button
                type="button"
                class="key"
                :aria-label="'Next ' + axis.label.toLowerCase()"
                :disabled="axis.start + axis.size >= 18"
                @click="page(i, axis.start + axis.size)"
              >
                ›
              </button>
            </div>
          </div>
          <table
            class="type-grid"
            :class="{ narrow: width < 896 }"
            aria-label="Type effectiveness"
            @keydown="move"
          >
            <thead>
              <tr>
                <th class="corner" scope="col"><span>Attack</span> ↓</th>
                <th
                  v-for="d in defenders"
                  :key="d"
                  scope="col"
                  :data-type="d"
                  :title="d"
                  :class="{ cross: attack && d === first }"
                >
                  <TypeEmblem :type="d" :size="22" /><span class="visually-hidden">{{ d }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in attacks" :key="a">
                <th scope="row" :data-type="a" :title="a" :class="{ cross: a === attack }">
                  <TypeEmblem :type="a" :size="21" /><span>{{ a }}</span>
                </th>
                <td
                  v-for="d in defenders"
                  :key="d"
                  :class="{ cross: attack && (a === attack || d === first) }"
                >
                  <button
                    class="cell"
                    type="button"
                    :data-factor="factor(a, d)"
                    :aria-pressed="a === attack && d === first"
                    :tabindex="a === position.a && d === position.d ? 0 : -1"
                    :aria-label="a + ' against ' + d + ' ' + formatMultiplier(factor(a, d))"
                    @focus="point(a, d)"
                    @click="pin(a, d)"
                    @keydown.enter.prevent="pin(a, d)"
                  >
                    <small aria-hidden="true">{{ mark(factor(a, d)) }}</small
                    >{{ formatMultiplier(factor(a, d)) }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <p class="tool-note">Arrow keys move · Enter pins · Escape clears</p>
        </template>
        <div v-else class="single">
          <button
            v-for="d in TYPE_NAMES"
            :key="d"
            type="button"
            :data-type="d"
            :data-factor="factor(attacker, d)"
            :aria-pressed="d === first && !!attack"
            @click="pin(attacker, d)"
          >
            <span class="type-line"><TypeEmblem :type="d" :size="18" />{{ d }}</span>
            <b>{{ mark(factor(attacker, d)) }} {{ formatMultiplier(factor(attacker, d)) }}</b>
          </button>
        </div>
      </section>
    </div>
  </section>
</template>
<style src="../../tools.css"></style>
<style scoped>
.chart {
  container: chart / inline-size;
}
.chart-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.sandbox {
  padding: 14px;
  display: grid;
  gap: 12px;
  grid-template-columns: auto minmax(240px, 1fr) auto;
  align-items: center;
}
.picks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.picks > div {
  display: grid;
  gap: 3px;
  min-width: 0;
  color: var(--muted);
  font: 600 0.75rem var(--body);
}
.chart .tool-head [role='status'] {
  width: 23ch;
}
.chart .sandbox {
  background: radial-gradient(ellipse 100% 80% at 0 0, var(--wash), transparent), var(--panel);
}
.picks :deep(.trigger) {
  padding-inline: 6px;
  gap: 5px;
}
.attacking .dex-select {
  flex: 1;
  max-width: 14rem;
}
.sandbox-results {
  grid-column: 1/-1;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 4px;
}
.sandbox-results button {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 4px;
  min-height: 44px;
  border-bottom: 1px solid var(--divider);
  font: 600 0.8125rem var(--body);
  text-transform: capitalize;
}
.sandbox-results b {
  margin-left: auto;
  font-size: 0.8125rem;
  padding: 4px;
  border-radius: 3px;
}
.sandbox-results button {
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--type-color) 9%, var(--panel));
}
.sandbox-results button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--type-color) 25%, var(--panel));
}
.chart :deep(.type-emblem) {
  color: var(--type-fg);
}
.chart button[aria-pressed='true']:not(:focus-visible) {
  outline: 2px solid var(--key);
  outline-offset: -2px;
}
.matchups {
  min-width: 0;
}
.reading {
  padding: 10px 6px;
  min-height: 48px;
  font-size: 0.9375rem;
  line-height: 1.8;
}
.reading strong {
  text-transform: capitalize;
}
.reading b {
  padding: 3px 6px;
  border-radius: 3px;
}
.type-grid {
  width: 100%;
  table-layout: fixed;
  border-spacing: 0;
  background: var(--panel);
  font-size: 0.8125rem;
}
.type-grid :is(th, td) {
  height: 44px;
  padding: 0;
  text-align: center;
  box-shadow: inset 0 0 0 0.5px var(--divider);
}
.type-grid th {
  background: var(--inset);
  position: sticky;
  z-index: 1;
  text-transform: capitalize;
}
thead th {
  top: 0;
}
tbody th {
  left: 0;
}
.type-grid .corner {
  width: 104px;
  font: 500 0.8125rem var(--body);
}
tbody th span {
  margin-left: 4px;
}
.cell {
  width: 100%;
  min-height: 44px;
  display: flex;
  gap: 2px;
  align-items: center;
  justify-content: center;
  scroll-margin-top: 48px;
}
.cell small {
  font-size: 0.6875rem;
}
.cross .cell {
  box-shadow: inset 0 0 0 1px var(--key);
}
th.cross {
  outline: 2px solid var(--key);
  outline-offset: -2px;
}
.cell[aria-pressed='true'] {
  background: var(--key);
  color: var(--on-key);
}
.type-grid.narrow .corner {
  width: 44px;
}
.narrow tbody th span,
.narrow .corner span {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
.pagers {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(245px, 100%), 1fr));
  gap: 4px 16px;
  margin-bottom: 6px;
}
.attacking {
  margin-top: 10px;
}
.single {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.single button {
  min-height: 64px;
  background-color: var(--panel);
  border-radius: 4px;
}
.single .type-line {
  justify-content: center;
  font: 600 0.75rem var(--body);
  margin-bottom: 4px;
}
@container chart (min-width:1200px) {
  .chart-body {
    grid-template-columns: minmax(0, 1fr) 284px;
  }
  .sandbox {
    grid-column: 2;
    grid-row: 1;
    grid-template-columns: minmax(0, 1fr);
  }
  .sandbox-results {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sandbox-results button {
    display: grid;
    grid-template-columns: 20px 1fr;
    font-size: 0.75rem;
    gap: 0;
    text-align: left;
  }
  .sandbox-results b {
    grid-column: 1/-1;
    margin: auto;
  }
}
@container chart (max-width: 1020px) {
  .sandbox-results {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .sandbox {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
}
@container chart (max-width: 540px) {
  .reading {
    min-height: 74px;
    line-height: 1.65;
  }
  .sandbox {
    padding: 8px;
  }
  .sandbox-results {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .sandbox-results button {
    display: grid;
    grid-template-columns: 18px 1fr;
    gap: 2px;
    font-size: 0.75rem;
    padding: 2px;
    text-align: left;
  }
  .sandbox-results b {
    grid-column: 1/-1;
    margin: auto;
    padding: 1px 4px;
  }
  .single .type-line {
    font-size: 0.6875rem;
  }
}
@container chart (max-width: 345px) {
  .chart .tool-head [role='status'] {
    width: 100%;
  }
  .picks :deep(.trigger) {
    font-size: 0.8125rem;
  }
  .sandbox-results button {
    grid-template-columns: 15px 1fr;
    font-size: 0.6875rem;
  }
}
</style>
