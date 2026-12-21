<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useMutation, useQuery, useSyncStatus } from '@flamme-graphql/vue';
import {
  combinedEffectiveness,
  computeOffensiveCoverage,
  computePartyTypeCoverage,
  formatMultiplier,
  type PokemonTypeName,
} from '../../../shared/type-chart.js';
import { formatDexNumber } from '../../../shared/dex-search.js';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import InstrumentSheet from '../../components/InstrumentSheet.vue';
import NavLink from '../../components/NavLink.vue';
import SpeciesPicker from '../../components/SpeciesPicker.vue';
import TypeBadge from '../../components/TypeBadge.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';
import PartyRoster from '../../documents/PartyRoster.gql';
import SetParty from '../../documents/SetParty.gql';
import { MAX_PARTY_SLOTS, usePartyStore } from '../../party-store.js';

const { data, errors, refetch } = useQuery(PartyRoster);
const { partyIds, count, partySaved, seedParty, setParty } = usePartyStore();
const mutation = useMutation(SetParty);
const sync = useSyncStatus();
const writes = computed(() =>
  sync.queue.value.filter((entry) => entry.artifact.name === SetParty.name),
);
const parked = computed(() => writes.value.find((entry) => entry.parked));
const rejected = ref(false);
const undo = shallowRef<readonly number[] | null>(null);
const notice = ref('');
const dialog = ref<number | 'clear' | null>(null);
const selected = ref<PokemonTypeName | null>(null);
const offense = ref(false);
const squad = shallowRef<HTMLElement | null>(null);
const dragging = ref<number | null>(null);
const status = computed(() => {
  if (parked.value || rejected.value) return 'Save failed';
  if (mutation.fetching.value || (writes.value.length && sync.syncing.value)) return 'Saving…';
  if (!partySaved.value || !sync.status.value.durable) return 'Session only';
  if (writes.value.length) return 'Queued';
  return 'On device';
});
watch(
  data,
  (answer) => {
    if (answer?.party) seedParty(answer.party.map((s) => s.id));
  },
  { immediate: true },
);
const index = computed(() => new Map(data.value?.speciesList?.map((s) => [s.id, s])));
const slots = computed(() =>
  Array.from({ length: MAX_PARTY_SLOTS }, (_, i) => {
    const id = partyIds.value[i];
    const species = id ? index.value.get(id) : undefined;
    const multiplier =
      species && selected.value && !offense.value
        ? combinedEffectiveness(selected.value, species.types)
        : null;
    const name = species?.name ?? (id ? formatDexNumber(id) : '');
    return { id, name, species, multiplier };
  }),
);
const teamTypes = computed(() =>
  slots.value.flatMap((slot) => (slot.species ? [slot.species.types] : [])),
);
const rows = computed(() =>
  computePartyTypeCoverage(teamTypes.value).toSorted((a, b) => a.score - b.score),
);
const attacks = computed(() => {
  const groups = computeOffensiveCoverage(teamTypes.value.flat());
  return [
    { label: 'Super effective', value: 2, types: groups.superEffective },
    { label: 'Neutral', value: 1, types: groups.neutral },
    { label: 'Resisted', value: 0.5, types: groups.notVeryEffective },
    { label: 'No effect', value: 0, types: groups.noEffect },
  ];
});
async function save(ids: readonly number[], message: string) {
  dialog.value = null;
  if (ids !== partyIds.value) undo.value = partyIds.value;
  setParty(ids);
  notice.value = message;
  rejected.value = false;
  const current = partyIds.value;
  try {
    await mutation.mutate({
      variables: { ids: current },
      optimistic: { setParty: { party: current.map((id) => ({ id, inParty: true })) } },
    });
  } catch {
    if (partyIds.value === current) rejected.value = true;
  }
}
async function rollback() {
  const previous = undo.value;
  if (!previous) return;
  if (parked.value) await sync.discard(parked.value.id);
  setParty(previous);
  undo.value = null;
  rejected.value = false;
  notice.value = 'Previous party restored';
}
function retry() {
  if (parked.value) void sync.retry();
  else void save(partyIds.value, 'Retrying party save');
}
function select(id: number) {
  if (typeof dialog.value !== 'number') return;
  const next = [...partyIds.value];
  next.splice(dialog.value, 1, id);
  void save(next, (index.value.get(id)?.name ?? formatDexNumber(id)) + ' joined the party');
}
async function move(from: number | null, to: number) {
  dragging.value = null;
  if (from === null || to === from || to < 0 || to >= count.value) return;
  const next = [...partyIds.value];
  const id = next.splice(from, 1)[0]!;
  next.splice(to, 0, id);
  void save(
    next,
    (index.value.get(id)?.name ?? formatDexNumber(id)) + ' moved to slot ' + (to + 1),
  );
  await nextTick();
  squad.value?.querySelector<HTMLElement>('[data-member="' + id + '"] .choose')?.focus();
}
</script>

<template>
  <section class="power-tool builder">
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon name="party" :size="28" />
        <h1>Battle Party</h1>
        <span class="tool-meta">{{ count }} / 6</span>
      </div>
      <div class="tool-row">
        <NavLink
          v-if="count > 1"
          class="key"
          :to="{ path: '/compare', query: { ids: partyIds.join(',') } }"
          ><InstrumentIcon name="compare" :size="18" />Compare</NavLink
        >
        <button type="button" class="key" :disabled="!count" @click="dialog = 'clear'">
          Clear party
        </button>
      </div>
    </header>
    <div class="workbench">
      <section aria-label="Party slots" class="roster">
        <div class="squad" ref="squad">
          <div
            v-for="({ id, name, species, multiplier }, i) in slots"
            :key="id ?? 'empty' + i"
            class="slot"
            :data-member="id"
            :data-affected="multiplier !== null && multiplier !== 1"
            :draggable="!!id"
            @dragstart="dragging = i"
            @dragend="dragging = null"
            @dragover.prevent
            @drop.prevent="move(dragging, i)"
          >
            <button
              type="button"
              class="choose"
              :aria-label="id ? 'Replace ' + name : 'Add member to slot ' + (i + 1)"
              @click="dialog = i"
            >
              <span class="number">0{{ i + 1 }}</span>
              <template v-if="id">
                <img
                  class="sprite-icon"
                  width="48"
                  height="48"
                  alt=""
                  draggable="false"
                  :src="species?.sprites.front ?? '/sprites/' + id + '.png'"
                />
                <span class="member"
                  ><strong>{{ name }}</strong>
                  <span class="type-line"
                    ><TypeBadge v-for="type in species?.types" :key="type" :type="type"
                  /></span>
                </span>
                <b v-if="multiplier !== null" class="hit" :data-factor="multiplier">{{
                  formatMultiplier(multiplier)
                }}</b>
              </template>
              <template v-else
                ><span class="socket"><InstrumentIcon name="plus" :size="18" /></span
                ><span>Add member</span></template
              >
            </button>
            <div v-if="id" class="controls">
              <button
                type="button"
                class="icon-key"
                :disabled="i === 0"
                :aria-label="'Move up ' + name"
                title="Move up"
                @click="move(i, i - 1)"
              >
                <InstrumentIcon name="arrow-up" :size="18" />
              </button>
              <button
                type="button"
                class="icon-key"
                :disabled="i === count - 1"
                :aria-label="'Move down ' + name"
                title="Move down"
                @click="move(i, i + 1)"
              >
                <InstrumentIcon name="arrow-down" :size="18" />
              </button>
              <button
                type="button"
                class="icon-key"
                :aria-label="'Remove ' + name"
                title="Remove"
                @click="
                  save(
                    partyIds.filter((x) => x !== id),
                    'Removed ' + name,
                  )
                "
              >
                <InstrumentIcon name="close" :size="18" />
              </button>
            </div>
          </div>
        </div>
        <div role="status" class="tool-row sync tool-meta">
          <span>{{ notice }}</span><b>{{ status }}</b>
        </div>
        <div class="tool-row" v-if="parked || rejected">
          <button type="button" class="key primary" @click="retry">Retry save</button>
          <button v-if="undo && writes.length <= 1" type="button" class="key" @click="rollback">
            Undo change
          </button>
        </div>
      </section>
      <section class="tool-paper coverage">
        <div class="tool-switch" role="group" aria-label="Coverage">
          <button type="button" :aria-pressed="!offense" @click="offense = false">
            Defensive coverage
          </button>
          <button type="button" :aria-pressed="offense" @click="offense = true">
            Attack by team type
          </button>
        </div>
        <div class="tool-empty" v-if="!data?.speciesList && errors?.length">
          Roster unavailable on this device.<button class="key" type="button" @click="refetch()">
            Retry
          </button>
        </div>
        <div class="tool-empty" v-else-if="!data?.speciesList">Loading roster…</div>
        <div v-else-if="!count" class="tool-empty">
          <InstrumentIcon name="party" :size="48" />
          <h2>Which types threaten your team?</h2>
          <p class="tool-note">Add your first member to check all 18 matchups.</p>
          <button class="key primary" type="button" @click="dialog = 0">Add a member</button>
        </div>
        <template v-else-if="offense">
          <p class="tool-note">
            STAB estimate · Best team type against each single-type defender, before choosing moves.
          </p>
          <section class="attack" v-for="group in attacks" :key="group.label">
            <h3>
              <b :data-factor="group.value">{{ formatMultiplier(group.value) }}</b>
              {{ group.label }} · {{ group.types.length }}
            </h3>
            <div class="type-line">
              <TypeBadge v-for="type in group.types" :key="type" :type="type" size="md" />
            </div>
          </section>
        </template>
        <template v-else>
          <p class="tool-note">
            Worst matchups first · Weak includes 4×. Select a type to inspect each member.
          </p>
          <div class="counts tool-meta">
            <span>Incoming</span><span>Weak</span><span>4×</span><span>Resist</span
            ><span>Immune</span>
          </div>
          <template v-for="row in rows" :key="row.attackType">
            <button
              class="counts"
              type="button"
              :aria-pressed="selected === row.attackType"
              :data-type="row.attackType"
              @click="selected = selected === row.attackType ? null : row.attackType"
            >
              <span class="type-line"
                ><TypeEmblem :type="row.attackType" :size="20" />{{ row.attackType }}</span
              >
              <span
                v-for="(n, j) in [
                  row.weakCount,
                  row.quadWeakCount,
                  row.resistCount,
                  row.immuneCount,
                ]"
                :key="j"
                :data-factor="n ? [2, 4, 0.5, 0][j] : undefined"
                >{{ n }}</span
              >
            </button>
            <div class="breakdown" v-if="selected === row.attackType">
              <span v-for="slot in slots.slice(0, count)" :key="slot.id"
                >{{ slot.species?.name }} <b>{{ formatMultiplier(slot.multiplier ?? 1) }}</b></span
              >
            </div>
          </template>
        </template>
      </section>
    </div>
    <SpeciesPicker
      v-if="typeof dialog === 'number'"
      :index="dialog"
      :ids="partyIds"
      party
      @select="select"
      @close="dialog = null"
    />
    <InstrumentSheet v-else-if="dialog === 'clear'" title="Clear party?" @close="dialog = null">
      Remove all {{ count }} members? Favorites and notes are kept.
      <template #actions
        ><button class="key" type="button" @click="dialog = null">Cancel</button
        ><button class="key primary" type="button" @click="save([], 'Party cleared')">
          Clear party
        </button></template
      >
    </InstrumentSheet>
  </section>
</template>
<style src="../../tools.css"></style>
<style scoped>
.workbench {
  display: grid;
  grid-template-columns: 352px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.roster {
  min-width: 0;
  position: sticky;
  top: 8px;
}
.squad {
  display: grid;
  gap: 6px;
}
.slot {
  min-width: 0;
  display: flex;
  align-items: center;
  background: var(--panel);
  border: 1px solid var(--divider);
  border-radius: var(--radius);
}
.slot:not([data-member]) {
  background: transparent;
  border: 1px dashed var(--rule);
}
.slot[data-affected='true'] {
  border-color: var(--key);
  box-shadow: inset 3px 0 var(--key);
}
.choose {
  min-width: 0;
  flex: 1;
  min-height: 74px;
  text-align: left;
  display: grid;
  position: relative;
  grid-template-columns: 20px 48px minmax(0, 1fr);
  align-items: center;
  gap: 4px;
  padding: 4px;
  font: 600 0.875rem var(--body);
}
.choose:hover,
.counts:hover {
  background: var(--inset);
}
.slot[data-member] .choose {
  cursor: grab;
}
.socket {
  display: grid;
  place-items: center;
  border: 2px dashed var(--rule);
  border-radius: 50%;
  width: 38px;
  height: 38px;
  justify-self: center;
}
.number {
  color: var(--muted);
  font: 500 0.75rem var(--digits);
  text-align: center;
}
.member {
  display: grid;
  gap: 4px;
}
.member .type-line {
  gap: 2px;
}
.member :deep(.type-badge) {
  font-size: 0.6875rem;
  padding-inline: 3px;
  gap: 2px;
}
.member :deep(.type-emblem) {
  width: 13px;
}
.controls {
  display: flex;
  justify-content: center;
}
.hit {
  position: absolute;
  bottom: 2px;
  left: 4px;
  padding: 0 4px;
  border-radius: 3px;
}
.sync {
  margin-top: 10px;
}
.coverage {
  padding: 12px;
}
.coverage .tool-note {
  margin-block: 12px;
}
.counts {
  display: grid;
  grid-template-columns: minmax(92px, 1.6fr) repeat(4, minmax(0, 1fr));
  width: 100%;
  align-items: center;
  text-align: center;
  min-height: 32px;
}
.counts span:first-child {
  text-align: left;
}
button.counts {
  border-top: 1px solid var(--divider);
  min-height: 44px;
  font: 500 0.875rem var(--digits);
}
button.counts span:first-child {
  font: 600 0.875rem var(--body);
}
.counts svg {
  color: var(--type-fg);
}
.counts [data-factor],
.attack b {
  padding: 4px 8px;
  border-radius: 4px;
  justify-self: center;
}
.counts[aria-pressed='true'] {
  box-shadow: inset 0 -2px var(--key);
  background: var(--inset);
}
.breakdown {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 12px;
  background: var(--deck);
  font-size: 0.875rem;
}
.attack {
  padding-block: 12px;
  border-top: 1px solid var(--divider);
}
.attack .type-line {
  margin-top: 12px;
}
@container lcd (max-height: 550px) {
  .roster {
    position: static;
  }
}
@media (max-width: 55.99rem) {
  .workbench {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .roster {
    position: static;
  }
  .squad {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .slot {
    flex-direction: column;
    justify-content: center;
  }
  .choose {
    width: 100%;
    grid-template-columns: 24px minmax(0, 1fr) 24px;
    justify-items: center;
    text-align: center;
    gap: 2px;
  }
  .choose :is(.member, span:last-child:not(.socket)) {
    grid-column: 1/-1;
  }
  .type-line {
    justify-content: center;
  }
  .counts .type-line {
    justify-content: flex-start;
  }
  .hit {
    bottom: auto;
    left: auto;
    right: 4px;
    top: 4px;
  }
  .coverage {
    padding: 8px;
  }
  .counts.tool-meta {
    font: 600 0.6875rem var(--body);
  }
}
@media (max-width: 23rem) {
  .counts {
    grid-template-columns: 84px repeat(3, minmax(0, 1fr)) 50px;
  }
  button.counts .type-line:first-child {
    font-size: 0.75rem;
  }
  .coverage {
    padding: 5px;
  }
}
</style>
