<script setup vapor lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { prefetch } from '@flamme-graphql/router';
import { useFlamme, useQuery, useSyncStatus } from '@flamme-graphql/vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';
import {
  combinedEffectiveness,
  computeOffensiveCoverage,
  computePartyTypeCoverage,
  formatMultiplier,
  normalizeTypeName,
} from '../../../shared/type-chart.js';
import { formatDexNumber } from '../../../shared/dex-search.js';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import InstrumentSheet from '../../components/InstrumentSheet.vue';
import MemberLoadoutSheet from '../../components/MemberLoadoutSheet.vue';
import MoveChip from '../../components/MoveChip.vue';
import TeamSwitcher from '../../components/TeamSwitcher.vue';
import SpeciesPicker from '../../components/SpeciesPicker.vue';
import TypeBadge from '../../components/TypeBadge.vue';
import TypeEmblem from '../../components/TypeEmblem.vue';
import MemberLoadout from '../../documents/MemberLoadout.gql';
import MovesIndex from '../../documents/MovesIndex.gql';
import AbilitiesIndex from '../../documents/AbilitiesIndex.gql';
import { useTeamItems } from '../../team-items.js';
import ScreenScene from '../../components/ScreenScene.vue';
import SpecimenDial from '../../components/SpecimenDial.vue';
import ItemIcon from '../../components/ItemIcon.vue';
import NavLink from '../../components/NavLink.vue';
import PartyRoster from '../../documents/PartyRoster.gql';
import SetParty from '../../documents/SetParty.gql';
import {
  MAX_MEMBER_MOVES,
  MAX_PARTY_SLOTS,
  MAX_TEAMS,
  usePartyStore,
  type TeamMember,
} from '../../party-store.js';
import { canWarmSpecies } from '../../prefetch.js';
import { usePartyWrite } from '../../party-write.js';
import { queryValue } from '../../query-value.js';
import { useSheets } from '../../sheet.js';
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
const route = useRoute();
const router = useRouter();
const sheets = useSheets();
const client = useFlamme();
const editing = computed(() => sheets.numbered('loadout'));
/** The slot being filled or replaced, from 0; the URL counts from 1. */
const choosing = computed(() => {
  const slot = sheets.numbered('slot');
  return slot !== null && slot >= 1 && slot <= MAX_PARTY_SLOTS ? slot - 1 : null;
});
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
/** Every member's loadout is ready before its key is pressed. */
watch(
  partyIds,
  (ids) => {
    if (!canWarmSpecies()) return;
    for (const id of ids) void prefetch(client, MemberLoadout, { id }).catch(() => undefined);
  },
  { immediate: true },
);
const writes = computed(() =>
  sync.queue.value.filter((entry) => entry.artifact.name === SetParty.name),
);
const parked = computed(() => writes.value.find((entry) => entry.parked));
const undo = shallowRef<readonly TeamMember[] | null>(null);
const notice = ref('');
const dialog = ref<'clear' | 'rename' | 'delete' | null>(null);
const teamName = ref('');
const selected = computed(() => normalizeTypeName(queryValue(route.query['type']) ?? ''));
const offense = computed(() => route.query['view'] === 'offense');
function show(change: LocationQueryRaw) {
  void router.replace({ query: { ...route.query, ...change } });
}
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
const { inventory, warning, duplicates } = useTeamItems();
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
    const item = member?.item ? inventory.value.get(member.item) : null;
    return { id, name, species, multiplier, member, ability, item };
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
const rows = computed(() => computePartyTypeCoverage(teamTypes.value));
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
  if (selected.value) show({ type: undefined });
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
  void sheets.close();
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
async function select(id: number) {
  const slot = choosing.value;
  if (slot === null) return;
  const next = [...partyIds.value];
  const adding = slot >= next.length;
  next.splice(slot, 1, id);
  save(next, (index.value.get(id)?.name ?? formatDexNumber(id)) + ' joined the party');
  await nextTick();
  const focus =
    adding && next.length < MAX_PARTY_SLOTS
      ? '.slot:not([data-member]) .choose'
      : '[data-member="' + id + '"] .loadout-key';
  squad.value?.querySelector<HTMLElement>(focus)?.focus();
}
let press: PointerEvent | undefined;
/** Only the card itself lifts: a press on one of its keys stays a press, however far it slides. */
function lift(event: DragEvent, slot: number) {
  if (press?.target instanceof Element && press.target.closest('.loadout-key, .controls, a')) {
    event.preventDefault();
    return;
  }
  dragging.value = slot;
}
/** A card let go where it was picked up was pressed, not moved. */
function drop(event: DragEvent, slot: number) {
  if (
    dragging.value === slot &&
    press &&
    Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < 24
  )
    void sheets.open('slot-' + (slot + 1));
  void reorder(dragging.value, slot);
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
  <section class="power-tool builder" aria-labelledby="party-title">
    <h1 class="visually-hidden" id="party-title" tabindex="-1">Battle Box</h1>
    <div class="box-bar">
      <div class="team-list">
        <TeamSwitcher @switch="submit" />
        <span class="tool-meta">{{ teams.length }} / {{ MAX_TEAMS }} teams</span>
      </div>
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
        <button type="button" class="key" :disabled="!count" @click="dialog = 'clear'">
          Clear party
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
    <ScreenScene>
      <div class="workbench" :class="{ empty: !count }">
        <p v-if="warning" class="warning" role="alert">{{ warning }}</p>
        <section aria-label="Party slots" class="roster">
          <div class="squad" ref="squad">
            <div
              v-for="({ id, name, species, multiplier, member, ability, item }, i) in slots"
              :key="id ?? 'empty' + i"
              class="slot"
              :data-member="id"
              :data-type="species?.types[0]?.toLowerCase()"
              :data-affected="multiplier !== null && multiplier !== 1"
              :draggable="!!id"
              @pointerdown="press = $event"
              @dragstart="lift($event, i)"
              @dragend="dragging = null"
              @dragover.prevent
              @drop.prevent="drop($event, i)"
            >
              <button
                type="button"
                class="choose"
                :aria-label="id ? 'Replace ' + name : 'Add member to slot ' + (i + 1)"
                @click="sheets.open('slot-' + (i + 1))"
              >
                <span class="number" :class="{ measured: multiplier !== null && multiplier !== 1 }"
                  >0{{ i + 1 }}</span
                >
                <template v-if="id">
                  <SpecimenDial :id="id" />
                  <span class="member">
                    <strong>{{ name }}</strong>
                    <span class="type-line"
                      ><TypeBadge v-for="type in species?.types" :key="type" :type="type"
                    /></span>
                  </span>
                  <b
                    v-if="multiplier !== null && multiplier !== 1"
                    class="hit"
                    :data-factor="multiplier"
                    >{{ formatMultiplier(multiplier) }}</b
                  >
                </template>
                <template v-else>
                  <span class="socket"><InstrumentIcon name="plus" :size="21" /></span>
                  <span v-if="i === count">Add a member</span>
                </template>
              </button>
              <template v-if="member">
                <div class="badges">
                  <NavLink
                    v-if="member.item"
                    class="gear"
                    :class="{ conflict: duplicates.has(member.item) }"
                    :to="{ path: '/items', query: { item: member.item } }"
                  >
                    <ItemIcon v-if="item" :icon="item.icon" />
                    {{ item?.name ?? member.item.replaceAll('-', ' ') }}
                  </NavLink>
                  <span v-else><InstrumentIcon name="items" :size="16" />No item</span>
                  <span
                    ><InstrumentIcon name="profile" :size="16" />{{
                      member.alignment ?? 'Neutral'
                    }}</span
                  >
                  <span v-if="ability"
                    ><InstrumentIcon name="abilities" :size="16" />{{ ability }}</span
                  >
                </div>
                <button
                  type="button"
                  class="loadout-key"
                  :aria-label="'Edit ' + name + ' loadout'"
                  aria-haspopup="dialog"
                  @click="sheets.open('loadout-' + member.id)"
                >
                  <span v-if="member.moves.length" class="move-grid">
                    <MoveChip
                      v-for="n in MAX_MEMBER_MOVES"
                      :key="n"
                      :move="catalog.get(member.moves[n - 1] ?? '')"
                      :slug="member.moves[n - 1]"
                    />
                  </span>
                  <span class="open-label"
                    ><InstrumentIcon name="moves" :size="17" />Loadout<InstrumentIcon
                      name="chevron-right"
                      :size="15"
                  /></span>
                </button>
              </template>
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
        <section class="coverage">
          <div v-if="count" class="tool-switch" role="group" aria-label="Coverage">
            <button type="button" :aria-pressed="!offense" @click="show({ view: undefined })">
              Defense
            </button>
            <button type="button" :aria-pressed="offense" @click="show({ view: 'offense' })">
              Offense
            </button>
          </div>
          <div class="tool-empty" v-if="!data?.speciesList && errors?.length">
            Roster unavailable.<button class="key" type="button" @click="refetch()">Retry</button>
          </div>
          <div class="tool-empty" v-else-if="!data?.speciesList">Loading roster…</div>
          <div v-else-if="!count" class="standby" aria-hidden="true">
            <InstrumentIcon name="species" :size="220" />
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
              <span v-if="offenseSource.fallback"
                >STAB fallback · {{ offenseSource.fallback }}</span
              >
            </div>
            <section class="attack" v-for="group in attacks" :key="group.label">
              <h3>
                <b v-if="group.value !== 1" :data-factor="group.value">{{
                  formatMultiplier(group.value)
                }}</b>
                {{ group.label }} · {{ group.types.length }}
              </h3>
              <div class="type-line">
                <TypeBadge v-for="type in group.types" :key="type" :type="type" size="md" />
              </div>
            </section>
          </template>
          <template v-else>
            <div class="breakdown" aria-live="polite">
              <strong>{{ selected ? selected + ' attacks' : 'Incoming attacks' }}</strong>
              <span v-if="selected"
                >{{ rows.find((row) => row.attackType === selected)?.weakCount }} weak</span
              >
              <span v-else>Weak / Resist</span>
            </div>
            <div class="board">
              <button
                v-for="row in rows"
                :key="row.attackType"
                class="counts"
                type="button"
                :aria-label="
                  row.attackType +
                  ': ' +
                  row.weakCount +
                  ' weak, ' +
                  row.quadWeakCount +
                  ' at 4×, ' +
                  row.resistCount +
                  ' resist, ' +
                  row.immuneCount +
                  ' immune'
                "
                :aria-pressed="selected === row.attackType"
                :data-type="row.attackType"
                @click="show({ type: selected === row.attackType ? undefined : row.attackType })"
              >
                <TypeEmblem :type="row.attackType" :size="23" />
                <strong>{{ row.attackType }}</strong>
                <span>
                  <b :data-factor="row.weakCount ? 2 : undefined">{{ row.weakCount }}</b>
                  <b :data-factor="row.resistCount ? 0.5 : undefined">{{ row.resistCount }}</b>
                </span>
                <small>
                  {{ row.quadWeakCount ? row.quadWeakCount + ' at 4×' : '' }}
                  {{ row.immuneCount ? row.immuneCount + ' immune' : '' }}
                </small>
              </button>
            </div>
          </template>
        </section>
      </div>
    </ScreenScene>
    <MemberLoadoutSheet
      v-if="editor?.member"
      :name="editor.name"
      :member="editor.member"
      @close="sheets.close()"
    />
    <SpeciesPicker
      v-if="choosing !== null"
      :index="choosing"
      :ids="partyIds"
      @select="select"
      @close="sheets.close()"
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
.builder {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  padding-block: 8px 10px;
  height: 100cqh;
  container: box / inline-size;
}
.team-list {
  display: flex;
  gap: 10px;
  align-items: center;
  min-width: 0;
  flex: 1;
}
.team-list .tool-meta {
  white-space: nowrap;
}
.box-bar,
.team-actions,
.sync,
.badges,
.badges > *,
.controls,
.open-label,
.sources,
.breakdown {
  display: flex;
  align-items: center;
  gap: 6px;
}
.box-bar {
  gap: 12px;
}
.box-bar :deep(.team-rail) {
  flex: 1;
}
.team-actions .key {
  padding-inline: 10px;
}
.delete,
.warning,
.conflict {
  color: var(--key);
}
.sync {
  min-height: 30px;
  justify-content: space-between;
  gap: 8px;
}
.sync span {
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
  flex: 1;
}
.workbench {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr) minmax(21rem, 34%);
  grid-template-rows: minmax(0, 1fr);
  padding: 12px;
  gap: 16px;
}
.warning {
  grid-column: 1/-1;
  background: var(--panel);
  border-radius: 10px;
  padding: 8px 12px;
  font-weight: 600;
}
.workbench:has(.warning) {
  grid-template-rows: auto minmax(0, 1fr);
}
.roster,
.coverage {
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  container: roster / inline-size;
  padding: 3px;
}
.squad {
  display: grid;
  align-content: start;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  min-height: 100%;
}
.slot {
  --pitch: clamp(120px, (100cqh - 160px) / 3, 206px);
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-items: center;
  position: relative;
  min-width: 0;
  background:
    radial-gradient(
      ellipse at 0 0,
      color-mix(in srgb, var(--type-color) 30%, transparent),
      transparent 70%
    ),
    var(--glass-face);
  border: 1px solid var(--rule);
  box-shadow: var(--seam), var(--lift);
  border-radius: 16px;
  padding: 5px;
  min-height: var(--pitch);
}
.slot:not([data-member]) {
  background: color-mix(in srgb, var(--glass-face) 42%, transparent);
  border: 1px dashed var(--rule);
  box-shadow: inset 0 2px 6px #0001;
}
.slot[data-affected='true'] {
  border-color: var(--key);
  box-shadow: inset 4px 0 var(--key);
}
.choose {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  position: relative;
  padding: 0 6px;
  border-radius: 10px;
  font: 650 1rem var(--display);
  text-align: start;
}
.slot:not([data-member]) .choose {
  grid-column: 1/-1;
  grid-row: 1/-1;
  align-self: stretch;
  justify-content: center;
  color: var(--muted);
  font: 600 1rem var(--body);
}
.socket {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  box-shadow:
    inset 0 2px 4px #0004,
    0 1px #fff5;
  border-radius: 50%;
  background: var(--inset);
}
.number {
  font: 500 0.75rem var(--digits);
  color: var(--muted);
}
.slot:not([data-member]) .number {
  position: absolute;
  top: 6px;
  left: 6px;
}
.choose .specimen-dial {
  width: clamp(50px, 10cqw, 68px);
  margin: 0;
  flex: none;
}
.member strong {
  font: 700 clamp(1rem, 4.25cqw, 1.125rem)/1.15 var(--display);
}
.member .type-line {
  gap: 3px;
  margin-top: 4px;
}
.member :deep(.type-badge) {
  font-size: 0.6875rem;
  padding-inline: 4px;
  gap: 2px;
}
.number.measured {
  visibility: hidden;
}
.hit {
  position: absolute;
  inset-inline-start: 0;
  font-size: 0.75rem;
  padding: 2px;
  border-radius: 6px;
}
.badges {
  flex-direction: column;
  align-items: start;
  min-width: 0;
  gap: 2px;
  padding-inline: 4px;
  font: 600 0.75rem/1.3 var(--body);
  color: var(--muted);
}
.badges > * {
  gap: 4px;
  text-wrap: balance;
}
.badges svg {
  flex: none;
}
.gear {
  --item-size: 32px;
  border-radius: 8px;
  color: color-mix(in srgb, var(--accent-ink) 64%, var(--ink));
  min-height: 32px;
  margin-inline-start: -7px;
}
.gear.conflict {
  color: var(--key);
  text-decoration: underline;
}
.loadout-key {
  align-self: end;
  grid-column: 1/-1;
  display: grid;
  gap: 4px;
  min-width: 0;
  margin-top: 4px;
  border-radius: 10px;
}
.move-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
}
.loadout-key:not(:has(.move-grid)),
.loadout-key:has(.move-grid) .open-label {
  margin-inline-end: calc(3 * var(--control, var(--hit)) + 4px);
}
.open-label {
  min-height: var(--hit);
  padding: 0 6px;
  justify-content: center;
  background: var(--panel);
  color: var(--accent-ink);
  border-radius: 10px;
  border: 1px solid var(--rule);
  box-shadow: var(--seam);
  font: 650 0.875rem var(--body);
}
.controls {
  position: absolute;
  right: 5px;
  bottom: 5px;
  gap: 0;
}
.coverage {
  display: flex;
  flex-direction: column;
  container: coverage / size;
}
.coverage .tool-switch {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  background: var(--rail);
  color: var(--on-rail);
  padding: 4px;
  border-radius: 12px;
  box-shadow: var(--lift);
}
.coverage .tool-switch button {
  border-radius: 9px;
}
.coverage .tool-switch button:hover:not([aria-pressed='true']) {
  background-color: #ffffff13;
}
.coverage .tool-switch button[aria-pressed='true'] {
  background: var(--signal);
  color: var(--rail);
}
.breakdown {
  justify-content: space-between;
  min-height: 44px;
  padding-inline: 4px;
  text-transform: capitalize;
  font: 600 0.875rem var(--body);
}
.breakdown span {
  font: 500 0.75rem var(--digits);
}
.board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  flex: 1;
}
.counts {
  display: grid;
  align-content: center;
  justify-items: center;
  text-transform: capitalize;
  grid-template-columns: auto auto;
  justify-content: center;
  gap: 2px 4px;
  align-items: center;
  background: linear-gradient(120deg, var(--aura), transparent), var(--glass-face);
  border: 1px solid var(--divider);
  box-shadow: var(--seam);
  border-radius: 12px;
  min-height: clamp(56px, (100cqh - 126px) / 6, 72px);
  font: 600 0.8125rem var(--body);
}
.counts svg {
  color: var(--type-fg);
}
.counts span,
.counts small {
  grid-column: 1/-1;
}
.counts span {
  display: flex;
  gap: 5px;
  font: 600 0.8125rem var(--digits);
}
.counts b {
  min-width: 26px;
  padding: 1px 3px;
  border-radius: 4px;
}
.counts small {
  min-height: 14px;
  font-size: 0.6875rem;
  text-transform: none;
}
.counts[aria-pressed='true'] {
  box-shadow: inset 0 0 0 2px var(--type-fg);
  background: var(--inset);
}
.sources {
  justify-content: center;
  flex-wrap: wrap;
  padding-block: 14px;
}
.attack {
  padding-block: 12px;
  border-block-start: 1px solid var(--rule);
}
.attack b {
  padding: 3px 6px;
  border-radius: 6px;
}
.attack .type-line {
  margin-top: 10px;
}
.standby {
  display: grid;
  place-items: center;
  margin: auto;
  aspect-ratio: 1;
  width: min(100%, 320px);
  color: var(--accent-ink);
  background: repeating-radial-gradient(circle, var(--aura) 0 2px, transparent 2px 20px);
  border-radius: 50%;
}
.standby svg {
  width: 80%;
  height: auto;
  opacity: 0.65;
}
@container roster (width < 37rem) {
  .squad {
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
  }
  .slot {
    padding-block: 3px;
    --pitch: clamp(96px, (100cqh - 168px) / 6, 122px);
  }
  .choose .specimen-dial {
    width: 44px;
  }
  .loadout-key {
    margin-block-start: 2px;
  }
  .slot:not([data-member]) .number {
    top: 50%;
    transform: translateY(-50%);
  }
}
@container scene (width < 48rem) {
  .workbench {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto;
    min-height: auto;
    padding: 6px;
    gap: 8px;
  }
  .workbench:has(.warning) {
    grid-template-rows: auto auto auto;
  }
  .coverage,
  .roster {
    container-type: inline-size;
    overflow: visible;
  }
  .empty .coverage {
    display: none;
  }
  .empty .roster {
    min-height: 0;
  }
  .empty.workbench {
    grid-template-rows: minmax(0, 1fr);
  }
  .counts {
    min-height: 78px;
  }
}
@container box (width < 48rem) {
  .box-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .team-actions {
    gap: 4px;
  }
  .team-actions .key {
    flex: auto;
    padding-inline: 4px;
    font-size: 0.8125rem;
  }
  .new-team svg {
    display: none;
  }
  .sync {
    font-size: 0.6875rem;
  }
  .sync:has(button) {
    flex-wrap: wrap;
  }
}
@container box (width < 25rem) {
  .team-actions {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .team-actions .key {
    padding-inline: 2px;
    font-size: 0.75rem;
    line-height: 1.2;
  }
}
@container roster (width < 22rem) {
  .slot {
    padding: 4px;
  }
  .choose {
    gap: 4px;
    padding-inline: 2px;
  }
  .number {
    font-size: 0.6875rem;
  }
  .badges {
    gap: 2px;
    padding-inline: 3px;
    font-size: 0.75rem;
  }
  .member :deep(.type-badge) {
    font-size: 0.625rem;
    padding-inline: 2px;
    gap: 1px;
  }
  .member :deep(.type-badge .type-emblem) {
    width: 12px;
  }
  .member strong {
    font-size: 0.9375rem;
  }
  .choose .specimen-dial {
    width: 44px;
  }
  .slot {
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  }
  .slot[data-member] .number {
    display: none;
  }
  .slot .hit {
    bottom: -2px;
  }
  .gear {
    --item-size: 25px;
    margin-inline-start: -4px;
  }
  .open-label {
    gap: 4px;
  }
  .controls {
    bottom: 4px;
    right: 4px;
  }
  .move-grid :deep(.move-chip) {
    font-size: 0.75rem;
  }
}
@container roster (width < 19rem) {
  .slot {
    --pitch: 144px;
    grid-template-columns: minmax(0, 1fr);
  }
  .slot[data-member] .number {
    display: block;
  }
  .slot .hit {
    bottom: auto;
  }
  .badges {
    flex-direction: row;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 9px;
  }
  .gear {
    margin: 0;
  }
  .member :deep(.type-badge) {
    font-size: 0.6875rem;
  }
  .open-label svg:last-child {
    display: none;
  }
}
@container coverage (width < 20rem) {
  .counts {
    grid-template-columns: 1fr;
    font-size: 0.75rem;
    min-height: 86px;
  }
}
@container coverage (height < 35rem) {
  .breakdown {
    min-height: 36px;
  }
  .counts {
    gap: 0 4px;
    min-height: 46px;
  }
  .counts svg {
    height: 18px;
    width: 18px;
  }
  .counts small:empty {
    display: none;
  }
  .board {
    gap: 4px;
  }
}
@container scene (width < 48rem) {
  .empty .squad {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-rows: minmax(56px, 1fr);
    height: 100%;
  }
  .empty .slot {
    min-height: 0;
  }
  @container roster (width < 28rem) {
    .empty .slot .choose {
      flex-direction: column;
    }
    .empty .slot .number {
      top: 0;
      transform: none;
    }
  }
}
@container roster (23rem <= width < 37rem) {
  .squad {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .slot {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto auto;
    --pitch: clamp(128px, (100cqh - 160px) / 3, 200px);
  }
  .slot[data-member] .number {
    display: none;
  }
  .badges {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 2px 8px;
  }
  .open-label svg:last-child {
    display: none;
  }
}
@container roster (23rem <= width < 32rem) {
  .slot {
    --control: clamp(32px, 9cqw, 44px);
  }
  .controls .icon-key {
    min-width: var(--control);
  }
  .open-label {
    padding-inline: 2px;
    font-size: 0.8125rem;
  }
  .open-label svg {
    display: none;
  }
  .choose {
    padding-inline: 0;
  }
  .member :deep(.type-badge) {
    padding-inline: 2px;
    gap: 2px;
  }
  .member :deep(.type-badge .type-emblem) {
    width: 12px;
  }
}
</style>
