import { computed } from 'vue';
import { useQuery } from '@flamme-graphql/vue';
import ChampionsItems from './documents/ChampionsItems.gql';
import { usePartyStore } from './party-store.js';

export function useTeamItems(editing = false) {
  const { activeMembers } = usePartyStore();
  const query = useQuery(
    ChampionsItems,
    {},
    {
      enabled: () => editing || activeMembers.value.some((member) => member.item),
    },
  );
  const inventory = computed(
    () => new Map(query.data.value?.items.map((item) => [item.slug, item])),
  );
  const duplicates = computed(() => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const { item } of activeMembers.value) {
      if (!item) continue;
      if (seen.has(item)) repeated.add(item);
      seen.add(item);
    }
    return repeated;
  });
  const stones = computed(
    () =>
      activeMembers.value.filter(({ item }) => item && inventory.value.get(item)?.megaSpecies)
        .length,
  );
  const warning = computed(() => {
    const messages = [];
    if (duplicates.value.size)
      messages.push(
        'Held twice: ' +
          Array.from(
            duplicates.value,
            (slug) => inventory.value.get(slug)?.name ?? slug.replaceAll('-', ' '),
          ).join(', '),
      );
    if (stones.value > 1)
      messages.push(stones.value + ' Mega Stones · One Mega Evolution per battle');
    return messages.join(' · ');
  });
  return { inventory, warning, duplicates, errors: query.errors, refetch: () => query.refetch() };
}
