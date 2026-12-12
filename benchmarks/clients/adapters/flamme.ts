import { createClient } from '@flamme/runtime';
import { CardDetail, Card_summary, RenameCard, cacheKeys, defaultKeys } from './.flamme/index.js';
import type { Create } from './api.js';

export const create: Create = (send, snapshot) => {
  const client = createClient({
    keys: cacheKeys,
    defaultKeys,
    throwOnError: false,
    fetch: ({ query, variables }) => send(query, { ...variables }),
  });
  const cache = client.cache;
  if (snapshot) cache.hydrate(JSON.parse(snapshot));
  return {
    load: (id) => client.query(CardDetail, { variables: { id }, policy: 'CacheOrNetwork' }),
    read: (id) => client.readFragment(Card_summary, { parent: 'Card:' + id, variables: {} }).data,
    snapshot: () => JSON.stringify(cache.serialize()),
    subscribe: (id, notify) =>
      cache.subscribe({
        key: id,
        rootType: 'Card',
        selection: Card_summary.selection,
        parentID: 'Card:' + id,
        variables: () => ({}),
        onMessage: notify,
      }),
    async rename(id, title, optimistic) {
      const result = await client.mutate(RenameCard, {
        variables: { id, title },
        ...(optimistic ? { optimistic: { renameCard: { __typename: 'Card', id, title } } } : {}),
      });
      return !result.errors?.length;
    },
  };
};
