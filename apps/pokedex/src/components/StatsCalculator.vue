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
const limits = { iv: 31, ev: 252 };
const training = ref(statColumns.map(() => ({ iv: limits.iv, ev: 0 })));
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
      multiplier,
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
  const value = Math.min(limits[key], Math.max(0, Math.trunc(input.valueAsNumber || 0)));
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
      <div v-if="selected" class="tuning">
        <div class="tune-head">
          <output><span>{{ selected.label }}</span> {{ selected.result }}</output>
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
          <div class="nature">
            Nature
            <b :data-factor="selected.multiplier">{{
              selected.field === 'hp'
                ? 'No effect'
                : selected.multiplier > 1
                  ? '+10%'
                  : selected.multiplier < 1
                    ? '−10%'
                    : 'Neutral'
            }}</b>
          </div>
          <DexSelect
            aria-label="Nature"
            :model-value="chosen"
            :options="natures"
            searchable
            :disabled="selected.field === 'hp'"
            @update:model-value="chosen = String($event)"
          />
        </div>
        <div class="slider" v-for="(max, key) in limits" :key="key">
          <label :for="'points-' + key">{{ key.toUpperCase() }}</label>
          <input
            type="number"
            inputmode="numeric"
            :id="'points-' + key"
            min="0"
            :max="max"
            :value="selected.settings[key]"
            @input="tune($event, key)"
          />
          <button
            type="button"
            :aria-label="'Set ' + key.toUpperCase() + ' to 0'"
            @click="selected.settings[key] = 0"
          >
            0
          </button>
          <input
            type="range"
            :style="{ '--fill': (selected.settings[key] / max) * 100 + '%' }"
            min="0"
            :max="max"
            :aria-label="'Adjust ' + key.toUpperCase()"
            :value="selected.settings[key]"
            @input="tune($event, key)"
            @touchstart.stop
            @touchend.stop
          />
          <button
            type="button"
            :aria-label="'Set ' + key.toUpperCase() + ' to ' + max"
            @click="selected.settings[key] = max"
          >
            {{ max }}
          </button>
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
  gap: clamp(10px, 2cqh, 20px);
}
.profile-view :deep(.stat-radar) {
  width: min(100%, 54cqh, 100cqh - 9.5rem, 28rem);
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
table {
  table-layout: fixed;
  text-align: end;
  border-spacing: 0 clamp(2px, 0.5cqh, 4px);
  width: 100%;
  font: 500 0.875rem/1.2 var(--digits);
  margin-block: 4px clamp(6px, 1.2cqh, 10px);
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
  --ring: var(--contact);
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
  height: clamp(34px, calc((100cqh - 24rem) / 6), 54px);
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
  --ring-offset: 1px;
  container: tuning / inline-size;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: clamp(4px, 0.9cqh, 8px) 22px;
  padding: clamp(8px, 1.4cqh, 12px) 16px;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--type-fg) 38%, var(--panel));
  background:
    linear-gradient(
      110deg,
      color-mix(in srgb, var(--type-color) 13%, transparent),
      transparent 75%
    ),
    var(--glass-face);
  box-shadow:
    inset 0 1px #ffffff30,
    var(--lift);
}
.tune-head {
  grid-column: 1/-1;
  gap: 8px;
  padding-bottom: clamp(4px, 0.8cqh, 8px);
  border-bottom: 1px solid var(--divider);
}
.tune-head :deep(.dex-select) {
  width: min(34%, 11rem);
}
.tune-head :deep(.trigger) {
  --ring-offset: 1px;
  box-shadow: none;
  border-radius: 10px;
  background-color: var(--glass-face);
}
.tune-head :deep(.trigger:disabled) {
  opacity: 1;
  color: var(--muted);
  border-color: var(--divider);
  background: var(--inset);
}
.nature {
  display: grid;
  justify-items: center;
  gap: 2px;
  margin-inline-start: auto;
  font: 600 0.75rem/1.2 var(--body);
  color: var(--muted);
  white-space: nowrap;
}
.nature b {
  font: 600 0.75rem/1.2 var(--digits);
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--inset);
}
.nature [data-factor='1.1'] {
  color: var(--damage-resist);
  background: color-mix(in srgb, currentColor 7%, var(--panel));
}
.nature [data-factor='0.9'] {
  color: var(--damage-weak);
  background: color-mix(in srgb, currentColor 7%, var(--panel));
}
output {
  display: flex;
  align-items: center;
  gap: 9px;
  font: 600 1.625rem/1.2 var(--digits);
  white-space: nowrap;
}
output span {
  padding: 5px 10px;
  font: 700 1rem/1.2 var(--display);
  color: var(--chip-ink);
  border-radius: 8px;
  background: var(--glass), var(--type-color);
}
.help {
  color: var(--muted);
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
  min-width: 0;
  font: 600 0.875rem var(--digits);
  gap: 7px;
}
.slider input[type='number'] {
  width: 3.25rem;
  text-align: center;
  font-family: var(--digits);
  appearance: textfield;
}
.slider input::-webkit-inner-spin-button,
.slider input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
.slider button {
  min-width: 2rem;
  min-height: 32px;
  padding-inline: 6px;
  border-radius: 10px;
  background: var(--inset);
  color: var(--ink);
  border: 1px solid color-mix(in srgb, var(--rule) 58%, var(--panel));
  font-size: 0.8125rem;
}
.slider input[type='range'] {
  --track: linear-gradient(
    to right,
    var(--type-color) var(--fill),
    var(--control-plate) var(--fill)
  );
  --thumb: radial-gradient(circle, var(--type-color) 47%, var(--type-deep) 52%);
  flex: 1;
  min-width: 0;
  height: clamp(36px, 5cqh, var(--hit));
  margin: 0;
  padding: 0;
  appearance: none;
  background: none;
  cursor: pointer;
  touch-action: pan-y;
}
.slider input::-webkit-slider-runnable-track {
  height: 8px;
  border-radius: 8px;
  background: var(--track);
  box-shadow: inset 0 0 0 1px var(--muted);
}
.slider input::-moz-range-track {
  height: 8px;
  border-radius: 8px;
  background: var(--track);
  box-shadow: inset 0 0 0 1px var(--muted);
}
.slider input::-webkit-slider-thumb {
  appearance: none;
  width: 20px;
  height: 20px;
  margin-top: -6px;
  border-radius: 50%;
  background: var(--thumb);
  box-shadow: var(--lift);
}
.slider input::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 50%;
  background: var(--thumb);
  box-shadow: var(--lift);
}
.slider input[type='range']:focus-visible {
  outline: none;
}
.slider input:focus-visible::-webkit-slider-thumb {
  outline: 3px solid var(--ring);
  outline-offset: 2px;
}
.slider input:focus-visible::-moz-range-thumb {
  outline: 3px solid var(--ring);
  outline-offset: 2px;
}
@media (hover: hover) and (pointer: fine) {
  tbody:not(.selected):hover :is(th, td) {
    background: var(--panel);
    color: var(--accent-ink);
  }
  .slider button:hover {
    color: var(--accent-ink);
    background: var(--panel);
    border-color: currentColor;
  }
}
@container tuning (width < 34rem) {
  .slider {
    gap: 4px;
  }
  .slider button {
    min-width: 28px;
    padding-inline: 4px;
  }
  .slider input[type='number'] {
    width: 3rem;
  }
}
@container tuning (width < 22rem) {
  .tune-head {
    gap: 4px;
  }
  .tune-head :deep(.trigger) {
    gap: 2px;
    padding-inline: 6px;
    font-size: 0.8125rem;
  }
  output {
    font-size: 1.125rem;
    gap: 5px;
  }
  output span {
    padding: 4px 6px;
    font-size: 0.875rem;
  }
  .nature,
  .nature b {
    font-size: 0.6875rem;
    padding-inline: 2px;
  }
  .help {
    min-width: 30px;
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
    padding: 5px 10px;
    gap: 3px 14px;
  }
  .tune-head {
    padding-bottom: 2px;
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
    gap: 4px 16px;
  }
  .bar {
    gap: 3px;
  }
}
@container scene (width < 30rem) {
  table {
    font-size: 0.8125rem;
    border-spacing: 0 2px;
    margin-block: 0 4px;
  }
  tbody button {
    height: clamp(34px, calc((100cqh - 26.5rem) / 6), 44px);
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
  .bar .segment-meter {
    --step: 20%;
  }
  footer {
    margin-bottom: 4px;
  }
  .tuning {
    grid-template-columns: minmax(0, 1fr);
    gap: 3px 8px;
    padding: 6px 8px;
  }
  .tune-head {
    padding-bottom: 4px;
  }
  .slider input[type='number'] {
    min-height: 36px;
    padding-block: 2px;
  }
  .slider input[type='range'] {
    height: 36px;
  }
}
@container lcd (height < 36rem) and (width < 30rem) {
  .console header .segments button {
    min-height: 34px;
  }
  .console thead th {
    height: 18px;
  }
  .console tbody button {
    height: 28px;
  }
  .console .tuning {
    padding: 4px 8px;
    gap: 2px 6px;
  }
  .console .tune-head {
    padding-bottom: 2px;
  }
  .console .tune-head :deep(.trigger) {
    min-height: 34px;
  }
  .console .slider input[type='number'] {
    min-height: 30px;
  }
  .console .slider input[type='range'] {
    height: 30px;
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
    .calculator {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-content: center;
      gap: 0 12px;
    }
    .console,
    header {
      display: contents;
    }
    .profile-view {
      grid-area: 1 / 2;
    }
    header .eyebrow {
      grid-area: 1 / 1;
    }
    .tuning,
    table {
      grid-column: 1 / -1;
    }
    .console table {
      margin-bottom: 0;
    }
    tbody button {
      height: clamp(40px, 100cqh - 32rem, 44px);
    }
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .console td strong {
    line-height: 1.2;
  }
}
</style>
