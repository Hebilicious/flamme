import { view } from '@nkzw/fate';
import { transportFetch } from './contract.js';
import { createFateClient, type GraphQLEntities } from './.fate/client.generated.js';
import type { Create } from './api.js';
const cardView = view<GraphQLEntities['Card']>()({ id: true, title: true });
export const create: Create = (send, snapshot) => {
  const client = createFateClient({
    url: 'https://cards.invalid/graphql',
    fetch: transportFetch(send),
    live: false,
  });
  if (snapshot) client.hydrate(JSON.parse(snapshot));
  return {
    load: (id) => client.request({ card: { args: { id }, view: cardView } }),
    read: (id) => client.peekView(cardView, client.ref('Card', id, cardView))?.data,
    snapshot: () => JSON.stringify(client.dehydrate()),
    subscribe: (id, notify) => client.store.subscribe('Card:' + id, notify),
    async rename(id, title, optimistic) {
      const { error } = await client.mutations.card.rename({
        input: { id, title },
        view: cardView,
        ...(optimistic ? { optimistic: { title } } : {}),
      });
      return !error;
    },
  };
};
