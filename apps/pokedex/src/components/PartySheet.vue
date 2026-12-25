<script setup vapor lang="ts">
import { computed, ref } from 'vue';
import { useFlamme } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatDexNumber } from '../../shared/dex-search.js';
import { indexSpecies, speciesRanker } from '../dex-index.js';
import { loadedSpeciesList } from '../dex-types.js';
import { generationFromQuery } from '../generation-filter.js';
import SpeciesList from '../pages/dex/+page.gql';
import { usePartyStore } from '../party-store.js';
import { speciesLocation } from '../species-path.js';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import NavLink from './NavLink.vue';

const emit = defineEmits<{ readonly close: [] }>();
const route = useRoute();
const { partyIds, inParty, toggleMember, isFull } = usePartyStore();
const search = ref('');
const client = useFlamme();
const index =
  loadedSpeciesList(client.readQuery(SpeciesList, {}).data)?.speciesList.map(indexSpecies) ?? [];
const options = computed(() => {
  const rank = speciesRanker(search.value);
  return index.filter((entry) => !inParty(entry.node.id) && rank(entry) >= 0).slice(0, 12);
});
</script>

<template>
  <InstrumentSheet title="Battle Party" @close="emit('close')">
    <div class="members">
      <div v-for="id in partyIds" :key="id" class="member">
        <NavLink
          :to="speciesLocation(id, generationFromQuery(route.query['gen']))"
          @click="emit('close')"
        >
          <img :src="`/sprites/${id}.png`" alt="" width="44" height="44" />
          {{ index.find(({ node }) => node.id === id)?.node.name ?? formatDexNumber(id) }}
        </NavLink>
        <button
          type="button"
          class="icon-key"
          :aria-label="'Remove ' + formatDexNumber(id)"
          @click="toggleMember(id)"
        >
          <InstrumentIcon name="close" :size="18" />
        </button>
      </div>
    </div>
    <template v-if="!isFull && index.length">
      <label class="field"
        ><InstrumentIcon name="search" :size="20" /><input
          v-model="search"
          autofocus
          type="search"
          aria-label="Add to party"
          placeholder="Add by name or number"
      /></label>
      <button
        v-for="{ node } in options"
        :key="node.id"
        class="member option"
        type="button"
        @click="toggleMember(node.id)"
      >
        <img :src="`/sprites/${node.id}.png`" alt="" width="44" height="44" />
        <small>{{ formatDexNumber(node.id) }}</small>{{ node.name }}
        <InstrumentIcon name="plus" :size="18" />
      </button>
      <p v-if="!options.length">No matching species</p>
    </template>
    <NavLink v-else-if="!isFull" to="/dex?focus=search" class="key" @click="emit('close')"
      >Find species in the National Dex</NavLink
    >
    <template #actions>
      <span class="legend">{{ partyIds.length }} / 6 members</span>
      <NavLink class="key primary" to="/party" @click="emit('close')">Party tools</NavLink>
    </template>
  </InstrumentSheet>
</template>

<style scoped>
.members {
  margin-bottom: 0.75rem;
}
.member,
.member a {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  font-weight: 600;
  min-height: 3rem;
}
.member {
  width: 100%;
  border-bottom: 1px solid var(--divider);
}
.member img {
  image-rendering: pixelated;
}
.member small {
  font: 500 0.8125rem var(--digits);
  color: var(--muted);
}
.member > :last-child {
  margin-left: auto;
}
.option {
  padding-right: 0.75rem;
}
.option:hover {
  background: var(--inset);
}
</style>
