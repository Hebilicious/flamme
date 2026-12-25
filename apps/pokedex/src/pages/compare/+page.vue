<script setup vapor lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery } from '@flamme-graphql/vue';
import { DEX_SIZE, formatDexNumber } from '../../../shared/dex-search.js';
import {
  computeTypeDefenses,
  formatHeight,
  formatMultiplier,
  formatWeight,
  statBoundsAtLevel,
} from '../../../shared/type-chart.js';
import { statValue } from '../../dex-index.js';
import { statColumns } from '../../dex-query.js';
import { queryValue } from '../../query-value.js';
import { MAX_PARTY_SLOTS } from '../../party-store.js';
import CompareSpecies from '../../documents/CompareSpecies.gql';
import DexSelect from '../../components/DexSelect.vue';
import { setActiveSpecimenTypes } from '../../telemetry.js';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import NavLink from '../../components/NavLink.vue';
import SpeciesPicker from '../../components/SpeciesPicker.vue';
import StatRadar from '../../components/StatRadar.vue';
import TypeBadge from '../../components/TypeBadge.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';

const route = useRoute();
const router = useRouter();
const level = ref(50);
const active = ref('hp');
const picker = ref<number | null>(null);
const ids = computed(() => {
  const raw = queryValue(route.query['ids']) ?? '6,9';
  const valid = raw
    .split(',')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0 && id <= DEX_SIZE);
  return [...new Set(valid)].slice(0, MAX_PARTY_SLOTS);
});
const { data, errors, refetch } = useQuery(
  CompareSpecies,
  () => ({ ids: ids.value.toSorted((a, b) => a - b) }),
  { keepPreviousData: false, enabled: () => ids.value.length > 0 },
);
const roster = computed(() =>
  ids.value.map((id) => data.value?.compareSpecies.find((s) => s.id === id)),
);
const pair = computed(() => roster.value.slice(0, 2).flatMap((s) => (s ? [s] : [])));
const options = computed(() =>
  roster.value.flatMap((member) =>
    member
      ? [
          {
            label: member.name,
            value: member.id,
            swatch: 'var(--type-color)',
            swatchType: member.types[0]?.toLowerCase(),
          },
        ]
      : [],
  ),
);
function illuminate(side: number) {
  setActiveSpecimenTypes(
    pair.value[side]?.types[0] ?? null,
    pair.value[1 - side]?.types[0] ?? null,
  );
}
watch(pair, () => illuminate(0), { immediate: true });
const rows = computed(() =>
  [...statColumns, { field: 'total', label: 'BST' }].map(({ field, label }) => {
    const total = field === 'total';
    const values = pair.value.map((s) => {
      const base = total ? s.baseStatTotal : (statValue(s.base_stats, field) ?? 0);
      return {
        base,
        range: total ? null : statBoundsAtLevel(field, base, level.value),
        percent: (base / (total ? 1530 : 255)) * 100,
      };
    });
    const diff = (values[0]?.base ?? 0) - (values[1]?.base ?? 0);
    return {
      field,
      label,
      values,
      diff: diff === 0 ? '=' : (diff > 0 ? '+' : '−') + Math.abs(diff),
    };
  }),
);
const defenses = computed(() => {
  const profiles = pair.value.map((s) => computeTypeDefenses(s.types));
  return (profiles[0] ?? []).map(({ type }, i) => ({
    type,
    values: profiles.map((profile) => profile[i]!.multiplier),
  }));
});
const measures = computed(() => [
  { label: 'Height', values: pair.value.map((s) => formatHeight(s.height)) },
  { label: 'Weight', values: pair.value.map((s) => formatWeight(s.weight)) },
]);
function update(list: number[]) {
  picker.value = null;
  void router.replace({ query: { ...route.query, ids: list.join(',') } });
}
function choose(index: number, id: number) {
  const next = [...ids.value];
  const previous = next.indexOf(id);
  if (previous !== -1) next[previous] = next[index]!;
  next[index] = id;
  update(next);
}
</script>
<template>
  <section class="power-tool comparison">
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon name="compare" :size="28" />
        <h1>Compare</h1>
      </div>
      <div class="tool-row">
        <span class="tool-meta">Roster {{ ids.length }} / 6</span>
        <button
          :disabled="ids.length >= MAX_PARTY_SLOTS"
          type="button"
          class="key"
          @click="picker = ids.length"
        >
          <InstrumentIcon name="plus" :size="16" />Add
        </button>
        <button
          type="button"
          class="key primary"
          :disabled="ids.length < 2"
          @click="choose(0, ids[1]!)"
        >
          Swap A/B
        </button>
      </div>
    </header>
    <div v-if="!ids.length" class="tool-empty tool-paper">
      <h2>No species</h2>
      <button class="key" type="button" @click="picker = 0">Add species</button>
    </div>
    <div v-else-if="errors?.length && !pair.length" class="tool-empty tool-paper">
      Comparison unavailable.<button type="button" class="key" @click="refetch()">Retry</button>
    </div>
    <div v-else-if="!pair.length" class="tool-empty tool-paper pair-loading">
      Loading comparison…
    </div>
    <div v-else class="tool-paper compare-paper">
      <div class="pair-row portraits">
        <span class="rail-label tool-meta">National Dex</span>
        <div
          class="specimen"
          v-for="(s, i) in pair"
          :key="i"
          :data-type="s.types[0]?.toLowerCase()"
          @pointerenter="$event.pointerType === 'mouse' && illuminate(i)"
          @focusin="illuminate(i)"
        >
          <NavLink :to="'/' + s.id" class="portrait" :aria-label="'Open ' + s.name">
            <span class="species-sprite-frame"
              ><i
                v-for="type in s.types"
                :key="type"
                class="aura"
                :data-type="type.toLowerCase()"
              ></i
              ><img class="sprite-icon" width="96" height="96" :src="s.sprites.front" alt=""
            /></span>
            <span class="tool-meta">{{ formatDexNumber(s.id) }}</span>
          </NavLink>
          <div class="type-line">
            <TypeBadge v-for="type in s.types" :key="type" :type="type" />
          </div>
          <button
            type="button"
            class="icon-key"
            :aria-label="'Replace ' + s.name"
            @click="picker = i"
          >
            Replace
          </button>
        </div>
        <button class="key" type="button" v-if="pair.length === 1" @click="picker = 1">
          Add opponent
        </button>
      </div>
      <div class="pair-row names">
        <span class="rail-label tool-meta">Active pair</span>
        <div
          class="side-picker"
          v-for="(s, i) in pair"
          :key="i"
          :data-type="s.types[0]?.toLowerCase()"
          @pointerenter="$event.pointerType === 'mouse' && illuminate(i)"
          @focusin="illuminate(i)"
        >
          <b class="side">{{ i ? 'B' : 'A' }}</b>
          <DexSelect
            :aria-label="'Species ' + (i ? 'B' : 'A')"
            :options="options"
            :model-value="s.id"
            @update:model-value="choose(i, Number($event))"
          />
        </div>
      </div>
      <template v-if="pair.length === 2">
        <div class="tool-row heading">
          <h2>Base stats</h2>
          <div class="tool-switch" role="group" aria-label="Level">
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
        </div>
        <div class="profiles">
          <div class="plot">
            <StatRadar
              :stats="pair[0]!.base_stats"
              :comparison="pair[1]!.base_stats"
              :active="active"
              interactive
              @select="active = $event"
            />
            <div class="key-line tool-meta"><span>● A</span> <span>■ B</span> · 0–255</div>
          </div>
          <section>
            <p class="tool-meta">Base · Min–Max at Lv. {{ level }} · Δ A − B</p>
            <button
              v-for="row in rows"
              :key="row.field"
              type="button"
              class="stat"
              :aria-pressed="active === row.field"
              :data-stat="row.field"
              @focus="active = row.field"
              @pointerenter="$event.pointerType === 'mouse' && (active = row.field)"
              @click="active = row.field"
            >
              <span class="stat-name">{{ row.label }}<b>{{ row.diff }}</b></span>
              <span class="metric" v-for="(value, i) in row.values" :key="i">
                <span
                  ><b
                    >{{ value.base
                    }}<span
                      :class="{ hidden: value.base <= row.values[1 - i]!.base }"
                      :aria-hidden="value.base <= row.values[1 - i]!.base"
                      aria-label="higher"
                    >
                      ✓</span
                    ></b
                  >
                  <small v-if="value.range"
                    >{{ value.range.min }}–{{ value.range.max }}</small
                  ></span
                >
                <span class="track"
                  ><i :style="{ transform: 'scaleX(' + value.percent / 100 + ')' }"></i
                ></span>
              </span>
            </button>
          </section>
        </div>
        <h2 class="heading">Size &amp; abilities</h2>
        <div class="pair-row fact" v-for="m in measures" :key="m.label">
          <strong>{{ m.label }}</strong>
          <span v-for="(value, i) in m.values" :key="i"
            >{{ value.metric }} <small>{{ value.imperial }}</small></span
          >
        </div>
        <div class="pair-row fact abilities">
          <strong>Abilities</strong>
          <div v-for="(s, i) in pair" :key="i">
            <NavLink
              v-for="slot in s.abilities"
              :key="slot.ability.slug"
              :to="{ path: '/abilities', query: { ability: slot.ability.slug } }"
              :title="slot.ability.shortEffect"
              >{{ slot.ability.name }} <small v-if="slot.isHidden">Hidden</small></NavLink
            >
          </div>
        </div>
        <div class="tool-row heading">
          <h2>Incoming damage</h2>
          <span class="tool-note">Types only</span>
        </div>
        <div
          class="pair-row fact matchup"
          v-for="row in defenses"
          :key="row.type"
          :data-type="row.type"
        >
          <strong class="type-line"
            ><TypeEmblem :type="row.type" :size="20" />{{ row.type }}</strong
          >
          <span v-for="(value, i) in row.values" :key="i" :data-factor="value">{{
            formatMultiplier(value)
          }}</span>
        </div>
      </template>
    </div>
    <SpeciesPicker
      v-if="picker !== null"
      :ids="ids"
      :index="picker"
      @close="picker = null"
      @select="choose(picker!, $event)"
    />
  </section>
</template>
<style src="../../tools.css"></style>
<style scoped>
.compare-paper {
  max-width: 1180px;
  margin-inline: auto;
}
.pair-row {
  display: grid;
  grid-template-columns: 160px repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: 8px;
  padding: 4px 16px;
  text-align: center;
}
.pair-row > * {
  min-width: 0;
}
.pair-row > :first-child {
  text-align: left;
}
.specimen,
.portrait {
  display: grid;
  justify-items: center;
  gap: 3px;
}
.pair-loading {
  min-height: 268px;
  align-content: center;
}
.specimen {
  border-radius: var(--radius);
  background:
    radial-gradient(ellipse 90% 100% at 50% 22%, var(--aura), transparent 92%),
    linear-gradient(0deg, color-mix(in srgb, var(--type-color) 13%, transparent), transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--type-color) 42%, var(--panel));
}
.portrait {
  width: 100%;
  text-decoration: none;
  border-radius: var(--radius);
}
.specimen .type-line {
  justify-content: center;
  width: 100%;
  min-height: 28px;
}
.species-sprite-frame {
  display: grid;
  position: relative;
  place-items: center;
}
.sprite-icon {
  z-index: 1;
}
.specimen button {
  font-size: 0.8125rem;
  color: var(--key);
  padding-inline: 12px;
}
.names {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--panel);
  border-block: 1px solid var(--rule);
  box-shadow: 0 3px 0 var(--divider);
}
.names .side-picker {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.names .dex-select {
  width: min(100%, 17rem);
}
.names :deep(.trigger) {
  font: 700 1rem var(--display);
  background: color-mix(in srgb, var(--type-color) 12%, var(--panel));
}
.hidden {
  visibility: hidden;
}
.side {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  background: var(--key);
  color: var(--on-key);
  border-radius: 50%;
  font: 600 0.875rem var(--digits);
}
.names .side-picker:last-child:not(:nth-child(2)) .side {
  background: var(--ink);
  color: var(--panel);
  border-radius: 3px;
}
.heading {
  padding: 16px;
}
.profiles {
  display: grid;
  grid-template-columns: minmax(288px, 34%) minmax(0, 1fr);
  gap: 18px;
  align-items: center;
  padding: 0 16px 12px;
}
.plot :deep(.stat-radar) {
  width: 288px;
}
.key-line {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: center;
}
.key-line span {
  color: var(--key);
  border-bottom: 2px solid;
}
.key-line span + span {
  color: var(--ink);
  border-bottom-style: dashed;
}
.stat {
  display: grid;
  align-items: center;
  width: 100%;
  grid-template-columns: 1fr 76px 1fr;
  min-height: 52px;
  gap: 8px;
  font: 500 0.875rem var(--digits);
  border-bottom: 1px solid var(--divider);
  padding: 4px;
  scroll-margin-top: 56px;
}
.profiles p {
  text-align: center;
  margin-bottom: 6px;
}
.stat[aria-pressed='true'] {
  background: color-mix(in srgb, var(--key) 8%, var(--panel));
  box-shadow: inset 3px 0 var(--key);
}
.stat-name {
  grid-column: 2;
  grid-row: 1;
  text-align: center;
}
.stat-name b {
  display: block;
  color: var(--key);
}
.metric:nth-child(2) {
  grid-column: 1;
  grid-row: 1;
  color: var(--key);
}
.metric > span:first-child {
  display: flex;
  gap: 2px 8px;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
}
.metric:last-child > span:first-child {
  flex-direction: row-reverse;
}
small {
  color: var(--muted);
  font-size: 0.8125rem;
}
.track {
  display: block;
  margin-top: 4px;
  height: 6px;
  background: var(--inset);
}
.track i {
  display: block;
  height: 100%;
  background: currentColor;
  transform-origin: left center;
}
.metric:nth-child(2) i {
  transform-origin: right center;
}
.fact {
  border-top: 1px solid var(--divider);
  min-height: 48px;
  font: 500 0.875rem var(--digits);
}
.fact strong {
  font: 600 0.875rem var(--body);
}
.fact svg {
  color: var(--type-fg);
}
.abilities > div {
  min-height: calc(3 * var(--hit));
  display: grid;
  grid-auto-rows: min-content;
  align-content: start;
}
.abilities a {
  display: flex;
  min-height: 44px;
  justify-content: center;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--key);
  text-decoration: underline;
  font: 600 0.875rem var(--body);
  scroll-margin-top: 60px;
}
.matchup > span {
  padding: 6px;
  border-radius: 4px;
  justify-self: center;
  min-width: 60px;
}
@media (max-width: 48rem) {
  .pair-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding-inline: 6px;
  }
  .rail-label {
    display: none;
  }
  .side {
    width: 21px;
    height: 21px;
    font-size: 0.75rem;
  }
  .names .side-picker {
    gap: 2px;
  }
  .specimen .type-line {
    min-height: 52px;
    align-content: center;
  }
  .names :deep(.trigger) {
    gap: 3px;
    padding-inline: 4px;
    font-size: 0.875rem;
  }
  .profiles {
    grid-template-columns: minmax(0, 1fr);
    padding: 0 8px 8px;
  }
  .plot :deep(.stat-radar) {
    width: 224px;
  }
  .heading {
    padding: 12px 8px;
  }
  .stat {
    grid-template-columns: 1fr 56px 1fr;
    gap: 4px;
  }
  .metric > span:first-child {
    display: grid;
    justify-content: center;
  }
  .fact {
    grid-template-columns: 1fr 86px 1fr;
  }
  .fact > strong {
    grid-column: 2;
    grid-row: 1;
    text-align: center;
    justify-content: center;
  }
  .fact > :nth-child(2) {
    grid-column: 1;
    grid-row: 1;
  }
  .fact small {
    display: block;
  }
  .abilities {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .abilities > strong {
    grid-column: 1/-1;
  }
  .abilities > :nth-child(2) {
    grid-row: 2;
  }
  .abilities > :last-child {
    grid-column: 2;
    grid-row: 2;
  }
}
@media (max-width: 23rem) {
  .names .side-picker {
    flex-direction: column;
  }
  .names :deep(.trigger) {
    font-size: 0.8125rem;
    width: 100%;
    text-align: center;
  }
  .stat,
  .abilities a,
  .plot :deep(g[role='button']) {
    scroll-margin-block-start: 84px;
  }
}
</style>
