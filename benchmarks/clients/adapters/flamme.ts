import { createClient, readDocument } from '@flamme/runtime';
import { CardDetail, Card_summary, RenameCard, cacheKeys, defaultKeys } from './.flamme/index.js';
import type { Create } from './api.js';

export const create = adapter(true);
export const plain = adapter(false);

function adapter(compact: boolean): Create {
  return (send, snapshot) => {
    const client = createClient({
      keys: cacheKeys,
      defaultKeys,
      throwOnError: false,
      fetch: ({ query, variables }) => send(query, { ...variables }),
    });
    const cache = client.cache;
    if (snapshot) {
      if (compact) cache.hydrateJSON(snapshot);
      else cache.hydrate(JSON.parse(snapshot));
    }
    return {
      async load(id) {
        const variables = { id };
        if (snapshot) {
          const hit = readDocument(cache, CardDetail, variables);
          if (hit.hasData && !hit.partial && !hit.stale) return hit.data;
        }
        return client.query(CardDetail, { variables, policy: 'CacheOrNetwork' });
      },
      read: (id) => readDocument(cache, Card_summary, {}, { parent: 'Card:' + id }).data,
      snapshot: () => (compact ? cache.serializeJSON() : JSON.stringify(cache.serialize())),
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
}
