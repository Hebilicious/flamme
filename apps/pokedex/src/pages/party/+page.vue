<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useQuery, useSyncStatus } from '@flamme-graphql/vue';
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
import MemberLoadoutSheet from '../../components/MemberLoadoutSheet.vue';
import MoveChip from '../../components/MoveChip.vue';
import TeamSwitcher from '../../components/TeamSwitcher.vue';
import NavLink from '../../components/NavLink.vue';
import SpeciesPicker from '../../components/SpeciesPicker.vue';
import TypeBadge from '../../components/TypeBadge.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';
import MovesIndex from '../../documents/MovesIndex.gql';
import AbilitiesIndex from '../../documents/AbilitiesIndex.gql';
import PartyRoster from '../../documents/PartyRoster.gql';
import SetParty from '../../documents/SetParty.gql';
import { typeOptions } from '../../move-options.js';
import {
  MAX_MEMBER_MOVES,
  MAX_PARTY_SLOTS,
  MAX_TEAMS,
  usePartyStore,
  type TeamMember,
} from '../../party-store.js';
import { usePartyWrite } from '../../party-write.js';
import { setActiveSpecimenTypes } from '../../telemetry.js';

const { data, errors, refetch } = useQuery(PartyRoster);
const {
  partyIds,
  count,
  partySaved,
  seedParty,
  setParty,
  setMembers,
  memberOf,
  teams,
  activeTeam,
  activeTeamId,
  activeMembers,
  createTeam,
  renameTeam,
  duplicateTeam,
  deleteTeam,
} = usePartyStore();
const { submit, fetching, rejected } = usePartyWrite();
const editing = ref<number | null>(null);
const {
  data: moves,
  errors: moveErrors,
  refetch: retryMoves,
} = useQuery(
  MovesIndex,
  {},
  {
    enabled: () =>
      editing.value !== null || activeMembers.value.some((member) => member.moves.length > 0),
  },
);
const { data: abilities } = useQuery(
  AbilitiesIndex,
  {},
  {
    enabled: () => activeMembers.value.some((member) => member.ability !== null),
  },
);
const catalog = computed(() => new Map(moves.value?.moves.map((move) => [move.slug, move])));
const abilityNames = computed(
  () => new Map(abilities.value?.abilities.map((ability) => [ability.slug, ability.name])),
);
const sync = useSyncStatus();
const writes = computed(() =>
  sync.queue.value.filter((entry) => entry.artifact.name === SetParty.name),
);
const parked = computed(() => writes.value.find((entry) => entry.parked));
const undo = shallowRef<readonly TeamMember[] | null>(null);
const notice = ref('');
const dialog = ref<number | 'clear' | 'rename' | 'delete' | null>(null);
const teamName = ref('');
const selected = ref<PokemonTypeName | null>(null);
const offense = ref(false);
const squad = shallowRef<HTMLElement | null>(null);
const dragging = ref<number | null>(null);
const status = computed(() => {
  if (parked.value || rejected.value) return 'Save failed';
  if (fetching.value || (writes.value.length && sync.syncing.value)) return 'Saving…';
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
    const member = activeMembers.value[i];
    const id = member?.id;
    const species = id ? index.value.get(id) : undefined;
    const multiplier =
      species && selected.value && !offense.value
        ? combinedEffectiveness(selected.value, species.types)
        : null;
    const name = species?.name ?? (id ? formatDexNumber(id) : '');
    const ability = member?.ability
      ? (abilityNames.value.get(member.ability) ?? member.ability.replaceAll('-', ' '))
      : null;
    const tera = typeOptions.find((type) => type.value === member?.teraType?.toLowerCase());
    return { id, name, species, multiplier, member, ability, tera };
  }),
);
const editor = computed(() => slots.value.find((slot) => slot.id === editing.value));
watch(
  () => editor.value?.species ?? slots.value[0]?.species,
  (species) => setActiveSpecimenTypes(species?.types[0] ?? null, species?.types[1] ?? null),
  { immediate: true },
);
const teamTypes = computed(() =>
  slots.value.flatMap((slot) => (slot.species ? [slot.species.types] : [])),
);
const rows = computed(() =>
  computePartyTypeCoverage(teamTypes.value).toSorted((a, b) => a.score - b.score),
);
const offenseSource = computed(() => {
  const types: string[] = [];
  let chosen = 0;
  let fallback = 0;
  for (const { member, species } of slots.value) {
    if (!member || !species) continue;
    const damaging = member.moves.flatMap((slug) => {
      const move = catalog.value.get(slug);
      return move?.type && move.damageClass !== 'Status' ? [move.type] : [];
    });
    chosen += damaging.length;
    if (!damaging.length) fallback++;
    types.push(...(damaging.length ? damaging : species.types));
  }
  return { types, chosen, fallback };
});
const waitingForMoves = computed(
  () => !moves.value && activeMembers.value.some((member) => member.moves.length),
);
const attacks = computed(() => {
  const groups = computeOffensiveCoverage(offenseSource.value.types);
  return [
    { label: 'Super effective', value: 2, types: groups.superEffective },
    { label: 'Neutral', value: 1, types: groups.neutral },
    { label: 'Resisted', value: 0.5, types: groups.notVeryEffective },
    { label: 'No effect', value: 0, types: groups.noEffect },
  ];
});
watch(activeTeamId, () => {
  selected.value = null;
  editing.value = null;
  undo.value = null;
  notice.value = '';
});
function newTeam(copy: boolean) {
  const team = copy ? duplicateTeam(activeTeamId.value) : createTeam();
  if (team) void submit();
}
function rename() {
  renameTeam(activeTeamId.value, teamName.value);
  dialog.value = null;
}
function removeTeam() {
  dialog.value = null;
  if (deleteTeam(activeTeamId.value)) void submit();
}
function save(ids: readonly number[], message: string) {
  dialog.value = null;
  undo.value = activeMembers.value;
  setParty(ids);
  notice.value = message;
  void submit();
}
async function rollback() {
  const previous = undo.value;
  if (!previous) return;
  if (parked.value) await sync.discard(parked.value.id);
  if (previous !== undo.value) return;
  setMembers(previous.map((member) => memberOf(member.id) ?? member));
  undo.value = null;
  rejected.value = false;
  notice.value = 'Previous party restored';
}
function retry() {
  if (parked.value) void sync.retry();
  else void submit();
}
function select(id: number) {
  if (typeof dialog.value !== 'number') return;
  const next = [...partyIds.value];
  next.splice(dialog.value, 1, id);
  save(next, (index.value.get(id)?.name ?? formatDexNumber(id)) + ' joined the party');
}
async function reorder(from: number | null, to: number) {
  dragging.value = null;
  if (from === null || to === from || to < 0 || to >= count.value) return;
  const next = [...partyIds.value];
  const id = next.splice(from, 1)[0]!;
  next.splice(to, 0, id);
  save(next, (index.value.get(id)?.name ?? formatDexNumber(id)) + ' moved to slot ' + (to + 1));
  await nextTick();
  squad.value?.querySelector<HTMLElement>('[data-member="' + id + '"] .choose')?.focus();
}
</script>

<template>
  <section class="power-tool builder">
    <header class="tool-head">
      <div class="tool-heading">
        <InstrumentIcon name="party" :size="28" />
        <h1>Battle Box</h1>
        <span class="tool-meta">{{ teams.length }} / {{ MAX_TEAMS }} teams</span>
      </div>
      <div class="tool-row">
        <NavLink
          class="key"
          :disabled="count < 2"
          :to="{ path: '/compare', query: { ids: partyIds.join(',') } }"
        >
          <InstrumentIcon name="compare" :size="18" />Compare
        </NavLink>
        <button type="button" class="key" :disabled="!count" @click="dialog = 'clear'">
          Clear party
        </button>
      </div>
    </header>
    <div class="box-bar">
      <TeamSwitcher @switch="submit" />
      <div class="team-actions">
        <button
          type="button"
          class="key primary new-team"
          :disabled="teams.length >= MAX_TEAMS"
          @click="newTeam(false)"
        >
          <InstrumentIcon name="plus" :size="16" />New team
        </button>
        <button
          type="button"
          class="key"
          @click="
            teamName = activeTeam.name;
            dialog = 'rename';
          "
        >
          Rename
        </button>
        <button
          type="button"
          class="key"
          :disabled="teams.length >= MAX_TEAMS"
          @click="newTeam(true)"
        >
          Duplicate
        </button>
        <button
          type="button"
          class="key delete"
          :disabled="teams.length <= 1"
          @click="dialog = 'delete'"
        >
          Delete
        </button>
      </div>
    </div>
    <div role="status" class="sync tool-meta">
      <span>{{ notice }}</span><b>{{ status }}</b>
      <template v-if="parked || rejected">
        <button type="button" class="key primary" @click="retry">Retry save</button>
        <button v-if="undo && writes.length <= 1" type="button" class="key" @click="rollback">
          Undo change
        </button>
      </template>
    </div>
    <div class="workbench">
      <section aria-label="Party slots" class="roster">
        <div class="squad" ref="squad">
          <div
            v-for="({ id, name, species, multiplier, member, ability, tera }, i) in slots"
            :key="id ?? 'empty' + i"
            class="slot"
            :data-member="id"
            :data-type="species?.types[0]?.toLowerCase()"
            :data-affected="multiplier !== null && multiplier !== 1"
            :draggable="!!id"
            @dragstart="dragging = i"
            @dragend="dragging = null"
            @dragover.prevent
            @drop.prevent="reorder(dragging, i)"
          >
            <button
              type="button"
              class="choose"
              :aria-label="id ? 'Replace ' + name : 'Add member to slot ' + (i + 1)"
              @click="dialog = i"
            >
              <span class="number" :class="{ measured: multiplier !== null }">0{{ i + 1 }}</span>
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
            <button
              type="button"
              v-if="member"
              class="loadout-key"
              :aria-label="'Edit ' + name + ' loadout'"
              aria-haspopup="dialog"
              @click="editing = member.id"
            >
              <span class="badges">
                <span :title="ability ?? 'Ability'"
                  ><InstrumentIcon name="abilities" :size="15" />{{ ability ?? 'Ability' }}</span
                >
                <span :data-type="tera?.value">
                  <TypeEmblem v-if="tera" :type="tera.value" :size="15" />
                  <InstrumentIcon v-else name="shiny" :size="15" />
                  {{ tera?.label ?? 'Tera' }}
                </span>
              </span>
              <span class="move-grid">
                <MoveChip
                  v-for="n in MAX_MEMBER_MOVES"
                  :key="n"
                  :move="catalog.get(member.moves[n - 1] ?? '')"
                  :slug="member.moves[n - 1]"
                />
              </span>
              <span class="open-label"
                ><InstrumentIcon name="moves" :size="17" />Loadout
                <InstrumentIcon name="chevron-right" :size="15"
              /></span>
            </button>
            <div v-if="id" class="controls">
              <button
                type="button"
                class="icon-key"
                :disabled="i === 0"
                :aria-label="'Move up ' + name"
                title="Move up"
                @click="reorder(i, i - 1)"
              >
                <InstrumentIcon name="arrow-up" :size="18" />
              </button>
              <button
                type="button"
                class="icon-key"
                :disabled="i === count - 1"
                :aria-label="'Move down ' + name"
                title="Move down"
                @click="reorder(i, i + 1)"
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
      </section>
      <section class="tool-paper coverage">
        <div class="tool-switch" role="group" aria-label="Coverage">
          <button type="button" :aria-pressed="!offense" @click="offense = false">Defense</button>
          <button type="button" :aria-pressed="offense" @click="offense = true">Offense</button>
        </div>
        <div class="tool-empty" v-if="!data?.speciesList && errors?.length">
          Roster unavailable.<button class="key" type="button" @click="refetch()">Retry</button>
        </div>
        <div class="tool-empty" v-else-if="!data?.speciesList">Loading roster…</div>
        <div v-else-if="!count" class="tool-empty">
          <InstrumentIcon name="party" :size="48" />
          <h2>No members</h2>
          <button class="key primary" type="button" @click="dialog = 0">Add a member</button>
        </div>
        <div class="tool-empty" v-else-if="offense && waitingForMoves">
          <template v-if="moveErrors?.length">
            Moves unavailable.
            <button type="button" class="key" @click="retryMoves()">Retry</button>
          </template>
          <template v-else>Loading moves…</template>
        </div>
        <template v-else-if="offense">
          <div class="sources legend">
            <span v-if="offenseSource.chosen">Moves ({{ offenseSource.chosen }})</span>
            <span v-if="offenseSource.fallback">STAB fallback · {{ offenseSource.fallback }}</span>
          </div>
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
          <div class="breakdown" aria-live="polite">
            <template v-if="selected">
              <span v-for="slot in slots.slice(0, count)" :key="slot.id">
                <span :title="slot.species?.name">{{ slot.species?.name }}</span> <b>{{
                  formatMultiplier(slot.multiplier ?? 1)
                }}</b>
              </span>
            </template>
            <span v-else class="tool-note">Select an incoming type</span>
          </div>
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
          </template>
        </template>
      </section>
    </div>
    <MemberLoadoutSheet
      v-if="editor?.member"
      :name="editor.name"
      :member="editor.member"
      @close="editing = null"
    />
    <SpeciesPicker
      v-if="typeof dialog === 'number'"
      :index="dialog"
      :ids="partyIds"
      party
      @select="select"
      @close="dialog = null"
    />
    <InstrumentSheet v-else-if="dialog === 'rename'" title="Rename team" @close="dialog = null">
      <label class="field"
        ><input
          aria-label="Team name"
          v-model="teamName"
          autofocus
          maxlength="40"
          @keydown.enter.prevent="teamName.trim() && rename()"
      /></label>
      <template #actions>
        <button type="button" class="key" @click="dialog = null">Cancel</button>
        <button type="button" class="key primary" :disabled="!teamName.trim()" @click="rename">
          Save name
        </button>
      </template>
    </InstrumentSheet>
    <InstrumentSheet
      v-else-if="dialog === 'delete'"
      :title="'Delete ' + activeTeam.name + '?'"
      @close="dialog = null"
    >
      This removes the team and its loadouts permanently.
      <template #actions>
        <button type="button" class="key" @click="dialog = null">Cancel</button>
        <button type="button" class="key primary" @click="removeTeam">Delete team</button>
      </template>
    </InstrumentSheet>
    <InstrumentSheet v-else-if="dialog === 'clear'" title="Clear party?" @close="dialog = null">
      Remove all members and their loadouts from {{ activeTeam.name }}?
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
.builder {
  container: box / inline-size;
}
.box-bar,
.workbench {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(25rem, 36%);
  gap: 16px;
  align-items: start;
}
.box-bar {
  align-items: center;
}
.team-actions,
.sync,
.controls,
.badges,
.badges > span,
.open-label,
.sources {
  display: flex;
  align-items: center;
  gap: 6px;
}
.team-actions .key {
  flex: auto;
  padding-inline: 6px;
  white-space: nowrap;
}
.delete {
  color: var(--key);
}
.sync {
  min-height: 2rem;
  gap: 8px;
}
.sync span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sync b {
  min-width: 12ch;
}
.roster {
  min-width: 0;
  container: roster / inline-size;
}
.squad {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.slot {
  display: grid;
  grid-template-rows: 64px minmax(0, 1fr);
  min-width: 0;
  position: relative;
  background:
    radial-gradient(
      ellipse 85% 100% at 10% 0,
      color-mix(in srgb, var(--type-color) 25%, transparent),
      transparent
    ),
    var(--panel);
  border: 1px solid var(--divider);
  box-shadow: var(--seam), var(--lift);
  border-radius: 12px;
  padding: 6px;
  height: 14rem;
}
.slot:not([data-member]) {
  background: color-mix(in srgb, var(--panel) 36%, transparent);
  border: 1px dashed var(--rule);
  box-shadow: none;
}
.slot[data-affected='true'] {
  border-color: var(--key);
  box-shadow: inset 3px 0 var(--key);
}
.choose {
  min-width: 0;
  text-align: left;
  display: grid;
  position: relative;
  grid-template-columns: 22px 48px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  padding-inline: 4px;
  font: 600 0.9375rem var(--body);
  border-radius: var(--radius);
}
.slot:not([data-member]) .choose {
  grid-row: 1/-1;
  justify-items: center;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  color: var(--muted);
}
.slot:not([data-member]) .number {
  position: absolute;
  top: 8px;
  left: 6px;
}
.slot[data-member] .choose {
  cursor: grab;
}
.socket {
  display: grid;
  place-items: center;
  border: 1px dashed var(--rule);
  border-radius: 50%;
  width: 44px;
  height: 44px;
}
.number {
  color: var(--muted);
  font: 500 0.75rem var(--digits);
  text-align: center;
}
.member {
  display: grid;
  grid-template-rows: 20px 24px;
  gap: 4px;
  min-width: 0;
}
.member strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.member .type-line {
  flex-wrap: nowrap;
  gap: 3px;
}
.member :deep(.type-badge) {
  font-size: 0.6875rem;
  padding-inline: 3px;
  gap: 2px;
}
.member :deep(.type-emblem) {
  width: 13px;
}
.hit {
  position: absolute;
  right: 4px;
  top: 6px;
  font-size: 0.8125rem;
  padding: 2px 4px;
  border-radius: 4px;
}
.loadout-key {
  display: grid;
  grid-template-rows: 28px minmax(0, 1fr) var(--hit);
  gap: 6px;
  min-width: 0;
  border-radius: var(--radius);
}
.badges {
  justify-content: space-between;
  color: var(--muted);
  font: 600 0.75rem/1rem var(--body);
  text-transform: capitalize;
}
.badges > span {
  gap: 4px;
  background: var(--inset);
  border-radius: 5px;
  padding: 4px 6px;
}
.badges > span[data-type] {
  color: var(--type-fg);
  background: color-mix(in srgb, var(--type-color) 24%, var(--panel));
}
.move-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}
.open-label {
  min-height: var(--hit);
  margin-inline-end: calc(3 * var(--hit) + 6px);
  padding-inline: 10px;
  color: var(--accent-ink);
  justify-content: center;
  background: var(--panel);
  border-radius: var(--radius);
  border: 1px solid var(--rule);
  box-shadow: var(--seam);
  font: 600 0.875rem var(--body);
}
.controls {
  position: absolute;
  bottom: 6px;
  right: 6px;
  gap: 0;
}
.coverage {
  padding: 12px;
  min-height: 24rem;
  border-radius: 12px;
}
.coverage .tool-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
}
.breakdown,
.sources {
  padding: 6px 8px;
  border-radius: var(--radius);
  background: var(--inset);
  margin-top: 8px;
  min-height: 3.75rem;
}
.breakdown {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-content: center;
  gap: 6px;
  font-size: 0.8125rem;
}
.breakdown .tool-note {
  grid-column: 1/-1;
}
.breakdown > span {
  display: flex;
  gap: 4px;
}
.breakdown span span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sources {
  flex-wrap: wrap;
  justify-content: center;
}
.sources span {
  background: var(--rail);
  color: var(--on-rail);
  padding: 6px 8px;
  border-radius: 5px;
}
.attack {
  padding-block: 12px;
  border-bottom: 1px solid var(--divider);
}
.attack .type-line {
  margin-top: 10px;
}
@container box (max-width: 61rem) {
  .workbench {
    grid-template-columns: minmax(0, 1fr);
  }
  .box-bar {
    gap: 8px;
    grid-template-columns: minmax(0, 1fr) minmax(21rem, 47%);
  }
}
@container box (max-width: 43rem) {
  .box-bar {
    grid-template-columns: minmax(0, 1fr);
  }
  .team-actions {
    display: grid;
    grid-template-columns: 1.2fr 1fr 1.12fr 0.88fr;
    gap: 4px;
  }
  .team-actions .key {
    padding: 2px;
    gap: 2px;
    font-size: 0.8125rem;
  }
  .builder .tool-head {
    gap: 4px;
  }
  .builder .tool-head .tool-row {
    gap: 6px;
  }
  .coverage {
    padding: 8px;
  }
  .counts.tool-meta {
    font: 600 0.6875rem var(--body);
  }
}
@container roster (max-width: 36rem) {
  .squad {
    gap: 6px;
  }
  .slot {
    height: 21.5rem;
    grid-template-rows: 64px minmax(0, 1fr) var(--hit);
    padding: 4px;
  }
  .slot[data-member] .choose {
    grid-template-columns: 40px minmax(0, 1fr);
    grid-template-rows: 38px 24px;
    gap: 2px 3px;
    padding-inline: 0;
    font-size: 0.8125rem;
  }
  .slot[data-member] .number {
    position: absolute;
    bottom: 6px;
    left: 3px;
    font-size: 0.625rem;
  }
  .number.measured {
    visibility: hidden;
  }
  .member {
    display: contents;
  }
  .member .type-line {
    grid-column: 1/-1;
    justify-self: end;
  }
  .slot .sprite-icon {
    width: 38px;
    height: 38px;
  }
  .loadout-key {
    grid-template-rows: 48px minmax(0, 1fr) var(--hit);
    gap: 4px;
  }
  .badges {
    flex-direction: column;
    justify-content: center;
    gap: 0;
  }
  .badges > span {
    background: transparent;
    padding-block: 3px;
  }
  .move-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 3px;
  }
  .move-grid :deep(.move-chip) {
    min-height: 0;
    font-size: 0.75rem;
  }
  .controls {
    position: static;
    justify-content: center;
  }
  .open-label {
    margin: 0;
  }
  .hit {
    top: auto;
    bottom: 4px;
    left: 0;
    right: auto;
    font-size: 0.6875rem;
  }
}
@container box (max-width: 22rem) {
  .counts {
    grid-template-columns: 84px repeat(3, minmax(0, 1fr)) 50px;
  }
  button.counts .type-line:first-child {
    font-size: 0.75rem;
  }
  .coverage {
    padding: 5px;
  }
  .team-actions .key {
    font-size: 0.75rem;
  }
  .new-team svg {
    display: none;
  }
  .member :deep(.type-emblem) {
    display: none;
  }
  .breakdown {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 5rem;
  }
}
</style>
