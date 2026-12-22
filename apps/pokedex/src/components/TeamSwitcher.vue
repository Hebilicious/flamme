<fragment lang="graphql">
fragment TeamRail on TeamBox {
  activeTeam {
    id
  }
  teams {
    id
    name
    members {
      id
    }
  }
}
</fragment>

<script setup vapor lang="ts">
import { computed, nextTick, onMounted, shallowRef, watch } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import { MAX_PARTY_SLOTS } from '../saved-teams.js';
import { useTeams } from '../teams.js';
import RouteIndicator from './RouteIndicator.vue';

const { box, selectTeam } = useTeams();
const { data } = useFragment(box, TeamRail);
const activeTeamId = computed(() => data.value?.activeTeam.id ?? '');
const rail = shallowRef<HTMLElement | null>(null);

function select(id: string) {
  if (id !== activeTeamId.value) void selectTeam(id);
}

function reveal() {
  rail.value?.querySelector('.is-on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
}
onMounted(() => nextTick(reveal));
watch(activeTeamId, reveal, { flush: 'post' });
</script>

<template>
  <div class="team-rail" ref="rail" role="group" aria-label="Saved teams">
    <RouteIndicator :section="activeTeamId" />
    <button
      v-for="team in data?.teams"
      :key="team.id"
      type="button"
      class="team-choice"
      :class="{ 'is-on': activeTeamId === team.id }"
      :aria-label="'Switch to ' + team.name"
      :aria-pressed="activeTeamId === team.id"
      :title="team.name"
      @click="select(team.id)"
    >
      <strong>{{ team.name }}</strong>
      <small>{{ team.members.length }}/{{ MAX_PARTY_SLOTS }}</small>
    </button>
  </div>
</template>

<style scoped>
.team-rail {
  display: flex;
  position: relative;
  align-items: center;
  gap: 4px;
  padding: 4px;
  background: linear-gradient(#ffffff0d, transparent), var(--rail);
  color: var(--on-rail);
  box-shadow:
    inset 0 2px 6px #0005,
    0 1px #ffffff40;
  border-radius: calc(var(--radius) + 4px);
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  scroll-snap-type: x proximity;
  scroll-padding-inline: 4px;
  scrollbar-width: none;
  --ring: var(--signal);
  --ring-gap: var(--rail);
}
.team-choice {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  min-height: var(--hit);
  flex: 0 0 10.25rem;
  align-items: center;
  gap: 2px 6px;
  padding: 6px 10px;
  text-align: start;
  border-radius: var(--radius);
  scroll-snap-align: start;
  font: 600 0.875rem/1.25rem var(--body);
  color: var(--rail-muted);
  user-select: none;
  outline-offset: -3px;
}
.team-choice strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.team-choice small {
  font: 500 0.75rem var(--digits);
}
.team-choice.is-on {
  color: var(--on-rail);
}
.team-choice.is-on small {
  color: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  .team-rail {
    overflow-x: scroll;
    scrollbar-width: thin;
    scrollbar-color: var(--rail-muted) transparent;
  }
  .team-choice:hover {
    box-shadow: inset 0 0 0 1px var(--signal);
    background: #ffffff0d;
    color: var(--on-rail);
  }
}
</style>
