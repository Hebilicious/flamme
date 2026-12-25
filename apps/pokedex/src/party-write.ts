import { useMutation } from '@flamme-graphql/vue';
import { ref } from 'vue';
import SetParty from './documents/SetParty.gql';
import { usePartyStore } from './party-store.js';

export function usePartyWrite() {
  const { partyIds, activeTeamId } = usePartyStore();
  const mutation = useMutation(SetParty);
  const rejected = ref(false);

  async function submit() {
    const team = activeTeamId.value;
    const ids = partyIds.value;
    rejected.value = false;
    try {
      await mutation.mutate({
        variables: { ids },
        optimistic: { setParty: { party: ids.map((id) => ({ id, inParty: true })) } },
      });
    } catch {
      if (team === activeTeamId.value && ids.join(',') === partyIds.value.join(','))
        rejected.value = true;
    }
  }
  return { submit, fetching: mutation.fetching, rejected };
}
