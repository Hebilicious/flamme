import { ssrExchange, createClient } from '@urql/core';
import { transportExchange } from './exchange.js';
import { cacheExchange } from '@urql/exchange-graphcache';
import { readFragment } from 'gql.tada';
import { CardDetail, CardSummary, RenameCard } from './documents.js';

import type { Create } from './api.js';
export const create: Create = (send, snapshot) => {
  const ssr = ssrExchange({
    isClient: !!snapshot,
    initialState: snapshot ? JSON.parse(snapshot) : undefined,
  });
  const client = createClient({
    url: '/graphql',
    exchanges: [
      cacheExchange({
        optimistic: {
          renameCard: ({ id, title }, _, info) =>
            info.variables.optimistic ? { __typename: 'Card', id, title } : null,
        },
      }),
      ssr,
      transportExchange(send),
    ],
  });
  return {
    load: (id) => client.query(CardDetail, { id }).toPromise(),
    read(id) {
      const data = client.readQuery(CardDetail, { id }, { requestPolicy: 'cache-only' })?.data;
      return data?.card && readFragment(CardSummary, data.card);
    },
    snapshot: () => JSON.stringify(ssr.extractData()),
    subscribe(id, notify) {
      const sub = client
        .query(CardDetail, { id }, { requestPolicy: 'cache-only' })
        .subscribe(notify);
      return () => sub.unsubscribe();
    },
    async rename(id, title, optimistic) {
      const variables = { id, title, optimistic };
      return !(await client.mutation(RenameCard, variables).toPromise()).error;
    },
  };
};
