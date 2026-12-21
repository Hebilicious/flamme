import { createSSRClient } from '@flamme-graphql/runtime/core';
import { CardDetail, Card_summary, RenameCard, cacheKeys, defaultKeys } from './.flamme/index.js';
import type { Create } from './api.js';

export const create = adapter(true);
export const plain = adapter(false);

const reference = (id: string) => ({ parent: 'Card:' + id, variables: {} });

function adapter(compact: boolean): Create {
  return (send, snapshot) => {
    const client = createSSRClient(
      {
        keys: cacheKeys,
        defaultKeys,
        fetch: ({ query, variables }) => send(query, { ...variables }),
      },
      snapshot,
    );
    return {
      load: (id) => client.query(CardDetail, { variables: { id }, policy: 'CacheOrNetwork' }),
      read: (id) => client.readFragment(Card_summary, reference(id)).data,
      snapshot: () => (compact ? client.serializeJSON() : JSON.stringify(client.serialize())),
      subscribe: (id, notify) => client.subscribeFragment(Card_summary, reference(id), notify),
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
