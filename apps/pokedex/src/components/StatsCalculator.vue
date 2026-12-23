<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { calculateStat, statBoundsAtLevel } from '../../shared/type-chart.js';
import { useSheets } from '../sheet.js';
import { statTier, statValue } from '../dex-index.js';
import { statColumns } from '../dex-query.js';
import DexSelect from './DexSelect.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import SegmentMeter from './SegmentMeter.vue';
import StatRadar from './StatRadar.vue';

const props = defineProps<{
  readonly stats: unknown;
  readonly total?: number;
  readonly rank?: number;
  readonly percentile?: number;
}>();
const level = ref(50);
const active = ref('attack');
const sheets = useSheets();
const rules = computed(() => sheets.sheet.value === 'stat-rules');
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
function tune(event: Event, key: 'iv' | 'ev') {
  if (selected.value) update(event, selected.value.settings, key);
}
</script>

<template>
  <section class="calculator" aria-label="Stat calculator">
    <div class="profile-view">
      <StatRadar :stats="props.stats" :active="active" interactive @select="active = $event" />
      <footer>
        <strong>BST {{ bst }}</strong>
        <span v-if="props.rank">Rank #{{ props.rank }}</span>
        <span v-if="props.percentile !== undefined">Percentile {{ props.percentile }}</span>
      </footer>
    </div>
    <div class="console">
      <header>
        <h2 class="eyebrow">Base stats</h2>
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
      <table data-testid="base-stats">
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col">Base</th>
            <th scope="col">Range</th>
            <th scope="col">Trained</th>
          </tr>
        </thead>
        <tbody v-for="row in rows" :key="row.field" :class="{ selected: active === row.field }">
          <tr>
            <th scope="row">
              <button
                type="button"
                :aria-pressed="active === row.field"
                :aria-label="'Calculate ' + row.field"
                @click="active = row.field"
              >
                {{ row.label }}
              </button>
            </th>
            <td>
              <div class="bar">
                <b :data-testid="'stat-' + row.field">{{ row.base }}</b>
                <SegmentMeter
                  :value="row.base"
                  :max="255"
                  :style="{ '--meter-color': 'var(--stat-' + statTier(row.base) + ')' }"
                />
              </div>
            </td>
            <td :class="{ reading: active === row.field }">{{ row.min }}–{{ row.max }}</td>
            <td><strong>{{ row.result }}</strong></td>
          </tr>
        </tbody>
      </table>
      <div v-if="selected" class="tuning rail">
        <div class="tune-head">
          <output>{{ selected.label }} {{ selected.result }}</output>
          <button
            type="button"
            class="icon-key help"
            aria-label="Stat rules"
            title="Stat rules"
            aria-haspopup="dialog"
            @click="sheets.open('stat-rules')"
          >
            <span>?</span>
          </button>
          <DexSelect
            aria-label="Nature"
            :model-value="chosen"
            :options="natures"
            searchable
            :disabled="selected.field === 'hp'"
            @update:model-value="chosen = String($event)"
          />
        </div>
        <div class="slider" v-for="key in ['iv', 'ev'] as const" :key="key">
          <label :for="'points-' + key">{{ key.toUpperCase() }}</label>
          <input
            type="number"
            :id="'points-' + key"
            min="0"
            :max="key === 'iv' ? 31 : 252"
            :value="selected.settings[key]"
            @input="tune($event, key)"
          />
          <input
            type="range"
            min="0"
            :max="key === 'iv' ? 31 : 252"
            :aria-label="'Adjust ' + key.toUpperCase()"
            :value="selected.settings[key]"
            @input="tune($event, key)"
            @touchstart.stop
            @touchend.stop
          />
        </div>
      </div>
    </div>
    <InstrumentSheet v-if="rules" title="Stat rules" @close="sheets.close()">
      <p>Each range uses modern rules for one stat at level {{ level }}.</p>
      <dl class="limits">
        <dt>Minimum</dt>
        <dd>0 IV · 0 EV · Hindering nature</dd>
        <dt>Maximum</dt>
        <dd>31 IV · 252 EV · Beneficial nature</dd>
      </dl>
      <p>Nature never changes HP. Every four EVs add one point before level scaling.</p>
    </InstrumentSheet>
  </section>
</template>

<style scoped>
.calculator {
  display: grid;
  grid-template-columns: minmax(0, 43fr) minmax(0, 57fr);
  align-items: center;
  gap: 4cqw;
  width: 100%;
  padding-inline: 1.5cqw;
  height: 100%;
}
.profile-view {
  display: grid;
  align-content: center;
  gap: 20px;
}
.profile-view :deep(.stat-radar) {
  width: min(100%, 58cqh, 30rem);
  border-radius: 50%;
  background:
    radial-gradient(circle closest-side, var(--glass-face) 50%, transparent 95%),
    radial-gradient(circle closest-side, transparent 70%, var(--aura) 70.25%, transparent 71%),
    repeating-conic-gradient(from 2deg, var(--divider) 0 0.6deg, transparent 0.6deg 5deg);
  box-shadow:
    inset 0 0 0 1px var(--divider),
    0 0 0 5px var(--glass-face),
    0 0 0 6px var(--divider);
}
.profile-view :deep(.grid) {
  stroke: var(--accent-ink);
}
.profile-view :deep(text) {
  fill: var(--ink);
  paint-order: stroke;
  stroke: var(--paper);
  stroke-width: 4px;
  stroke-linejoin: round;
}
.console {
  min-width: 0;
}
header,
footer,
.tune-head,
.slider,
.bar {
  display: flex;
  align-items: center;
  gap: 12px;
}
header,
footer {
  justify-content: space-between;
}
footer {
  background: var(--glass-face);
  padding: 12px;
  border-radius: 12px;
  font: 600 0.8125rem var(--digits);
}
footer strong {
  font-size: 1.0625rem;
  color: var(--accent-ink);
}
header .segments {
  background: var(--glass-face);
}
header .segments button[aria-pressed='true'] {
  background: var(--rail);
  color: var(--signal);
}
table {
  table-layout: fixed;
  text-align: end;
  border-spacing: 0 4px;
  width: 100%;
  font: 500 0.875rem/1.2 var(--digits);
  margin-block: 6px 12px;
}
thead th {
  height: 24px;
  color: var(--muted);
  font: 600 0.8125rem var(--body);
}
th,
td {
  padding: 0 10px;
}
th:first-child {
  width: 4.5rem;
  text-align: start;
}
th:nth-child(2) {
  text-align: start;
}
th:nth-child(3) {
  width: 6.5rem;
}
th:nth-child(4) {
  width: 5.5rem;
}
tbody tr {
  position: relative;
  color: var(--ink);
}
tbody :is(th, td) {
  background: var(--glass-face);
}
tbody.selected tr {
  color: var(--on-rail);
}
tbody.selected :is(th, td) {
  background: var(--rail);
}
tbody.selected strong {
  color: var(--signal);
}
tbody th {
  border-radius: 10px 0 0 10px;
}
tbody.selected th {
  box-shadow: inset 4px 0 var(--type-color);
}
tbody td:last-child {
  border-radius: 0 10px 10px 0;
}
tbody button {
  height: clamp(44px, 6.25cqh, 60px);
  min-width: var(--hit);
  text-align: start;
  font: 700 1rem var(--display);
}
tbody button::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 10px;
}
tbody button:active {
  transform: none;
}
@media (prefers-reduced-motion: no-preference) {
  tbody:has(button:active) tr {
    transform: scale(0.99);
  }
}
td strong {
  font: 600 1.25rem var(--digits);
}
.bar b {
  min-width: 3ch;
}
.bar .segment-meter {
  flex: 1;
  --meter-height: 15px;
  --step: 5%;
}
.tuning {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: 8px 18px;
  padding: 14px 18px;
  border-radius: 16px;
  box-shadow: var(--seam), var(--lift);
  background: linear-gradient(135deg, var(--ink-soft), var(--rail) 62%);
}
.tune-head {
  grid-column: 1/-1;
}
.tune-head :deep(.dex-select) {
  margin-inline-start: auto;
  width: min(43%, 13rem);
  color: var(--ink);
}
.tune-head :deep(.trigger) {
  --ring-offset: 1px;
}
output {
  color: var(--signal);
  font: 700 1.625rem/1.2 var(--display);
  white-space: nowrap;
}
.help {
  color: var(--rail-muted);
}
.help span {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  font: 600 0.8125rem var(--digits);
}
.limits {
  display: grid;
  gap: 4px;
  padding-block: 14px;
}
.limits dt {
  font-weight: 700;
}
.limits dd + dt {
  margin-top: 8px;
}
.slider {
  font: 600 0.875rem var(--digits);
  gap: 6px;
}
.slider input[type='number'] {
  width: 4rem;
  padding: 4px;
  text-align: center;
  font-family: var(--digits);
  --ring-offset: 1px;
}
.slider input[type='range'] {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: var(--hit);
  margin: 0;
  padding: 0;
  background: none;
  border: 0;
  cursor: pointer;
  accent-color: var(--signal);
  touch-action: pan-y;
}
@media (hover: hover) and (pointer: fine) {
  tbody:not(.selected):hover :is(th, td) {
    background: var(--panel);
    color: var(--accent-ink);
  }
  .slider input:hover {
    outline: 2px solid var(--signal);
    outline-offset: 1px;
  }
}
@container scene (width < 60rem) {
  .calculator {
    gap: 2cqw;
    padding: 0;
    grid-template-columns: minmax(0, 37fr) minmax(0, 63fr);
  }
  footer {
    flex-wrap: wrap;
    gap: 6px;
  }
  th,
  td {
    padding-inline: 6px;
  }
  th:first-child {
    width: 3.75rem;
  }
  th:nth-child(3) {
    width: 5.25rem;
  }
  th:nth-child(4) {
    width: 4.5rem;
  }
}
@container lcd (height < 45rem) {
  .tuning {
    padding: 7px 12px;
    gap: 3px 12px;
  }
  table {
    margin-block: 0 5px;
    border-spacing: 0 2px;
  }
  .profile-view :deep(.stat-radar) {
    width: min(100%, 57cqh, 100cqh - 17rem);
  }
}
@container scene (width < 48rem) {
  .calculator {
    display: block;
  }
  .profile-view :deep(.stat-radar) {
    display: none;
  }
  footer {
    padding: 6px;
    margin-bottom: 10px;
    font-size: 0.75rem;
  }
  footer strong {
    font-size: 0.875rem;
  }
  .tuning {
    padding: 10px;
    gap: 4px;
  }
  .bar {
    gap: 3px;
  }
}
@container scene (width < 30rem) {
  table {
    font-size: 0.8125rem;
    border-spacing: 0 2px;
    margin-block: 0 6px;
  }
  th,
  td {
    padding-inline: 4px;
  }
  th:first-child {
    width: 3.25rem;
    padding-inline-start: 7px;
  }
  th:nth-child(3) {
    width: 4.125rem;
  }
  th:nth-child(4) {
    width: 3.875rem;
  }
  thead th {
    font-size: 0.75rem;
  }
  td strong {
    font-size: 1.0625rem;
  }
  .tune-head {
    gap: 6px;
  }
  output {
    font-size: 1.125rem;
  }
  .bar .segment-meter {
    --step: 20%;
  }
  .slider {
    gap: 3px;
  }
  footer {
    margin-bottom: 4px;
  }
  .tuning {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px 8px;
    padding: 7px;
  }
  .slider input[type='number'] {
    width: 3.25rem;
  }
}
@container lcd (height < 41rem) or (width < 32rem) {
  .calculator footer {
    margin-bottom: 0;
    padding-block: 4px;
  }
  .console table {
    border-spacing: 0 1px;
    margin-block: 0 4px;
  }
  .console .tuning {
    padding-block: 5px;
    row-gap: 2px;
  }
  @container scene (36rem <= width < 48rem) {
    .console table {
      margin-bottom: 0;
    }
    .tuning {
      grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr));
      column-gap: 12px;
    }
    .tune-head {
      grid-column: auto;
      gap: 4px;
    }
    output {
      font-size: 1.25rem;
    }
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .console td strong {
    line-height: 1.2;
  }
}
</style>
