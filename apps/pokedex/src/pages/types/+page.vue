<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { useRoute, useRouter } from 'vue-router';
import { TYPE_NAMES } from '../../../data/compact.js';
import {
  buildFullTypeChart,
  computeTypeDefenses,
  formatMultiplier,
  normalizeTypeName,
  typeEffectiveness,
  type PokemonTypeName,
} from '../../../shared/type-chart.js';
import ScreenScene from '../../components/ScreenScene.vue';
import ScreenKeys from '../../components/ScreenKeys.vue';
import InstrumentSheet from '../../components/InstrumentSheet.vue';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';
import TypeProfile from '../../components/TypeProfile.vue';
import TypeMatchups from '../../components/TypeMatchups.vue';
import TypeChart from '../../documents/TypeChart.gql';
import { queryValue } from '../../query-value.js';
import { useSheets } from '../../sheet.js';
import { useFlammeTelemetry } from '../../telemetry.js';

const { data, errors, refetch } = useQuery(TypeChart);
const telemetry = useFlammeTelemetry();
const route = useRoute();
const router = useRouter();
const chart = buildFullTypeChart();
const verified = computed(() => {
  const cells = data.value?.typeChart;
  if (cells?.length !== chart.length) return false;
  const lookup = new Map(
    cells.map((cell) => [
      cell.attack.toLowerCase() + '/' + cell.defense.toLowerCase(),
      cell.multiplier,
    ]),
  );
  return chart.every(
    ({ attack, defense, multiplier }) => lookup.get(attack + '/' + defense) === multiplier,
  );
});
const readType = (key: string) => normalizeTypeName(queryValue(route.query[key]) ?? '');
const attack = computed(() => readType('attack'));
const first = computed(() => readType('type') ?? (attack.value ? 'grass' : 'fire'));
const second = computed(() => {
  const other = readType('type2') ?? (!readType('type') && !attack.value ? 'flying' : null);
  return other === first.value ? null : other;
});
const types = computed(() => (second.value ? [first.value, second.value] : [first.value]));
const defenses = computed(() => computeTypeDefenses(types.value));
const groups = computed(
  () =>
    [
      {
        name: 'Weak to',
        icon: 'moves',
        cells: defenses.value
          .filter((d) => d.multiplier > 1)
          .toSorted((a, b) => b.multiplier - a.multiplier),
      },
      {
        name: 'Resists or blocks',
        icon: 'abilities',
        cells: defenses.value
          .filter((d) => d.multiplier < 1)
          .toSorted((a, b) => a.multiplier - b.multiplier),
      },
    ] as const,
);
const incoming = computed(() => defenses.value.find((d) => d.type === attack.value));
const contributions = computed(() => {
  const move = attack.value;
  if (!move || !second.value) return [];
  const factors = types.value.map((type) => typeEffectiveness(move, type));
  return factors.includes(1) ? [] : factors.map(formatMultiplier);
});
const coverage = computed(() =>
  types.value.map((type) => ({
    type,
    targets: TYPE_NAMES.filter((target) => typeEffectiveness(type, target) > 1),
  })),
);
const add = ref(false);
const sheets = useSheets();
const pairing = computed(() => sheets.sheet.value === 'pairings');
function select(type: PokemonTypeName, other: PokemonTypeName | null) {
  add.value = false;
  void sheets.close().then(() => commit(attack.value, type, other));
}
function pick(type: PokemonTypeName) {
  if (add.value) {
    select(first.value, type);
  } else {
    void commit(attack.value, type, null);
  }
}
const partners = computed(() => {
  const weaknesses = computeTypeDefenses([first.value]).filter((entry) => entry.multiplier > 1);
  return TYPE_NAMES.filter((type) => type !== first.value)
    .map((type) => {
      const covered = weaknesses
        .filter((entry) => typeEffectiveness(entry.type, type) < 1)
        .map((entry) => entry.type);
      const remaining = computeTypeDefenses([first.value, type]).filter(
        (entry) => entry.multiplier > 1,
      );
      return {
        type,
        covered,
        remaining,
        quad: remaining.filter((entry) => entry.multiplier === 4).length,
      };
    })
    .filter((p) => p.covered.length)
    .toSorted(
      (a, b) =>
        b.covered.length - a.covered.length ||
        a.remaining.length - b.remaining.length ||
        a.quad - b.quad,
    );
});
const view = computed(() => (queryValue(route.query['view']) === 'chart' ? 'chart' : 'matchups'));
const defending = computed(
  () => view.value === 'chart' && queryValue(route.query['side']) === 'defense',
);
const active = computed(() =>
  view.value === 'chart' && !defending.value ? (attack.value ?? first.value) : first.value,
);
watch(
  [active, second, view],
  () =>
    telemetry.setActiveSpecimenTypes(active.value, view.value === 'chart' ? null : second.value),
  {
    immediate: true,
  },
);
function commit(
  a: PokemonTypeName | null,
  d: PokemonTypeName,
  other: PokemonTypeName | null,
  defense = defending.value,
) {
  return router
    .replace({
      query: {
        ...route.query,
        attack: a ?? undefined,
        type: d,
        type2: other && other !== d ? other : undefined,
        side: defense ? 'defense' : undefined,
      },
    })
    .then((failure) => {
      if (!failure) telemetry.recordLocalRead();
      return failure;
    });
}
function damage(value: number) {
  return value === 1 ? 'Neutral' : formatMultiplier(value);
}
const views = [
  { id: 'matchups', label: 'Matchups', icon: 'moves' },
  { id: 'chart', label: 'Full chart', icon: 'types' },
] as const;
const root = shallowRef<HTMLElement | null>(null);
async function show(id: string, keyboard: boolean, move = attack.value) {
  add.value = false;
  if (view.value !== id) {
    await router.push({
      query: {
        ...route.query,
        type: first.value,
        type2: second.value ?? undefined,
        attack: move ?? undefined,
        view: id === 'chart' ? 'chart' : undefined,
        side: undefined,
      },
    });
  }
  if (keyboard) {
    await nextTick();
    root.value
      ?.querySelector<HTMLElement>(
        id === 'chart'
          ? '.selector [aria-pressed="true"]'
          : '.keypad [data-type="' + first.value + '"]',
      )
      ?.focus();
  }
}
function editSlot(secondary: boolean) {
  if (secondary && second.value) {
    add.value = false;
    void commit(attack.value, first.value, null);
    return;
  }
  add.value = secondary;
  root.value
    ?.querySelector<HTMLElement>('.keypad [data-type="' + first.value + '"]')
    ?.focus({ preventScroll: true });
}
function testAttack(type: PokemonTypeName) {
  void commit(attack.value === type ? null : type, first.value, second.value);
}
</script>
<template>
  <section ref="root" class="power-tool chart" aria-labelledby="types-title">
    <h1 class="visually-hidden" tabindex="-1" id="types-title">Types</h1>
    <ScreenScene>
      <section v-show="view === 'matchups'" id="matchups" class="matchups">
        <TypeProfile
          :primary="first"
          :secondary="second"
          :add="add"
          @select="select"
          @pick="pick"
          @pair="sheets.open('pairings')"
        >
          <div class="pair rail" :class="{ testing: incoming }">
            <button
              type="button"
              :data-type="first"
              :aria-pressed="!add"
              :aria-label="'Choose first type, ' + first"
              @click="editSlot(false)"
            >
              <span><TypeEmblem :type="first" :size="21" />{{ first }}</span>
              <b v-if="contributions.length">{{ contributions[0] }}</b>
            </button>
            <button
              type="button"
              :data-type="second ?? undefined"
              :aria-pressed="add"
              :aria-label="second ? 'Remove ' + second : 'Add a second type'"
              @click="editSlot(true)"
            >
              <template v-if="second">
                <span
                  ><TypeEmblem :type="second" :size="21" />{{ second
                  }}<InstrumentIcon name="close" :size="14"
                /></span>
                <b v-if="contributions.length">{{ contributions[1] }}</b>
              </template>
              <span v-else><InstrumentIcon name="plus" :size="17" />Type 2</span>
            </button>

            <button
              v-if="incoming"
              type="button"
              class="reading"
              :data-type="incoming.type"
              aria-live="polite"
              :aria-label="'Clear ' + incoming.type + ' attack, ' + damage(incoming.multiplier)"
              @click="testAttack(incoming.type)"
            >
              <span>{{ incoming.type }}<InstrumentIcon name="close" :size="13" /></span>
              <strong>{{ damage(incoming.multiplier) }}</strong>
            </button>
          </div>
        </TypeProfile>
        <div class="report">
          <div class="outcomes" :key="types.join('/')">
            <section class="group" v-for="group in groups" :key="group.name">
              <h2><InstrumentIcon :name="group.icon" :size="21" />{{ group.name }}</h2>
              <div class="hits">
                <button
                  v-for="cell in group.cells"
                  :key="cell.type"
                  type="button"
                  class="hit damage-key"
                  :data-bucket="cell.bucket"
                  :data-type="cell.type"
                  :aria-label="
                    cell.type + ' against ' + types.join(' / ') + ' ' + damage(cell.multiplier)
                  "
                  :aria-pressed="attack === cell.type"
                  @click="testAttack(cell.type)"
                >
                  <TypeEmblem :type="cell.type" :size="23" /><span>{{ cell.type }}</span>
                  <b class="damage-badge">{{ damage(cell.multiplier) }}</b>
                </button>
              </div>
            </section>
            <section class="group offense">
              <h2><InstrumentIcon name="physical" :size="21" />Hits for 2×</h2>
              <div v-for="row in coverage" :key="row.type" class="line">
                <button
                  type="button"
                  class="source"
                  :data-type="row.type"
                  :aria-label="'All ' + row.type + ' attacks'"
                  @click="show('chart', true, row.type)"
                >
                  <TypeEmblem :type="row.type" :size="22" /><span>{{ row.type }}</span
                  ><InstrumentIcon name="chevron-right" :size="15" />
                </button>
                <span v-if="!row.targets.length" class="tool-note">No super effective hits</span>
                <span
                  v-for="type in row.targets"
                  :key="type"
                  class="opponent"
                  :data-type="type"
                  role="img"
                  :aria-label="row.type + ' moves hit ' + type + ' for 2×'"
                >
                  <TypeEmblem :type="type" :size="23" />{{ type }}
                </span>
              </div>
            </section>
          </div>
        </div>
      </section>
      <TypeMatchups
        v-if="view === 'chart'"
        :attack="attack"
        :primary="first"
        :defending="defending"
        @side="commit(attack, first, second, $event)"
        @pin="(move, target) => commit(move, target, second)"
      />
    </ScreenScene>
    <footer>
      <span class="tool-meta" :class="{ pending: !errors?.length && !data }" role="status">{{
        verified ? '' : data ? 'Chart mismatch · Local' : 'Local'
      }}</span>
      <button v-if="errors?.length" type="button" class="key retry" @click="refetch()">
        Retry
      </button>
      <ScreenKeys label="Chart view" :keys="views" :selected="view" @select="show" />
    </footer>
    <InstrumentSheet
      v-if="pairing"
      class="pairings"
      :title="'Pair with ' + first[0]!.toUpperCase() + first.slice(1)"
      @close="sheets.close()"
    >
      <div class="compare"><span>Add type</span><span>Covers</span><span>Weak to</span></div>
      <div class="partners">
        <button
          v-for="option in partners"
          :key="option.type"
          type="button"
          :data-type="option.type"
          :aria-label="
            'Pair with ' +
            option.type +
            ' to cover ' +
            option.covered.join(', ') +
            '. Weak to ' +
            option.remaining.map((entry) => entry.type + ' ' + damage(entry.multiplier)).join(', ')
          "
          :aria-pressed="option.type === second"
          @click="select(first, option.type)"
        >
          <span class="choice"><TypeEmblem :type="option.type" :size="20" />{{ option.type }}</span>
          <span class="covered"
            ><span v-for="type in option.covered" :key="type" :data-type="type"
              ><TypeEmblem :type="type" :size="17" />{{ type }}</span
            ></span
          >
          <span class="remaining"
            ><span
              v-for="entry in option.remaining"
              :key="entry.type"
              :data-type="entry.type"
              :data-bucket="entry.bucket"
              ><TypeEmblem :type="entry.type" :size="17" />{{ entry.type
              }}<b class="damage-badge">{{ damage(entry.multiplier) }}</b></span
            ></span
          >
        </button>
      </div>
    </InstrumentSheet>
  </section>
</template>
<style src="../../tools.css"></style>
<style scoped>
.chart {
  display: grid;
  height: 100cqh;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 10px;
  padding-block: 12px;
}
.chart :deep(.scene-view) {
  scrollbar-gutter: auto;
  background: color-mix(in srgb, var(--paper) 24%, transparent);
}
footer {
  display: flex;
  position: relative;
  justify-content: center;
  align-items: center;
}
footer .tool-meta {
  position: absolute;
  inset-inline-start: 0;
  max-width: calc(25% - 6px);
  line-height: 1.25;
}
.retry {
  position: absolute;
  inset-inline-end: 0;
}
.chart .screen-keys {
  width: min(50%, 26rem);
}
.chart :deep(.screen-keys button span) {
  display: inline;
}
.chart :deep(.screen-keys button) {
  flex-direction: row;
  gap: 6px;
  font-size: 0.875rem;
}
.matchups {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 38fr) minmax(0, 62fr);
  gap: clamp(16px, 3cqw, 52px);
  padding: clamp(10px, 100cqh - 41.25rem, 28px) clamp(12px, 2.5cqw, 46px);
  align-items: stretch;
}
.report {
  display: grid;
  min-width: 0;
}
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 5px;
  border-radius: 15px;
  gap: 3px;
  box-shadow: var(--lift), var(--seam);
  background: var(--glass), var(--rail);
}
.pair.testing {
  grid-template-columns: minmax(0, 1fr) 30% minmax(0, 1fr);
}
.pair.testing .reading {
  grid-area: 1 / 2;
}
.pair button,
.source,
.choice {
  background: var(--glass), var(--type-color);
  color: var(--chip-ink);
  border: 1px solid color-mix(in srgb, var(--type-deep) 70%, transparent);
  box-shadow: var(--seam), var(--lift);
  border-radius: 10px;
  text-transform: capitalize;
  white-space: nowrap;
}
.pair button,
.pair span,
.source,
.hit,
.opponent,
.choice,
.line,
.group h2 {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.pair button {
  min-height: 48px;
  flex-direction: column;
  gap: 1px;
  border-radius: 10px 3px 3px 10px;
  font: 700 clamp(0.875rem, 1.4cqw, 1.175rem)/1.2 var(--display);
}
.pair button:nth-child(2) {
  border-radius: 3px 10px 10px 3px;
}
.pair button[data-type]:not(.reading) {
  --ring: var(--chip-ink);
}
.pair button:not([data-type]) {
  background: var(--ink-soft);
  color: var(--on-rail);
  border: 1px dashed var(--rail-muted);
}
.pair button[aria-pressed='true'] {
  box-shadow: inset 0 -4px var(--chip-ink);
}
.pair button:not([data-type])[aria-pressed='true'] {
  color: var(--signal);
  border: 2px dashed currentColor;
  box-shadow: none;
}
.pair b,
.reading strong {
  font-family: var(--digits);
  font-weight: 600;
}
.pair b {
  font-size: 0.875rem;
}
.pair .reading {
  background: none;
  color: var(--type-color);
  border: 0;
  box-shadow: none;
}
.reading strong {
  color: var(--on-rail);
  font-size: 1rem;
}
.pair.testing span {
  gap: 3px;
}
.outcomes {
  display: grid;
  align-content: space-evenly;
  gap: clamp(12px, 2.5cqh, 24px);
}
.group h2 {
  justify-content: start;
  margin-bottom: 10px;
  gap: 7px;
}
.group h2 svg {
  color: var(--accent-ink);
}
.hits {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
}
.hits:has(> :only-child) {
  grid-template-columns: 1fr;
}
.hits:has(> :nth-child(2):last-child) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.hits:has(:nth-child(4)) {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.hit,
.source {
  min-height: clamp(44px, 6.3cqh, 56px);
  padding-inline: 10px;
  font: 700 clamp(0.875rem, 1.3cqw, 1.125rem)/1.2 var(--display);
}
.hit {
  position: relative;
  text-transform: capitalize;
  white-space: nowrap;
  border-radius: 11px;
}
.hit b {
  margin-inline-start: auto;
  font-size: 1.1em;
}
.hit[aria-pressed='true']::after {
  content: '';
  position: absolute;
  height: 4px;
  width: min(38%, 3rem);
  bottom: 0;
  border-radius: 4px;
  background: currentColor;
  left: 50%;
  translate: -50% 0;
}

.line {
  gap: 8px;
  justify-content: start;
}
.line + .line {
  margin-top: 6px;
}
.source {
  width: 22%;
  justify-content: space-between;
  gap: 2px;
  flex: none;
}
.opponent {
  flex: 0 1 15%;
  white-space: nowrap;
  flex-direction: column;
  gap: 2px;
  font: 600 0.8125rem/1.2 var(--body);
  text-transform: capitalize;
}
.opponent svg,
.partners svg {
  color: var(--type-fg);
}
.pairings {
  width: min(42rem, calc(100% - 2rem));
}
.pairings :deep(.sheet-content) {
  padding: 0 10px 10px;
}
.compare,
.partners button {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.3fr) minmax(0, 2fr);
  gap: 10px;
  align-items: center;
  width: 100%;
  padding: 7px 6px;
  text-align: start;
}
.compare {
  font: 600 0.8125rem var(--digits);
  color: var(--muted);
  position: sticky;
  top: 0;
  background: var(--panel);
  z-index: 1;
}
.partners button {
  background: var(--panel);
  text-transform: capitalize;
  border-top: 1px solid var(--divider);
  font: 600 0.8125rem/1.2 var(--body);
  scroll-margin-block-start: 42px;
}
.partners button[aria-pressed='true'] {
  background: var(--inset);
  box-shadow: inset 3px 0 var(--key);
}
.choice {
  min-height: 44px;
  font: 700 0.9375rem/1.2 var(--display);
}
.choice svg {
  color: inherit;
}
.covered,
.remaining,
.partners span span {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.partners span span {
  flex-wrap: nowrap;
}
.remaining > span {
  min-height: 24px;
}
.remaining b {
  font-size: 0.9375rem;
}
@container scene (width >= 65rem) {
  .hits:has(> :nth-child(9)) {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .hits:has(> :nth-child(9)) .hit {
    padding-inline: 4px;
    gap: 4px;
    font-size: 0.875rem;
  }
  .hits:has(> :nth-child(9)) .type-emblem {
    width: 20px;
  }
}
@container scene (width < 65rem) {
  .matchups {
    padding: 16px;
    gap: 20px;
  }
  .source,
  .hit {
    padding-inline: 6px;
    gap: 4px;
  }
  .hit .type-emblem,
  .source .type-emblem {
    width: 19px;
  }
  .source {
    width: 24%;
    padding-inline: 3px;
    gap: 1px;
    font-size: 0.8125rem;
  }
  .line {
    gap: 5px;
  }
  .opponent {
    font-size: 0.75rem;
  }
  .pair.testing .type-emblem {
    display: none;
  }
  .pair.testing button {
    font-size: 0.8125rem;
  }
}
@container scene (43rem <= width < 65rem) {
  .hits:has(:nth-child(3)) .hit {
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: 20px auto;
    gap: 2px;
    min-height: 44px;
    padding: 3px;
    font-size: 0.75rem;
  }
  .hits:has(:nth-child(3)) .hit span {
    grid-row: 2;
    grid-column: 1/-1;
  }
  .hit b {
    margin: 0;
  }
}
@container scene (width < 49rem) {
  .matchups {
    padding: 10px;
    gap: 12px;
  }
  .source span {
    display: none;
  }
  .source {
    width: 48px;
    justify-content: center;
  }
  .pair.testing button,
  .pair.testing strong {
    font-size: 0.75rem;
  }
  .hits {
    gap: 4px;
  }
  .hit {
    padding-inline: 4px;
    font-size: 0.8125rem;
  }
}
@container scene (width < 43rem) {
  .matchups {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(min-content, 1fr);
    align-content: start;
    gap: 7px;
    padding: 6px 9px;
  }
  .outcomes {
    gap: 6px;
  }
  .pair {
    padding: 4px;
    border-radius: 14px;
  }
  .pair button {
    min-height: 44px;
  }
  .group h2 {
    font-size: 0.9375rem;
    margin-bottom: 4px;
  }
  .group h2 svg {
    height: 18px;
  }
  .hits {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
  }
  .hits .hit {
    flex: 1 0 calc((100% - 15px) / 6);
    gap: 3px;
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: 20px auto;
    border-radius: 8px;
    justify-items: center;
    min-height: 44px;
    padding: 2px;
  }
  .hit span {
    grid-row: 2;
    grid-column: 1/-1;
    font-size: 0.75rem;
  }
  .hit b {
    margin: 0;
    font-size: 0.9375rem;
    padding: 1px 4px;
  }
  .source {
    width: 20%;
    flex-direction: column;
    gap: 1px;
    font-size: 0.75rem;
    padding: 0;
    min-height: 44px;
  }
  .source span {
    display: inline;
  }
  .source .instrument {
    display: none;
  }
  .opponent {
    font-size: 0.6875rem;
  }
  .line {
    gap: 2px;
  }
  .hits:has(> :nth-child(5)):not(:has(> :nth-child(7))) .damage-badge::before,
  .hits:has(> :nth-child(9)) .damage-badge::before {
    display: none;
  }
  .hits:has(> :nth-child(7)) .hit {
    flex-basis: calc((100% - 9px) / 4);
  }
  .hits:has(> :nth-child(9)) .hit {
    flex-basis: calc((100% - 12px) / 5);
  }
  .outcomes:has(.group:first-child .hit:nth-child(6)):has(.group:nth-child(2) .hit:nth-child(6)),
  .outcomes:has(.hit:nth-child(11)),
  .outcomes:has(.hits .hit:nth-child(7)) {
    gap: 3px;
    .hit {
      padding: 1px;
      grid-template-rows: 17px auto;
      gap: 1px;
    }
    .hit svg {
      height: 17px;
    }
    .group h2 {
      margin-bottom: 2px;
    }
  }
}
@container scene (width < 25rem) {
  .hit span,
  .opponent {
    font-size: 0.6875rem;
  }
  .source {
    width: 17%;
    font-size: 0.6875rem;
  }
}
@container scene (width < 22rem) {
  .matchups {
    padding: 4px 6px;
    gap: 4px;
  }
  .pair {
    padding: 3px;
    border-radius: 13px;
  }
  .line + .line {
    margin-top: 3px;
  }
  .hits .hit {
    gap: 2px;
    flex-basis: calc((100% - 12px) / 5);
  }
  .hits:has(> :nth-child(6):last-child) .hit {
    flex-basis: calc((100% - 6px) / 3);
  }
  .opponent {
    font-size: 0.625rem;
  }
}
@media (max-width: 48rem) {
  .chart {
    padding-block: 6px;
    gap: 6px;
  }
  .chart .screen-keys {
    width: min(100%, 25rem);
  }
  .chart :deep(.screen-keys button) {
    font-size: 0.8125rem;
    gap: 3px;
  }
  .chart :deep(.screen-keys .instrument) {
    width: 17px;
  }
  .chart .tool-meta {
    position: static;
    flex: none;
    overflow-wrap: normal;
    font-size: 0.6875rem;
  }
  .chart .tool-meta.pending {
    position: absolute;
    visibility: hidden;
  }
  .chart .tool-meta:not(:empty) {
    padding-inline-end: 5px;
  }
  .chart .retry {
    position: static;
    flex: none;
    font-size: 0.75rem;
    padding-inline: 6px;
    margin-right: 6px;
  }
  .chart footer:has(.retry) :deep(.screen-keys .instrument) {
    display: none;
  }
  .pairings {
    width: 100%;
  }
}
@media (max-width: 34rem) {
  .compare,
  .partners button {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.45fr);
    padding-inline: 2px;
    gap: 5px;
    font-size: 0.75rem;
  }
  .remaining b {
    font-size: 0.8125rem;
  }
  .choice {
    font-size: 0.8125rem;
    flex-direction: column;
    gap: 2px;
  }
}
@media (max-height: 46rem) {
  .matchups {
    padding-block: 10px;
  }
  .outcomes {
    gap: 10px;
  }
  .group h2 {
    margin-bottom: 6px;
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .chart {
    gap: 4px;
    padding-block: 4px;
  }
  .chart .screen-keys {
    padding-block: 2px;
  }
}
@container lcd (height < 41rem) {
  @container scene (width < 49rem) {
    .matchups {
      padding-block: 4px;
      gap: 4px;
    }
    .outcomes {
      gap: 4px;
    }
    .pair {
      padding: 3px;
      border-radius: 13px;
    }
    .pair b {
      font-size: 0.75rem;
    }
    .line + .line {
      margin-top: 3px;
    }
    .group h2 {
      margin-bottom: 2px;
    }
  }
  @container scene (width < 43rem) {
    .matchups {
      padding: 3px 6px;
      gap: 3px;
    }
    .line .type-emblem {
      height: 18px;
    }
    .source {
      box-shadow: var(--lift);
      border-radius: 7px;
    }
    .group .hits .hit {
      gap: 1px;
      padding: 1px;
      grid-template-rows: 17px auto;
    }
    .group .hit .damage-badge {
      padding-inline: 3px;
      font-size: 0.8125rem;
    }
    .group .hit .damage-badge::before {
      display: none;
    }
    .group .hits .hit svg {
      height: 17px;
    }
    .group .hits {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
    .group:has(.hits):not(:has(.hit:nth-child(5))),
    .group:has(.hit:nth-child(7)):not(:has(.hit:nth-child(9))) {
      display: grid;
      grid-template-columns: minmax(4.5rem, 28%) minmax(0, 1fr);
      gap: 4px;
      align-items: center;
    }
    .group h2 {
      font-size: 0.8125rem;
      gap: 3px;
      line-height: 1.3;
    }
    .group .hits:not(:has(.hit:nth-child(5))),
    .group .hits:has(.hit:nth-child(7)):not(:has(.hit:nth-child(9))) {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .group .hits:has(> :only-child) {
      grid-template-columns: 1fr;
    }
    .group .hits:has(> :nth-child(2):last-child) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .group .hits:has(> :nth-child(3):last-child) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .group .hits:has(> :nth-child(5):last-child) {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
    .group .hit span {
      font-size: clamp(0.625rem, 3.4cqw, 0.75rem);
    }
    .group:not(.offense) h2 svg {
      display: none;
    }
  }
}
</style>
