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
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { fragmentProp, useFragment, useQuery } from '@flamme-graphql/vue';
import {
  STAT_ALIGNMENTS,
  championsStat,
  MAX_STAT_POINTS,
  MAX_POINTS_PER_STAT,
  withStatPoints,
  type TrainedStat,
} from '../../shared/champions.js';
import { normalizeSearchText } from '../../shared/dex-search.js';
import { statColumns } from '../dex-query.js';
import { statValue } from '../dex-index.js';
import SegmentMeter from './SegmentMeter.vue';
import NavLink from './NavLink.vue';
import ChampionsItems from '../documents/ChampionsItems.gql';
import MemberLoadout from '../documents/MemberLoadout.gql';
import { damageIcons, moveTypes } from '../move-options.js';
import { MAX_MEMBER_MOVES } from '../saved-teams.js';
import { useTeams } from '../teams.js';
import { useVirtualWindow } from '../use-virtual-window.js';
import DexSelect from './DexSelect.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MoveChip from './MoveChip.vue';
import TypeBadge from './TypeBadge.vue';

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
const { data, errors, partial, refetch } = useQuery(MemberLoadout, () => ({ id: speciesId.value }));
const { data: bag, errors: itemErrors, refetch: retryItems } = useQuery(ChampionsItems);
const training = ref(false);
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
const search = ref('');
const type = ref('');
/** The species page caches part of this record, so nothing reads it before the rest arrives. */
const species = computed(() => (partial.value ? undefined : data.value?.species));
const learnset = computed(
  () => new Map(species.value?.champions.moves.map((move) => [move.slug, move])),
);
const notice = computed(
  () =>
    ({
      Ready: '',
      MovesPending: 'Champions moves not published yet. Showing its newest game.',
      Absent: 'Not in Pokémon Champions. Showing its newest game.',
    })[species.value?.champions.status ?? 'Ready'],
);
const choices = computed(() =>
  Array.from(learnset.value.values())
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((move) => ({
      move,
      key: normalizeSearchText(move.name),
      stab:
        move.damageClass !== 'Status' &&
        move.type !== null &&
        species.value?.types.includes(move.type),
    })),
);
const matches = computed(() => {
  const term = normalizeSearchText(search.value);
  return choices.value.filter(
    ({ key, move }) =>
      key.includes(term) && (!type.value || move.type?.toLowerCase() === type.value),
  );
});
const full = computed(() => moves.value.length >= MAX_MEMBER_MOVES);
const slots = computed(() =>
  Array.from({ length: MAX_MEMBER_MOVES }, (_, index) => {
    const slug = moves.value[index];
    return { slug, move: slug ? learnset.value.get(slug) : undefined };
  }),
);
const container = shallowRef<HTMLElement | null>(null);
const rowHeight = 64;
const virtual = useVirtualWindow({
  container,
  rowHeight,
  count: computed(() => matches.value.length),
});
const visible = computed(() => matches.value.slice(virtual.start.value, virtual.end.value));

watch([type, search], () => {
  if (container.value) container.value.scrollTop = 0;
  virtual.update();
});

async function navigate(event: KeyboardEvent, index: number) {
  const at = virtual.start.value + index;
  const steps: Record<string, number> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: matches.value.length - 1,
  };
  const next = steps[event.key];
  if (next === undefined || next < 0 || next >= matches.value.length) return;
  event.preventDefault();
  virtual.scrollToIndex(next);
  await nextTick();
  container.value?.querySelector<HTMLElement>('[data-index="' + next + '"]')?.focus();
}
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
      <section class="moves-station">
        <p v-if="notice" class="notice" role="note">{{ notice }}</p>
        <div class="loadout-controls">
          <div class="moveset" role="group" aria-label="Selected moves">
            <button
              type="button"
              v-for="({ slug, move }, i) in slots"
              :key="i"
              :disabled="!slug"
              :aria-label="slug ? 'Remove ' + (move?.name ?? slug) : 'Empty move slot ' + (i + 1)"
              @click="slug && toggleMove(slug)"
            >
              <MoveChip :move="move" :slug="slug" />
              <InstrumentIcon v-if="slug" name="close" :size="16" />
            </button>
          </div>
          <div class="find">
            <label class="field">
              <InstrumentIcon name="search" :size="18" />
              <input
                type="search"
                v-model="search"
                aria-label="Search moves"
                placeholder="Move name"
                autocomplete="off"
              />
            </label>
            <DexSelect
              aria-label="Move type"
              searchable
              :model-value="type"
              :options="moveTypes"
              @update:model-value="type = String($event)"
            />
          </div>
        </div>
        <div
          class="learnset-window"
          ref="container"
          aria-label="Learnset"
          :aria-busy="!data && !errors?.length"
        >
          <div
            v-if="!species && ((data && !partial) || errors?.length)"
            class="tool-empty"
            role="alert"
          >
            Learnset unavailable.
            <button class="key" type="button" @click="refetch()">Retry</button>
          </div>
          <p v-else-if="!species" class="tool-empty">Loading learnset…</p>
          <div v-else-if="!matches.length" class="tool-empty">
            No matching moves
            <button type="button" class="key" @click="search = type = ''">Clear filters</button>
          </div>
          <div
            :style="{
              height: virtual.totalHeight.value + 'px',
              paddingTop: virtual.start.value * rowHeight + 'px',
            }"
          >
            <button
              type="button"
              class="move-choice"
              v-for="({ move, stab }, i) in visible"
              :key="move.slug + '/' + (virtual.start.value + i)"
              :style="{ height: rowHeight + 'px' }"
              :data-type="move.type?.toLowerCase()"
              :data-index="virtual.start.value + i"
              :aria-pressed="moves.includes(move.slug)"
              :disabled="full && !moves.includes(move.slug)"
              @keydown="navigate($event, i)"
              @click="toggleMove(move.slug)"
            >
              <strong>{{ move.name }}</strong>
              <small class="stab" v-if="stab">STAB</small>
              <TypeBadge v-if="move.type" :type="move.type" />
              <span class="metrics">
                <InstrumentIcon :name="damageIcons[move.damageClass]" :size="16" />
                <span>{{ move.damageClass }}</span>
                <span>Pow <b>{{ move.power ?? '—' }}</b></span>
                <span>Acc <b>{{ move.accuracy === null ? '—' : move.accuracy + '%' }}</b></span>
                <span>PP <b>{{ move.pp }}</b></span>
              </span>
              <InstrumentIcon
                class="pick"
                :name="moves.includes(move.slug) ? 'check' : 'plus'"
                :size="18"
              />
            </button>
          </div>
        </div>
      </section>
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
        <template v-if="!full"> · {{ matches.length }} found</template>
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
  color: var(--signal);
  font: 600 0.75rem var(--digits);
  letter-spacing: 0;
}
.notice {
  margin: 0;
  padding: 8px 12px;
  background: var(--inset);
  font: 0.8125rem/1.4 var(--body);
  color: var(--muted);
}
.loadout-controls {
  display: grid;
  gap: 12px;
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--rule);
  background: linear-gradient(150deg, var(--wash), transparent 85%), var(--deck);
}
.moveset,
.setup,
.find {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.moveset button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  padding-right: 8px;
  border: 1px solid var(--divider);
  background: var(--panel);
  min-height: var(--hit);
  border-radius: var(--radius);
  box-shadow: var(--seam);
}
.moveset .move-chip {
  height: 100%;
  font-size: 0.875rem;
  box-shadow: none;
  background: transparent;
}
.moveset .move-chip[data-type] {
  box-shadow: inset 4px 0 var(--type-color);
}
.moveset button:disabled {
  border: 1px dashed var(--rule);
  box-shadow: none;
  opacity: 1;
}
.find {
  grid-template-columns: minmax(0, 1fr) 9.5rem;
  gap: 10px;
}
.setup .legend {
  color: var(--muted);
  font: 600 0.75rem/1rem var(--digits);
  margin-bottom: 5px;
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
.learnset-window {
  min-height: 9rem;
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}
.move-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 5.375rem 22px;
  align-items: center;
  grid-template-rows: 1fr 1fr;
  gap: 0 8px;
  text-align: start;
  padding: 5px 12px;
  width: 100%;
  border-bottom: 1px solid var(--divider);
}
.loadout .move-choice:disabled {
  opacity: 1;
  color: var(--muted);
}
.move-choice:disabled .pick {
  visibility: hidden;
}
.move-choice strong {
  font: 650 0.925rem/1.1 var(--body);
}
.stab {
  font: 600 0.6875rem var(--digits);
  color: var(--type-fg);
}
.move-choice :deep(.type-badge) {
  grid-column: 3;
  justify-self: end;
}
.metrics {
  display: flex;
  gap: 6px;
  align-items: center;
  grid-row: 2;
  grid-column: 1 / 4;
  font: 500 0.75rem var(--body);
  color: var(--muted);
}
.metrics b {
  color: var(--ink);
  font-family: var(--digits);
}
.metrics span:nth-child(2) {
  margin-inline-end: auto;
}
.pick {
  grid-column: 4;
  grid-row: 1/3;
  justify-self: end;
}
.move-choice[aria-pressed='true'] {
  background: color-mix(in srgb, var(--type-color) 14%, var(--panel));
  box-shadow: inset 4px 0 var(--type-color);
}

.stations {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  min-height: 0;
  flex: 1;
}
.moves-station,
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
  gap: 12px;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
}
.setup section {
  min-width: 0;
}
.setup .legend {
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
  .training .moves-station,
  .stations:not(.training) .training-station {
    display: none;
  }
  .loadout .training-tabs {
    display: flex;
    flex: none;
    margin: 10px 10px 0;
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
    padding-inline: 4px;
  }
  .stat-strip {
    grid-template-columns: 2.375rem 40px minmax(0, 1fr) 2ch 40px 3.5ch;
    gap: 4px;
  }
  .stat-strip output {
    font-size: 1.125rem;
  }
  .adjust {
    width: 40px;
    height: 40px;
  }
  .moveset .move-chip {
    font-size: 0.75rem;
  }
  .find {
    grid-template-columns: minmax(0, 1fr) 8rem;
    gap: 6px;
  }
  .find :deep(.trigger) {
    gap: 4px;
    padding-inline: 6px;
  }
  .loadout-controls {
    padding: 8px;
    gap: 8px;
  }
  .move-choice {
    padding-inline: 8px;
    gap: 0 4px;
    grid-template-columns: minmax(0, 1fr) auto auto 18px;
  }
  .metrics {
    gap: 4px;
    font-size: 0.6875rem;
  }
  .move-choice strong {
    font-size: 0.8125rem;
  }
  .stat-strip strong {
    font-size: 0.8125rem;
  }
  .loadout :deep(.sheet-actions) {
    padding: 8px;
  }
  .identity .legend {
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
