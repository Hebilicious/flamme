<script setup vapor lang="ts">
import { computed } from 'vue';
import { useMutation } from '@flamme-graphql/vue';
import { usePartyStore } from '../party-store.js';
import SetParty from '../documents/SetParty.gql';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{
  readonly id: number;
  readonly disabled?: boolean;
  readonly compact?: boolean;
}>();
const { isFull, partyIds, inParty, toggleMember } = usePartyStore();
const party = useMutation(SetParty);
const membership = computed(() => inParty(props.id));
const label = computed(() =>
  membership.value ? 'Remove from team' : isFull.value ? 'Team full' : 'Add to team',
);
async function toggleParty() {
  toggleMember(props.id);
  await party.mutate({ variables: { ids: partyIds.value }, throwOnError: false });
}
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
    @click="toggleParty"
  >
    <InstrumentIcon :name="membership ? 'check' : 'party'" :size="compact ? 20 : 18" />
    <template v-if="!compact">{{ !membership && isFull ? 'Full' : 'Party' }}</template>
  </button>
</template>
