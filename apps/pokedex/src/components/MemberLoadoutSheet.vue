<fragment lang="graphql">
fragment MemberTraining on TeamMember {
  id
  species {
    id
  }
  moves {
    slug
  }
  ability {
    slug
  }
  item {
    slug
    name
  }
  alignment
  points
}
</fragment>

<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { fragmentProp, useFragment, useQuery } from '@flamme-graphql/vue';
import {
  STAT_ALIGNMENTS,
  championsStat,
  MAX_STAT_POINTS,
  MAX_POINTS_PER_STAT,
  withStatPoints,
  type TrainedStat,
} from '../../shared/champions.js';
import { statColumns } from '../dex-query.js';
import { statValue } from '../dex-index.js';
import SegmentMeter from './SegmentMeter.vue';
import NavLink from './NavLink.vue';
import ChampionsItems from '../documents/ChampionsItems.gql';
import MemberLoadout from '../documents/MemberLoadout.gql';
import { MAX_MEMBER_MOVES } from '../saved-teams.js';
import { useTeams } from '../teams.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MemberMovesStation from './MemberMovesStation.vue';

const props = defineProps({
  member: fragmentProp(MemberTraining),
  name: { type: String, required: true },
  /** What the rules say about the items of the whole team, or an empty string. */
  warning: { type: String, required: true },
});
const emit = defineEmits<{ close: [] }>();
const { train } = useTeams();
const { data: trained } = useFragment(() => props.member, MemberTraining);
const speciesId = computed(() => trained.value?.species.id ?? 0);
const moves = computed(() => trained.value?.moves.map(({ slug }) => slug) ?? []);
const ability = computed(() => trained.value?.ability?.slug ?? null);
const item = computed(() => trained.value?.item ?? null);
const points = computed(() => trained.value?.points ?? []);
const { data, errors, refetch } = useQuery(MemberLoadout, () => ({ id: speciesId.value }));
const { data: bag, errors: itemErrors, refetch: retryItems } = useQuery(ChampionsItems);
const training = ref(false);
const foundCount = ref<number | null>(null);
const remaining = computed(() => MAX_STAT_POINTS - points.value.reduce((a, b) => a + b, 0));
function toggleMove(slug: string) {
  const known = moves.value;
  void train(speciesId.value, {
    moves: known.includes(slug) ? known.filter((move) => move !== slug) : [...known, slug],
  });
}
function setPoints(field: TrainedStat, value: number) {
  void train(speciesId.value, { points: withStatPoints(points.value, field, value) });
}
const alignment = computed(() => STAT_ALIGNMENTS.find((a) => a.name === trained.value?.alignment));
const stats = computed(() =>
  statColumns.map(({ field, label }, index) => {
    const spent = points.value[index] ?? 0;
    const base = statValue(species.value?.base_stats, field);
    const chosen = alignment.value;
    const change =
      !chosen || chosen.boost === chosen.cut
        ? ''
        : chosen.boost === field
          ? '↑'
          : chosen.cut === field
            ? '↓'
            : '';
    return {
      field,
      label,
      points: spent,
      change,
      result:
        base === null ? '—' : championsStat(field, base, spent, trained.value?.alignment ?? null),
    };
  }),
);
function spend(event: Event, field: TrainedStat, spent: number) {
  const slider = event.currentTarget;
  if (!(slider instanceof HTMLInputElement)) return;
  const amount = Math.min(spent + remaining.value, slider.valueAsNumber);
  slider.value = String(amount);
  setPoints(field, amount);
}
const items = computed(() => [
  { label: 'None', value: '' },
  ...(bag.value?.items ?? [])
    .filter(({ megaSpecies }) => !megaSpecies || megaSpecies.id === speciesId.value)
    .map(({ name, slug, icon }) => ({ label: name, value: slug, itemIcon: icon })),
]);
const statLabels = new Map<string, string>(statColumns.map(({ field, label }) => [field, label]));
const alignments = [
  { label: 'None', value: '' },
  ...STAT_ALIGNMENTS.map(({ name, boost, cut }) => ({
    label: name,
    value: name,
    meta: boost === cut ? 'Neutral' : '+' + statLabels.get(boost) + ' / −' + statLabels.get(cut),
  })),
];
const species = computed(() => data.value?.species);
const full = computed(() => moves.value.length >= MAX_MEMBER_MOVES);
const loadFailed = computed(
  () => Boolean(errors.value?.length) || Boolean(data.value && !species.value),
);
</script>

<template>
  <InstrumentSheet class="loadout" :title="name + ' loadout'" @close="emit('close')">
    <template #heading>
      <div class="identity">
        <img
          :src="'/sprites/' + speciesId + '.png'"
          width="44"
          height="44"
          alt=""
          class="sprite-icon"
        />
        <div>
          <h2>{{ name }}</h2>
          <span class="legend">Pokémon Champions · Lv. 50 · 31 IVs</span>
        </div>
      </div>
    </template>
    <div class="training-tabs tool-switch">
      <button type="button" :aria-pressed="!training" @click="training = false">
        <InstrumentIcon name="moves" :size="17" />Moves
      </button>
      <button type="button" :aria-pressed="training" @click="training = true">
        <InstrumentIcon name="profile" :size="17" />Training
      </button>
    </div>
    <div class="stations" :class="{ training }">
      <MemberMovesStation
        :species="species"
        :moves="moves"
        :failed="loadFailed"
        @toggle="toggleMove"
        @retry="refetch()"
        @count="foundCount = $event"
      />
      <section class="training-station">
        <div class="setup">
          <section class="ability-choice">
            <h3 class="legend">Ability</h3>
            <div class="abilities">
              <button
                v-for="{ ability: choice, slot, isHidden } in species?.abilities"
                :key="slot"
                type="button"
                :title="choice.shortEffect"
                :aria-label="choice.name"
                :aria-describedby="'ability-effect-' + slot"
                :aria-pressed="ability === choice.slug"
                @click="train(speciesId, { ability: ability === choice.slug ? null : choice.slug })"
              >
                <span>{{ choice.name }}</span>
                <small v-if="isHidden">Hidden</small>
                <span class="visually-hidden" :id="'ability-effect-' + slot"
                  >{{ isHidden ? 'Hidden. ' : '' }}{{ choice.shortEffect }}</span
                >
              </button>
            </div>
          </section>
          <section>
            <h3 class="legend">
              Held item
              <NavLink
                v-if="item"
                :to="{ path: '/items', query: { item: item.slug } }"
                :aria-label="'View ' + (item.name ?? item.slug) + ' in Bag'"
                >Bag ↗</NavLink
              >
            </h3>
            <button v-if="itemErrors?.length" class="key" type="button" @click="retryItems()">
              Retry items
            </button>
            <DexSelect
              v-else
              aria-label="Held item"
              searchable
              :model-value="item?.slug ?? ''"
              :options="items"
              @update:model-value="train(speciesId, { item: String($event) || null })"
            />
          </section>
          <section>
            <h3 class="legend">Stat alignment</h3>
            <DexSelect
              aria-label="Stat alignment"
              searchable
              :model-value="trained?.alignment ?? ''"
              :options="alignments"
              @update:model-value="train(speciesId, { alignment: String($event) || null })"
            />
          </section>
        </div>

        <div class="budget rail">
          <div>
            <strong>Stat Points</strong
            ><span role="status"><b>{{ remaining }}</b> / {{ MAX_STAT_POINTS }} left</span>
          </div>
          <SegmentMeter :value="remaining" :max="MAX_STAT_POINTS" />
        </div>
        <div class="stat-strip" v-for="stat in stats" :key="stat.field">
          <strong>{{ stat.label }}<small>{{ stat.change }}</small></strong>
          <button
            type="button"
            class="adjust"
            :disabled="!stat.points"
            :aria-label="'Decrease ' + stat.label"
            @click="setPoints(stat.field, stat.points - 1)"
          >
            −
          </button>
          <input
            type="range"
            min="0"
            :max="MAX_POINTS_PER_STAT"
            :value="stat.points"
            :aria-label="stat.label + ' Stat Points'"
            :aria-valuetext="stat.points + ' points, ' + stat.result + ' at level 50'"
            :style="{ '--fill': (stat.points * 100) / MAX_POINTS_PER_STAT + '%' }"
            @input="spend($event, stat.field, stat.points)"
          />
          <span>{{ stat.points }}</span>
          <button
            type="button"
            class="adjust"
            :disabled="!remaining || stat.points === MAX_POINTS_PER_STAT"
            :aria-label="'Increase ' + stat.label"
            @click="setPoints(stat.field, stat.points + 1)"
          >
            +
          </button>
          <output :aria-label="stat.label + ' at level 50'">{{ stat.result }}</output>
        </div>
      </section>
    </div>
    <template #actions>
      <strong v-if="warning" class="warning" role="alert">{{ warning }}</strong>
      <span v-else class="tool-meta" role="status">
        {{ moves.length }} / {{ MAX_MEMBER_MOVES }} moves
        <template v-if="!full && foundCount !== null"> · {{ foundCount }} found</template>
      </span>
      <button type="button" class="key primary" @click="emit('close')">Done</button>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.loadout.sheet {
  width: min(65rem, calc(100% - 2rem));
}
.loadout :deep(.sheet-body) {
  height: min(48rem, 94dvh);
  max-height: none;
}
.loadout :deep(.sheet-content) {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}
.identity {
  display: flex;
  align-items: center;
  gap: 8px;
}
.identity .legend {
  display: block;
  color: var(--signal);
  font: 600 0.75rem/1.3 var(--digits);
  letter-spacing: 0;
}
.abilities {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 4px;
  min-height: var(--hit);
}
.abilities button {
  display: grid;
  align-content: center;
  border: 1px solid var(--rule);
  background: var(--panel);
  border-radius: var(--radius);
  font: 600 0.8125rem/1rem var(--body);
  padding-inline: 3px;
}
.abilities small {
  font: 500 0.6875rem/1rem var(--digits);
}
.abilities button[aria-pressed='true'] {
  color: var(--on-key);
  border-color: var(--key);
  background: var(--key);
}

.stations {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  min-height: 0;
  flex: 1;
}
.training-station {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.training-station {
  padding: 14px;
  gap: 6px;
  border-inline-start: 1px solid var(--rule);
  background: radial-gradient(ellipse at 100% 0, var(--wash), transparent 65%), var(--deck);
}
.setup {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
}
.setup section {
  min-width: 0;
}
.setup .legend {
  color: var(--muted);
  font: 600 0.75rem/1rem var(--digits);
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 0 0 4px;
  min-height: 20px;
}
.setup .legend a {
  color: var(--accent-ink);
}
.ability-choice {
  grid-column: 1/-1;
}
.budget {
  margin-block: 10px 4px;
  border-radius: 14px;
  padding: 12px 16px;
  box-shadow: var(--seam), var(--lift);
  --meter-color: var(--signal);
  --step: 3.03%;
}
.budget div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.budget b {
  font: 700 1.5rem var(--digits);
  color: var(--signal);
}
.budget span {
  font: 500 0.8125rem var(--digits);
}
.stat-strip {
  display: grid;
  grid-template-columns: 3.25rem var(--hit) minmax(0, 1fr) 3ch var(--hit) 4ch;
  align-items: center;
  gap: 6px;
  flex: 1 0 var(--hit);
  font: 600 1rem var(--digits);
  text-align: center;
}
.stat-strip strong {
  white-space: nowrap;
  text-align: start;
  font: 700 0.9375rem var(--body);
}
.stat-strip small {
  color: var(--key);
}
.stat-strip output {
  font: 700 1.25rem var(--digits);
  text-align: end;
}
.adjust {
  background: linear-gradient(#fff1, transparent), var(--panel);
  border: 1px solid var(--rule);
  border-radius: 50%;
  box-shadow:
    var(--seam),
    0 2px 0 var(--rule);
  width: var(--hit);
  height: var(--hit);
  font: 600 1.375rem var(--body);
}
.stat-strip input {
  margin: 0;
  min-width: 0;
  width: 100%;
  height: var(--hit);
  appearance: none;
  cursor: pointer;
  touch-action: pan-y;
  background: transparent;
  --track:
    repeating-linear-gradient(to right, transparent 0 calc(6.25% - 1px), var(--rail) 0 6.25%),
    linear-gradient(to right, var(--signal) var(--fill), var(--ink-soft) var(--fill));
}
.stat-strip input::-webkit-slider-runnable-track {
  background: var(--track);
  border: 2px solid var(--rail);
  height: 14px;
  border-radius: 6px;
}
.stat-strip input::-moz-range-track {
  background: var(--track);
  border: 2px solid var(--rail);
  height: 12px;
  border-radius: 6px;
}
.stat-strip input::-webkit-slider-thumb {
  appearance: none;
  width: 17px;
  height: 26px;
  border-radius: 6px;
  border: 2px solid var(--rail);
  background: var(--type-color);
  box-shadow: var(--seam), var(--lift);
  margin-top: -8px;
}
.stat-strip input::-moz-range-thumb {
  width: 15px;
  height: 24px;
  border-radius: 6px;
  border: 2px solid var(--rail);
  background: var(--type-color);
  box-shadow: var(--seam), var(--lift);
}
.training-tabs {
  display: none;
}
.loadout :deep(.sheet-actions .key) {
  flex: none;
  white-space: nowrap;
}
.warning {
  font-size: 0.875rem;
  color: var(--key);
}
@media (hover: hover) and (pointer: fine) {
  .stat-strip input:hover,
  .adjust:enabled:hover {
    filter: brightness(1.13);
  }
  .setup a:hover {
    text-decoration: underline;
  }
}
@media (max-width: 51rem) {
  .loadout.sheet {
    width: 100%;
  }
  .stations {
    grid-template-columns: minmax(0, 1fr);
  }
  .training :deep(.moves-station),
  .stations:not(.training) .training-station {
    display: none;
  }
  .loadout .training-tabs {
    display: flex;
    flex: none;
    margin: 8px;
  }
  .training-tabs button {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
  }
  .training-station {
    border: 0;
    padding: 10px;
    gap: 4px;
  }
}
@media (min-width: 51.01rem) {
  .loadout .training-tabs {
    display: none;
  }
}
@media (width > 51rem) and (height <= 48rem) {
  .training-station {
    padding-block: 8px;
    gap: 4px;
  }
  .budget {
    margin-block: 6px 4px;
    padding-block: 8px;
  }
  .budget div {
    margin-bottom: 6px;
  }
}
@media (max-width: 30rem) {
  .setup {
    gap: 8px;
    grid-template-columns: minmax(0, 1fr);
  }
  .setup section:not(.ability-choice) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 62%);
    align-items: center;
    gap: 6px;
  }
  .setup .legend {
    margin: 0;
    flex-wrap: wrap;
  }
  .setup .legend a {
    display: inline-flex;
    align-items: center;
    min-height: var(--hit);
    padding-inline: 4px;
  }
  .stat-strip {
    grid-template-columns: 2.375rem var(--hit) minmax(0, 1fr) 2ch var(--hit) 3.5ch;
    gap: 4px;
  }
  .stat-strip output {
    font-size: 1.125rem;
  }
  .stat-strip strong {
    font-size: 0.8125rem;
  }
  .loadout :deep(.sheet-actions) {
    padding: 8px;
  }
  .identity .legend {
    font-size: 0.6875rem;
    text-transform: none;
    text-wrap: balance;
  }
}
@media (max-width: 23.5rem) {
  .loadout :deep(.sheet-head) {
    gap: 4px;
    padding-inline: 6px;
  }
  .identity {
    gap: 4px;
  }
}
@media (max-width: 22rem) {
  .setup .legend {
    font-size: 0.6875rem;
  }
}
@media (max-height: 41rem) {
  .loadout :deep(.sheet-body) {
    height: calc(100dvh - 4px);
  }
  .loadout :deep(.sheet-actions) {
    padding-block: 6px;
  }
}
</style>
