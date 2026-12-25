<script setup vapor lang="ts">
import { computed, nextTick, shallowRef } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery } from '../generation-filter.js';
import SpeciesList from '../pages/dex/+page.gql';
import MovesIndex from '../documents/MovesIndex.gql';
import { useTeamItems } from '../team-items.js';
import ItemIcon from './ItemIcon.vue';
import { usePartyWrite } from '../party-write.js';
import { usePartyStore } from '../party-store.js';
import { speciesLocation } from '../species-path.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MoveChip from './MoveChip.vue';
import SpeciesListPicker from './SpeciesListPicker.vue';
import TeamSwitcher from './TeamSwitcher.vue';
import NavLink from './NavLink.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { partyIds, activeMembers, toggleMember, isFull } = usePartyStore();
const { submit } = usePartyWrite();
const { inventory, warning } = useTeamItems();
const tools = shallowRef<HTMLElement | null>(null);
function toggle(id: number) {
  toggleMember(id);
  void submit();
  if (isFull.value) void nextTick(() => tools.value?.querySelector('a')?.focus());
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
const index = computed(() => loadedSpeciesList(data.value)?.speciesList ?? []);
function nameFor(id: number): string {
  return index.value.find((node) => node.id === id)?.name ?? formatDexNumber(id);
}
</script>

<template>
  <InstrumentSheet title="Battle Box" class="party-sheet" @close="emit('close')">
    <TeamSwitcher @switch="submit" />
    <div v-if="activeMembers.length" class="members" :class="{ full: isFull }">
      <div v-for="member in activeMembers" :key="member.id" class="member">
        <NavLink
          :to="speciesLocation(member.id, generationFromQuery(route.query['gen']), route.query)"
          class="trainer"
          @click="emit('close')"
        >
          <img :src="'/sprites/' + member.id + '.png'" alt="" width="52" height="52" />
          <span>{{ nameFor(member.id) }}<small>{{ member.alignment ?? 'Neutral' }}</small></span>
        </NavLink>
        <NavLink
          v-if="member.item"
          :to="{ path: '/items', query: { item: member.item } }"
          class="gear"
          @click="emit('close')"
        >
          <ItemIcon v-if="inventory.get(member.item)" :icon="inventory.get(member.item)!.icon" />
          {{ inventory.get(member.item)?.name ?? member.item.replaceAll('-', ' ') }}
        </NavLink>
        <span v-else class="gear">No item</span>
        <button
          type="button"
          class="icon-key"
          :aria-label="'Remove ' + formatDexNumber(member.id)"
          @click="toggle(member.id)"
        >
          <InstrumentIcon name="close" :size="16" />
        </button>
        <NavLink
          v-if="member.moves.length"
          to="/party"
          class="preview-moves"
          @click="emit('close')"
        >
          <MoveChip
            v-for="slug in member.moves"
            :key="slug"
            :slug="slug"
            :move="catalog.get(slug)"
          />
        </NavLink>
      </div>
    </div>
    <p v-if="warning" role="alert">{{ warning }}</p>
    <p v-if="isFull" class="legend">Party full</p>
    <SpeciesListPicker v-else-if="index.length" :species="index" :ids="partyIds" @choose="toggle" />
    <button type="button" class="key" v-else-if="errors?.length" @click="refetch()">
      Retry species
    </button>
    <p v-else-if="!loadedSpeciesList(data)" class="legend">Loading species…</p>
    <NavLink v-else to="/dex?focus=search" class="key" @click="emit('close')">Open Dex</NavLink>
    <template #actions>
      <div ref="tools">
        <NavLink class="key primary" to="/party" @click="emit('close')">Party tools</NavLink>
      </div>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.party-sheet :deep(.sheet-body) {
  height: min(47rem, 92dvh);
  max-height: none;
}
.party-sheet :deep(.sheet-content) {
  display: flex;
  flex: 1;
  flex-direction: column;
  scrollbar-gutter: stable;
  padding: 10px;
}
.party-sheet :deep(.sheet-actions) {
  justify-content: flex-end;
}
.party-sheet :deep(.team-rail) {
  flex: none;
}
.members {
  order: 2;
  overflow: auto;
  max-height: 32%;
  scrollbar-width: thin;
  overscroll-behavior: contain;
  flex: none;
  margin-top: 8px;
}
.members.full {
  max-height: none;
  flex: 1;
  order: 0;
}
.member {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding-block: 4px;
  border-bottom: 1px solid var(--divider);
}
.trainer,
.gear {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: var(--hit);
  border-radius: 8px;
  font: 650 0.9375rem var(--body);
  overflow-wrap: anywhere;
}
.gear {
  --item-size: 32px;
  font-size: 0.8125rem;
  color: var(--muted);
}
.trainer small {
  display: block;
  font: 500 0.75rem var(--digits);
  color: var(--muted);
}
.trainer img {
  image-rendering: pixelated;
}
.preview-moves {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  grid-column: 1/-1;
}
[role='alert'] {
  order: 1;
  color: var(--key);
  font: 600 0.8125rem var(--body);
  margin-block: 6px;
}
@media (hover: hover) and (pointer: fine) {
  .party-sheet a:hover {
    background: var(--inset);
    box-shadow: inset 0 0 0 1px var(--accent-ink);
  }
}
@media (max-width: 25rem) {
  .trainer img {
    width: 36px;
    height: 36px;
  }
  .trainer,
  .gear {
    font-size: 0.75rem;
    gap: 2px;
  }
  .gear {
    --item-size: 26px;
  }
}
</style>
