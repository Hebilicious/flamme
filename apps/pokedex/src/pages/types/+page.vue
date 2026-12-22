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
import ScreenScene from '../../components/ScreenScene.vue';
import ScreenKeys from '../../components/ScreenKeys.vue';
import InstrumentSheet from '../../components/InstrumentSheet.vue';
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
const defending = computed(() => (second.value ? [first.value, second.value] : [first.value]));
const defenses = computed(() => computeTypeDefenses(defending.value));
const incoming = computed(() => defenses.value.find((d) => d.type === attacker.value)!);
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
const views = [
  { id: 'defense', label: 'Defense', icon: 'abilities' },
  { id: 'offense', label: 'Offense', icon: 'moves' },
  { id: 'chart', label: 'Full chart', icon: 'table' },
] as const;
const view = ref('defense');
const editing = ref<'attack' | 'type' | 'type2' | null>(null);
const offense = computed(() => view.value === 'offense');
const cells = computed(() =>
  offense.value
    ? TYPE_NAMES.map((type) => ({ type, multiplier: factor(attacker.value, type) }))
    : defenses.value,
);
const result = computed(() =>
  offense.value ? factor(attacker.value, first.value) : incoming.value.multiplier,
);
const subject = computed(() => (offense.value ? attacker.value : first.value));
const target = computed(() => (offense.value ? first.value : attacker.value));
const options = computed(() =>
  TYPE_NAMES.filter((name) => editing.value !== 'type2' || name !== first.value),
);
const labels = {
  attack: 'Attacking type',
  type: 'First defending type',
  type2: 'Second defending type',
};
function damage(value: number) {
  return value === 1 ? 'Neutral' : formatMultiplier(value);
}
watch(
  [subject, second, offense],
  ([primary, secondary, single]) => setActiveSpecimenTypes(primary, single ? null : secondary),
  { immediate: true },
);
function select(input: string) {
  const key = editing.value;
  editing.value = null;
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

const columns = computed(() =>
  compact.value ? Math.max(1, Math.min(6, Math.floor((width.value - 70) / 44))) : 18,
);
const height = computed(() => (compact.value ? 6 : 18));
const row = ref(0);
const column = ref(0);
const rowStart = computed(() => Math.floor(row.value / height.value) * height.value);
const colStart = computed(() => Math.floor(column.value / columns.value) * columns.value);
const attacks = computed(() => TYPE_NAMES.slice(rowStart.value, rowStart.value + height.value));
const defenders = computed(() => TYPE_NAMES.slice(colStart.value, colStart.value + columns.value));

const position = computed(() => ({ a: TYPE_NAMES[row.value]!, d: TYPE_NAMES[column.value]! }));
const navigation = computed(() => [
  { label: 'Rows', start: rowStart.value, size: height.value },
  { label: 'Columns', start: colStart.value, size: columns.value },
]);
let observer: ResizeObserver | undefined;
function resize() {
  width.value = root.value?.clientWidth || window.innerWidth - 40;
  compact.value = width.value < 19 * 32 + 30;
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
        verified ? '' : data ? 'Chart mismatch · Local' : 'Local'
      }}</span>
      <button v-if="errors?.length" type="button" class="key" @click="refetch()">Retry</button>
    </header>
    <ScreenScene>
      <section v-if="view !== 'chart'" :id="view" class="matchups">
        <div class="match">
          <div class="picks">
            <button
              class="token"
              type="button"
              :data-type="subject"
              :aria-label="offense ? labels.attack : labels.type"
              @click="editing = offense ? 'attack' : 'type'"
            >
              <TypeEmblem :type="subject" :size="26" />
              <strong>{{ subject }}</strong>
              <small v-if="!offense && second">{{ damage(factor(attacker, first)) }}</small>
              <InstrumentIcon name="chevron-down" :size="16" />
            </button>
            <button
              v-if="!offense"
              type="button"
              class="token"
              :data-type="second ?? undefined"
              :aria-label="labels.type2"
              @click="editing = 'type2'"
            >
              <template v-if="second">
                <TypeEmblem :type="second" :size="26" />
                <strong>{{ second }}</strong>
                <small>{{ damage(factor(attacker, second)) }}</small>
                <InstrumentIcon name="chevron-down" :size="16" />
              </template>
              <template v-else><InstrumentIcon name="plus" :size="18" />Type 2</template>
            </button>
          </div>
          <div class="reading" aria-live="polite">
            <div class="scope" :data-type="target">
              <svg viewBox="0 0 240 240" fill="none" stroke="currentColor" aria-hidden="true">
                <circle cx="120" cy="120" r="111" stroke-dasharray="1.5 4.31" stroke-width="6" />
                <circle
                  cx="120"
                  cy="120"
                  r="101"
                  stroke-dasharray="136 22.65"
                  stroke-width="2"
                  transform="rotate(6 120 120)"
                />
                <path d="M120 3v25m0 184v25M3 120h25m184 0h25" stroke-width="4" />
              </svg>
              <TypeEmblem :type="target" :size="74" />
              <b :class="{ neutral: result === 1 }">{{ damage(result) }}</b>
            </div>
          </div>
          <NavLink
            class="key find"
            :to="{
              path: '/dex',
              query: { type: subject, type2: (!offense && second) || undefined },
            }"
          >
            <InstrumentIcon name="dex" :size="19" />Find species<InstrumentIcon
              name="chevron-right"
              :size="17"
            />
          </NavLink>
        </div>
        <div class="field-grid">
          <h2 class="legend">{{ offense ? 'Damage dealt to' : 'Damage taken from' }}</h2>
          <div class="keypad">
            <button
              v-for="cell in cells"
              :key="cell.type"
              type="button"
              :data-type="cell.type"
              :aria-label="
                (offense
                  ? attacker + ' against ' + cell.type
                  : cell.type + ' against ' + defending.join(' / ')) +
                ' ' +
                damage(cell.multiplier)
              "
              :aria-pressed="target === cell.type"
              @click="offense ? pin(attacker, cell.type) : pin(cell.type, first)"
            >
              <TypeEmblem :type="cell.type" :size="29" />
              <span>{{ cell.type }}</span>
              <b
                v-if="cell.multiplier !== 1 && target !== cell.type"
                :data-factor="cell.multiplier"
                >{{ damage(cell.multiplier) }}</b
              >
              <InstrumentIcon
                class="cursor"
                v-if="target === cell.type"
                name="reticle"
                :size="19"
              />
            </button>
          </div>
        </div>
      </section>
      <section v-else id="chart" class="chart-sheet">
        <div class="calculation" aria-live="polite">
          <template v-if="attack">
            <strong>{{ attack }}</strong> → {{ first }} {{ damage(factor(attack, first)) }}
            <template v-if="second">
              · {{ second }} {{ damage(factor(attack, second)) }} =
              <strong>{{ damage(incoming.multiplier) }}</strong></template
            >
          </template>
          <template v-else>Attacks ↓ · Defenders →</template>
        </div>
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
                  :aria-label="a + ' against ' + d + ' ' + damage(factor(a, d))"
                  @focus="point(a, d)"
                  @click="pin(a, d)"
                  @keydown.enter.prevent="pin(a, d)"
                >
                  {{ factor(a, d) === 1 ? '' : formatMultiplier(factor(a, d)) }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </ScreenScene>
    <ScreenKeys label="Chart view" :keys="views" :selected="view" @select="view = $event" />
    <InstrumentSheet
      v-if="editing"
      :title="labels[editing]"
      class="type-picker"
      @close="editing = null"
    >
      <div class="type-options">
        <button
          class="token"
          v-for="type in options"
          :key="type"
          :data-type="type"
          type="button"
          :aria-pressed="
            type === (editing === 'attack' ? attacker : editing === 'type' ? first : second)
          "
          @click="select(type)"
        >
          <TypeEmblem :type="type" :size="21" />{{ type }}
        </button>
        <button v-if="editing === 'type2'" class="token" type="button" @click="select('')">
          None
        </button>
      </div>
    </InstrumentSheet>
  </section>
</template>
<style src="../../tools.css"></style>
<style scoped>
.type-grid {
  width: 100%;
  table-layout: fixed;
  border-spacing: 0;
  background: var(--panel);
  font-size: 0.8125rem;
}
.type-grid :is(th, td) {
  height: clamp(26px, (100cqh - 210px) / 19, 44px);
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
  min-height: clamp(26px, (100cqh - 210px) / 19, 44px);
  display: flex;
  gap: 2px;
  align-items: center;
  justify-content: center;
  scroll-margin-top: 48px;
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
.chart {
  display: grid;
  height: 100cqh;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 10px;
  padding-block: 12px;
}
.chart .tool-head {
  margin: 0;
  min-height: 44px;
}
.chart .screen-keys {
  width: min(100%, 36rem);
  justify-self: center;
}
.chart :deep(.screen-keys button span) {
  display: inline;
}
.chart-sheet {
  padding: 8px;
}
.calculation {
  text-align: center;
  font: 600 0.875rem/1.5 var(--digits);
  padding-block: 6px 12px;
  text-transform: capitalize;
}
.matchups {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 6fr);
  gap: 4cqw;
  padding: 3cqw;
  align-items: center;
}
.match {
  width: 100%;
  max-width: 27rem;
  justify-self: center;
  display: grid;
  justify-items: center;
  gap: 2cqw;
}
.picks,
.type-options,
.keypad {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.picks {
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
}
.token {
  border-radius: 12px;
  gap: 6px;
  min-height: 54px;
  padding: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font: 700 1.125rem/1.25 var(--display);
  background: var(--glass-face, var(--panel));
  border: 1px dashed var(--rule);
  text-transform: capitalize;
}
.token[data-type] {
  color: var(--chip-ink);
  background: linear-gradient(#fff3, transparent), var(--type-color);
  border: 1px solid var(--type-deep);
  box-shadow: var(--lift), var(--seam);
}
.token small {
  font: 600 0.8125rem var(--digits);
}
.token[aria-pressed='true'] {
  outline: 3px solid var(--ink);
}
.reading {
  width: min(100%, 100cqh - 22rem, 24rem);
  min-width: 12rem;
}
.scope {
  color: var(--type-color);
  position: relative;
  display: grid;
  place-content: center;
  justify-items: center;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, var(--type-deep), var(--rail) 60%, var(--ink-soft));
  box-shadow:
    inset 0 0 0 3px var(--ink-soft),
    inset 0 0 0 4px var(--rail-muted),
    var(--lift);
  container-type: inline-size;
}
.scope > svg:first-child {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0.8;
}
.scope .type-emblem {
  width: 23cqw;
  height: 23cqw;
}
.scope b {
  font: 600 20cqw/1.2 var(--digits);
  color: var(--on-rail);
}
.scope b.neutral {
  font-size: 13cqw;
}
.find {
  width: 100%;
}
.find svg:last-child {
  margin-inline-start: auto;
}
.find svg:first-child {
  margin-inline-end: auto;
}
.field-grid h2 {
  font: 600 0.8125rem var(--digits);
  letter-spacing: 0.06em;
  margin-block-end: 12px;
  color: var(--accent-ink);
}
.keypad button {
  position: relative;
  display: flex;
  align-items: center;
  gap: clamp(4px, 0.65cqw, 12px);
  text-align: start;
  text-transform: capitalize;
  min-height: clamp(56px, (100cqh - 300px) / 6, 90px);
  padding-inline: clamp(7px, 1cqw, 16px);
  font: 700 clamp(0.9375rem, 1.45cqw, 1.25rem)/1.2 var(--display);
  background:
    linear-gradient(
      115deg,
      color-mix(in srgb, var(--type-color) 38%, transparent),
      transparent 74%
    ),
    var(--glass-face);
  border: 1px solid color-mix(in srgb, var(--type-deep) 42%, var(--panel));
  border-radius: 14px;
  box-shadow: var(--seam), var(--lift);
}
.keypad .type-emblem {
  color: var(--type-fg);
}
.keypad b,
.cursor {
  margin-inline-start: auto;
}
.keypad b {
  font-size: 0.875rem;
  padding: 5px;
  border-radius: 6px;
}
.keypad button[aria-pressed='true'] {
  color: var(--on-rail);
  background: linear-gradient(125deg, var(--type-deep), var(--rail) 85%);
  box-shadow:
    inset 0 0 0 2px var(--type-color),
    var(--lift);
}
.keypad [aria-pressed='true'] .type-emblem,
.cursor {
  color: var(--type-color);
}
@container scene (width < 62rem) {
  .matchups {
    gap: 2cqw;
    padding: 2cqw;
  }
  .keypad button {
    flex-direction: column;
    justify-content: center;
  }
  .keypad b,
  .cursor {
    position: absolute;
    top: 3px;
    inset-inline-end: 3px;
    padding: 2px;
    font-size: 0.75rem;
  }
  .token {
    font-size: 0.9375rem;
    gap: 3px;
    flex-wrap: wrap;
  }
  .picks .token {
    min-height: 76px;
  }
  .token small {
    width: 100%;
  }
  .picks {
    align-items: stretch;
  }
}
@container scene (width < 42rem) {
  .matchups {
    grid-template-columns: minmax(0, 1fr);
    padding: 10px;
    gap: 8px;
    align-content: center;
  }
  .match {
    grid-template-columns: minmax(0, 1fr) 104px;
    gap: 6px;
    max-width: none;
  }
  .reading {
    width: 100%;
    min-width: 0;
    grid-column: 2;
    grid-row: 1/3;
  }
  .picks .token {
    font-size: 0.8125rem;
    min-height: 58px;
  }
  .token .type-emblem {
    width: 18px;
    height: 18px;
  }
  .token .instrument:last-child {
    display: none;
  }
  .token small {
    font-size: 0.6875rem;
  }
  .keypad,
  .picks {
    gap: 4px;
  }
  .field-grid h2 {
    margin-block: 2px 7px;
    text-align: center;
    font-size: 0.75rem;
  }
  .keypad button {
    gap: 2px;
    font-size: 0.8125rem;
    min-height: clamp(48px, (100cqh - 316px) / 6, 72px);
    border-radius: 9px;
    padding-inline: 2px;
  }
  .keypad .type-emblem {
    width: 22px;
    height: 22px;
  }
  .keypad b {
    font-size: 0.6875rem;
  }
}
@container scene (width < 20rem) {
  .match {
    grid-template-columns: minmax(0, 1fr) 84px;
  }
  .token {
    flex-direction: column;
    gap: 0;
  }
  .keypad .type-emblem {
    width: 18px;
    height: 18px;
  }
  .keypad b,
  .cursor {
    top: 1px;
    inset-inline-end: 1px;
  }
}
@media (max-width: 48rem) {
  .chart {
    padding-block: 6px;
    gap: 6px;
  }
  .chart .tool-head {
    min-height: 34px;
  }
  .chart .tool-meta {
    font-size: 0.6875rem;
  }
  .chart .type-options {
    gap: 4px;
  }
  .type-options .token {
    font-size: 0.8125rem;
    flex-wrap: wrap;
    gap: 2px;
  }
  .type-grid .cell {
    min-height: 44px;
  }
}
</style>
