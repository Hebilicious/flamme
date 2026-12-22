<script setup vapor lang="ts">
import { computed } from 'vue';
import { useTeams } from '../teams.js';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{
  readonly id: number;
  readonly disabled?: boolean;
  readonly compact?: boolean;
}>();
const { isFull, inParty, toggleMember } = useTeams();
const membership = computed(() => inParty(props.id));
const label = computed(() =>
  membership.value ? 'Remove from team' : isFull.value ? 'Team full' : 'Add to team',
);
</script>

<template>
  <button
    type="button"
    class="party"
    :class="compact ? 'icon-key' : 'key'"
    :aria-pressed="membership"
    :aria-label="label"
    :title="label"
    :disabled="disabled || (!membership && isFull)"
    @click="toggleMember(id)"
  >
    <InstrumentIcon :name="membership ? 'check' : 'party'" :size="compact ? 20 : 18" />
    <template v-if="!compact">{{ !membership && isFull ? 'Full' : 'Party' }}</template>
  </button>
</template>
