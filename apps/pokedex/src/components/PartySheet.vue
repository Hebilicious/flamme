<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery } from '../generation-filter.js';
import SpeciesList from '../pages/dex/+page.gql';
import MovesIndex from '../documents/MovesIndex.gql';
import { usePartyWrite } from '../party-write.js';
import { MAX_PARTY_SLOTS, usePartyStore } from '../party-store.js';
import { speciesLocation } from '../species-path.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MoveChip from './MoveChip.vue';
import TeamSwitcher from './TeamSwitcher.vue';
import NavLink from './NavLink.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { partyIds, teams, activeMembers, inParty, toggleMember, isFull } = usePartyStore();
const { submit } = usePartyWrite();
function toggle(id: number) {
  toggleMember(id);
  void submit();
}
const { data, errors, refetch } = useQuery(SpeciesList);
const { data: moves } = useQuery(
  MovesIndex,
  {},
  {
    enabled: () => activeMembers.value.some((member) => member.moves.length > 0),
  },
);
const catalog = computed(() => new Map(moves.value?.moves.map((move) => [move.slug, move])));
const setups = computed(() => activeMembers.value.filter((member) => member.moves.length));
const hasLoadouts = computed(() =>
  teams.value.some((team) => team.members.some((member) => member.moves.length)),
);
const search = ref('');
const slots = computed(() => Array.from({ length: MAX_PARTY_SLOTS }, (_, i) => partyIds.value[i]));
const index = computed(() => loadedSpeciesList(data.value)?.speciesList.map(indexSpecies) ?? []);
function nameFor(id: number): string {
  return index.value.find(({ node }) => node.id === id)?.node.name ?? formatDexNumber(id);
}
const options = computed(() => {
  const rank = speciesRanker(search.value);
  return index.value.filter((entry) => !inParty(entry.node.id) && rank(entry) >= 0).slice(0, 12);
});
</script>

<template>
  <InstrumentSheet title="Battle Box" class="party-sheet" @close="emit('close')">
    <TeamSwitcher @switch="submit" />
    <div class="members">
      <div v-for="(id, slot) in slots" :key="slot" class="member">
        <template v-if="id">
          <NavLink
            :to="speciesLocation(id, generationFromQuery(route.query['gen']), route.query)"
            :title="nameFor(id)"
            @click="emit('close')"
          >
            <img :src="`/sprites/${id}.png`" :alt="nameFor(id)" width="44" height="44" />
          </NavLink>
          <button
            type="button"
            class="icon-key"
            :aria-label="'Remove ' + formatDexNumber(id)"
            @click="toggle(id)"
          >
            <InstrumentIcon name="close" :size="16" />
          </button>
        </template>
        <span v-else aria-hidden="true">0{{ slot + 1 }}</span>
      </div>
    </div>
    <div class="previews" v-if="hasLoadouts">
      <NavLink v-if="!setups.length" class="key" to="/party" @click="emit('close')">
        <InstrumentIcon name="moves" :size="18" />Edit loadouts
      </NavLink>
      <NavLink
        v-for="member in setups"
        :key="member.id"
        to="/party"
        class="preview-moves"
        @click="emit('close')"
      >
        <img
          :src="'/sprites/' + member.id + '.png'"
          width="40"
          height="40"
          :alt="nameFor(member.id)"
        />
        <MoveChip v-for="slug in member.moves" :key="slug" :slug="slug" :move="catalog.get(slug)" />
      </NavLink>
    </div>
    <template v-if="isFull">
      <p class="legend full">Party full</p>
      <NavLink
        v-for="id in partyIds"
        :key="id"
        class="option"
        :to="speciesLocation(id, generationFromQuery(route.query['gen']), route.query)"
        @click="emit('close')"
      >
        <small>{{ formatDexNumber(id) }}</small>
        {{ index.length ? nameFor(id) : '' }}
        <InstrumentIcon name="chevron-right" :size="18" />
      </NavLink>
    </template>
    <template v-else-if="index.length">
      <label class="field">
        <InstrumentIcon name="search" :size="20" />
        <input
          v-model="search"
          autofocus
          type="search"
          aria-label="Add to party"
          placeholder="Add by name or #"
        />
      </label>
      <button
        v-for="({ node }, position) in options"
        :key="position"
        class="option"
        type="button"
        @click="toggle(node.id)"
      >
        <img :src="`/sprites/${node.id}.png`" alt="" width="44" height="44" />
        <small>{{ formatDexNumber(node.id) }}</small>{{ node.name }}
        <InstrumentIcon name="plus" :size="18" />
      </button>
      <p v-if="!options.length">No matching species</p>
    </template>
    <button type="button" class="key" v-else-if="errors?.length" @click="refetch()">
      Retry species
    </button>
    <p v-else-if="!loadedSpeciesList(data)" class="legend">Loading species…</p>
    <NavLink v-else to="/dex?focus=search" class="key" @click="emit('close')">Open Dex</NavLink>
    <template #actions>
      <span class="legend">{{ partyIds.length }} / {{ MAX_PARTY_SLOTS }} members</span>
      <NavLink class="key primary" to="/party" @click="emit('close')">Party tools</NavLink>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.party-sheet :deep(.sheet-body) {
  height: min(37.5rem, 80dvh);
}
.party-sheet :deep(.sheet-content) {
  scrollbar-gutter: stable;
}
.members {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  justify-items: center;
  margin-block: 0.75rem;
}
.member {
  display: grid;
  grid-template-rows: repeat(2, var(--hit));
  justify-items: center;
  width: var(--hit);
  border-radius: 1.5rem;
  color: var(--muted);
  background: var(--inset);
  box-shadow:
    inset 0 2px 4px #0003,
    0 1px #ffffff38;
}
.member span,
.member a {
  display: grid;
  place-items: center;
  width: 100%;
  border-radius: 50%;
  font: 500 0.875rem var(--digits);
}
.member a {
  background: var(--panel);
  box-shadow: var(--seam), var(--lift);
}
.member button {
  border-radius: 50%;
}
.previews {
  display: flex;
  align-items: center;
  height: 4.875rem;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: thin;
  gap: 8px;
  margin-bottom: 8px;
}
.preview-moves {
  flex: 0 0 min(100%, 22rem);
  display: grid;
  gap: 3px;
  align-content: center;
  grid-template-columns: 40px repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, 28px);
  scroll-snap-align: start;
  border-radius: var(--radius);
  box-shadow: inset 0 0 0 1px var(--divider);
  padding: 4px;
  outline-offset: -2px;
}
.preview-moves img {
  grid-row: 1/3;
  align-self: center;
}
.preview-moves :deep(.move-chip) {
  font-size: 0.75rem;
}
.previews .key {
  flex: 1;
}
.full {
  display: flex;
  align-items: center;
  height: var(--hit);
  margin: 0;
}
.field,
.full {
  margin-bottom: 0.5rem;
}
.option {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  font-weight: 600;
  min-height: 3rem;
  width: 100%;
  padding-inline: 0.25rem 0.75rem;
  border-radius: var(--radius);
  box-shadow: inset 0 -1px var(--divider);
}
img {
  image-rendering: pixelated;
}
.option small {
  font: 500 0.8125rem var(--digits);
  color: var(--muted);
}
.option svg {
  margin-inline-start: auto;
  color: var(--accent-ink);
  transition: transform 120ms var(--snap);
}
@media (hover: hover) and (pointer: fine) {
  .option:hover,
  .preview-moves:hover,
  .member a:hover {
    background: var(--inset);
    box-shadow:
      inset 0 0 0 1px var(--accent-ink),
      0 1px 6px var(--glow);
  }
  .option:hover svg {
    transform: translateY(-1px);
  }
}
@media (max-width: 22rem) {
  .party-sheet :deep(.sheet-content) {
    padding-inline: 0.5rem;
  }
}
</style>
