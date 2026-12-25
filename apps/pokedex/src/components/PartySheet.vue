<fragment lang="graphql">
fragment PartyPreview on TeamBox @partial {
  activeTeam {
    id
  }
  teams {
    id
    members {
      id
      alignment
      species {
        id
        name
      }
      item {
        slug
        name
        icon
        megaSpecies {
          id
        }
      }
      moves {
        slug
        damageClass
        ...MoveTag
      }
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, nextTick, shallowRef } from 'vue';
import { isComplete, useFragment, useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery } from '../generation-filter.js';
import SpeciesList from '../pages/dex/+page.gql';
import { speciesLocation } from '../species-path.js';
import { heldItemWarning, useTeamRecords } from '../team-records.js';
import { useTeams } from '../teams.js';
import ItemIcon from './ItemIcon.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import MoveChip from './MoveChip.vue';
import SpeciesListPicker from './SpeciesListPicker.vue';
import TeamSwitcher from './TeamSwitcher.vue';
import NavLink from './NavLink.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { box, partyIds, toggleMember, isFull } = useTeams();
const { data: preview } = useFragment(box, PartyPreview);
const incomplete = computed(() => preview.value !== null && !isComplete(preview.value));
const { fetching } = useTeamRecords(incomplete);
const members = computed(
  () =>
    preview.value?.teams
      ?.find((team) => team?.id === preview.value?.activeTeam?.id)
      ?.members?.flatMap((member) => (member ? [member] : [])) ?? [],
);
const warning = computed(() => heldItemWarning(members.value.map(({ item }) => item)).warning);
const tools = shallowRef<HTMLElement | null>(null);
async function toggle(id: number) {
  await toggleMember(id);
  await nextTick();
  if (isFull.value) tools.value?.querySelector('a')?.focus();
}
const { data, errors, refetch } = useQuery(SpeciesList);
const index = computed(() => loadedSpeciesList(data.value)?.speciesList ?? []);
</script>

<template>
  <InstrumentSheet title="Battle Box" class="party-sheet" @close="emit('close')">
    <TeamSwitcher />
    <div
      v-if="members.length"
      class="members"
      :class="{ full: isFull }"
      :aria-busy="incomplete && fetching"
    >
      <div v-for="{ id, species, item, moves, alignment } in members" :key="id" class="member">
        <NavLink
          :to="speciesLocation(species.id, generationFromQuery(route.query['gen']), route.query)"
          class="trainer"
        >
          <img :src="'/sprites/' + species.id + '.png'" alt="" width="52" height="52" />
          <span
            >{{ species.name ?? formatDexNumber(species.id)
            }}<small>{{ alignment ?? 'Neutral' }}</small></span
          >
        </NavLink>
        <NavLink v-if="item" :to="{ path: '/items', query: { item: item.slug } }" class="gear">
          <ItemIcon v-if="item.name" :icon="item.icon" />
          <InstrumentIcon v-else name="items" :size="16" />
          {{ item.name ?? item.slug.replaceAll('-', ' ') }}
        </NavLink>
        <span v-else class="gear">No item</span>
        <button
          type="button"
          class="icon-key"
          :aria-label="'Remove ' + formatDexNumber(species.id)"
          @click="toggle(species.id)"
        >
          <InstrumentIcon name="close" :size="16" />
        </button>
        <NavLink v-if="moves.length" to="/party" class="preview-moves">
          <MoveChip v-for="move in moves" :key="move.slug" :slug="move.slug" :move="move" />
        </NavLink>
      </div>
    </div>
    <p v-if="warning" role="alert">{{ warning }}</p>
    <p v-if="isFull" class="legend">Party full</p>
    <SpeciesListPicker v-else-if="index.length" :species="index" :ids="partyIds" @choose="toggle" />
    <button type="button" class="key" v-else-if="errors?.length" @click="refetch()">
      Retry species
    </button>
    <p v-else-if="!loadedSpeciesList(data)" class="legend loading" role="status">
      Loading species…
    </p>
    <NavLink v-else to="/dex?focus=search" class="key">Open Dex</NavLink>
    <template #actions>
      <span v-if="incomplete && fetching" class="hydrating" role="status"
        >Loading team details…</span
      >
      <div ref="tools">
        <NavLink class="key primary" to="/party">Party tools</NavLink>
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
.loading {
  flex: 1;
  margin: 0;
  padding: 1rem 0.25rem;
}
.hydrating {
  margin-inline-end: auto;
  color: var(--muted);
  font: 500 0.75rem/1.3 var(--digits);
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
  text-transform: capitalize;
  font-size: 0.8125rem;
  color: var(--muted);
}
.gear > svg {
  flex: none;
  width: var(--item-size);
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
  min-height: var(--hit);
  align-content: center;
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
@media (max-height: 41rem) {
  .party-sheet :deep(.sheet-body) {
    height: calc(100dvh - 4px);
  }
  .party-sheet :deep(.sheet-actions) {
    padding-block: 6px;
  }
  .party-sheet :deep(.picker-window) {
    flex-basis: 4.5rem;
  }
}
</style>
