<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { calculateStat, statBoundsAtLevel } from '../../shared/type-chart.js';
import { statTier, statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import DexSelect from './DexSelect.vue';
import StatRadar from './StatRadar.vue';

const props = defineProps<{
  readonly stats: unknown;
  readonly total?: number;
  readonly rank?: number;
  readonly percentile?: number;
}>();
const level = ref(50);
const active = ref('hp');
const expanded = ref('');
const training = ref(statColumns.map(() => ({ iv: 31, ev: 0 })));
const natureStats = statColumns.filter(({ field }) => field !== 'hp');
const natures = [
  ['Hardy', 'Lonely', 'Adamant', 'Naughty', 'Brave'],
  ['Bold', 'Docile', 'Impish', 'Lax', 'Relaxed'],
  ['Modest', 'Mild', 'Bashful', 'Rash', 'Quiet'],
  ['Calm', 'Gentle', 'Careful', 'Quirky', 'Sassy'],
  ['Timid', 'Hasty', 'Jolly', 'Naive', 'Serious'],
]
  .flatMap((names, up) =>
    names.map((label, down) => {
      const boost = natureStats[up]!;
      const cut = natureStats[down]!;
      return {
        label,
        value: label,
        boost: boost.field,
        cut: cut.field,
        meta: up === down ? 'Neutral' : '+' + boost.label + ' / −' + cut.label,
      };
    }),
  )
  .toSorted((a, b) => a.label.localeCompare(b.label));
const chosen = ref('Hardy');
const nature = computed(() => natures.find(({ value }) => value === chosen.value)!);

const rows = computed(() =>
  statColumns.map(({ field, label }, i) => {
    const base = statValue(props.stats, field) ?? 0;
    const settings = training.value[i]!;
    const { boost, cut } = nature.value;
    const multiplier = boost === cut ? 1 : field === boost ? 1.1 : field === cut ? 0.9 : 1;
    const { min, max } = statBoundsAtLevel(field, base, level.value);
    return {
      field,
      label,
      base,
      settings,
      min,
      max,
      result: calculateStat(field, base, level.value, settings.iv, settings.ev, multiplier),
    };
  }),
);
const selected = computed(() => rows.value.find((row) => row.field === active.value));
const bst = computed(() => props.total ?? rows.value.reduce((sum, row) => sum + row.base, 0));
function update(event: Event, settings: { iv: number; ev: number }, key: 'iv' | 'ev') {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const value = Math.min(
    key === 'iv' ? 31 : 252,
    Math.max(0, Math.trunc(input.valueAsNumber || 0)),
  );
  settings[key] = value;
  if (input.value) input.value = String(value);
}
function toggle(field: string) {
  active.value = field;
  expanded.value = expanded.value === field ? '' : field;
}
</script>

<template>
  <section class="calculator">
    <header>
      <h2>Base stats</h2>
      <div class="segments" role="group" aria-label="Level">
        <button
          v-for="n in [50, 100]"
          :key="n"
          type="button"
          :aria-pressed="level === n"
          @click="level = n"
        >
          Lv. {{ n }}
        </button>
      </div>
    </header>
    <div class="calculation">
      <div>
        <StatRadar :stats="props.stats" :active="active" interactive @select="active = $event" />
        <p class="reading" aria-live="polite" v-if="selected">
          {{ selected.label }} {{ selected.base }} · {{ selected.min }}–{{ selected.max }}
        </p>
      </div>
      <table data-testid="base-stats">
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col">Base</th>
            <th scope="col">Min</th>
            <th scope="col">Max</th>
          </tr>
        </thead>
        <tbody
          v-for="row in rows"
          :key="row.field"
          :class="{ selected: active === row.field }"
          @pointerenter="active = row.field"
        >
          <tr>
            <th scope="row">
              <button
                type="button"
                :aria-expanded="expanded === row.field"
                :aria-label="'Calculate ' + row.field"
                @focus="active = row.field"
                @click="toggle(row.field)"
              >
                {{ row.label }}
                <span aria-hidden="true">{{ expanded === row.field ? '−' : '+' }}</span>
              </button>
            </th>
            <td>
              <div class="bar">
                <b :data-testid="'stat-' + row.field">{{ row.base }}</b
                ><span
                  ><i
                    :style="{
                      width: (row.base / 255) * 100 + '%',
                      background: 'var(--stat-' + statTier(row.base) + ')',
                    }"
                  ></i
                ></span>
              </div>
            </td>
            <td>{{ row.min }}</td>
            <td>{{ row.max }}</td>
          </tr>
          <tr v-if="expanded === row.field">
            <td colspan="4">
              <div class="tuning">
                <label
                  >IV<input
                    type="number"
                    min="0"
                    max="31"
                    :value="row.settings.iv"
                    @input="update($event, row.settings, 'iv')"
                /></label>
                <label
                  >EV<input
                    type="number"
                    min="0"
                    max="252"
                    :value="row.settings.ev"
                    @input="update($event, row.settings, 'ev')"
                /></label>
                <div class="nature">
                  Nature
                  <DexSelect
                    aria-label="Nature"
                    :model-value="chosen"
                    :options="natures"
                    searchable
                    :disabled="row.field === 'hp'"
                    @update:model-value="chosen = String($event)"
                  />
                </div>
                <output>{{ row.label }} {{ row.result }}</output>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer>
      <strong>BST {{ bst }}</strong><span v-if="props.rank">National rank #{{ props.rank }}</span
      ><span v-if="props.percentile !== undefined">Percentile {{ props.percentile }}</span>
    </footer>
    <p class="hint">Modern rules · Individual stat limits</p>
  </section>
</template>

<style scoped>
.calculator {
  container: calc-stats / inline-size;
  min-width: 0;
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
h2 {
  font: 700 var(--section-size)/1.25 var(--display);
  margin: 0;
}
footer {
  border-top: 1px solid var(--divider);
  padding-top: 10px;
  font: 500 0.8125rem var(--digits);
  margin-top: 12px;
}
footer strong {
  font-size: 1.125rem;
}
.calculation {
  display: grid;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
}
@container calc-stats (min-width: 30rem) {
  .calculation {
    grid-template-columns: minmax(180px, 38%) minmax(0, 1fr);
  }
}
.reading,
.hint {
  font-size: 0.8125rem;
  color: var(--muted);
  margin: 10px 0 0;
}
.reading {
  text-align: center;
  font: 600 0.8125rem var(--digits);
  color: var(--key);
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: right;
  font: 500 0.875rem var(--digits);
}
th:first-child {
  text-align: left;
}
th,
td {
  padding: 0 5px;
  height: 48px;
  border-bottom: 1px solid var(--divider);
}
thead th {
  height: 30px;
  color: var(--muted);
  font: 600 0.75rem var(--body);
}
thead th:nth-child(2) {
  text-align: left;
}
th button {
  min-height: 44px;
  text-align: left;
  width: 100%;
}
th button span {
  color: var(--key);
}
.bar {
  display: flex;
  align-items: center;
  gap: 6px;
}
.bar b {
  min-width: 3ch;
}
.bar span {
  background: var(--rail);
  padding: 2px;
  border-radius: 4px;
  width: 100%;
  min-width: 32px;
}
.bar i {
  display: block;
  height: 8px;
  border-radius: 2px;
}
tbody.selected {
  background: color-mix(in srgb, var(--key) 7%, transparent);
  color: var(--key);
}
.tuning {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
  text-align: left;
  padding: 10px 0;
  color: var(--ink);
}
label,
.nature {
  font: 600 0.75rem var(--body);
  flex: 1 0 58px;
}
.nature {
  flex: 2 1 118px;
  min-width: 110px;
}
input {
  display: block;
  min-height: 44px;
  width: 100%;
  min-width: 58px;
  background: var(--panel);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 4px;
}
output {
  color: var(--key);
  font-size: 1rem;
  min-width: 8ch;
  padding-bottom: 10px;
}
</style>
