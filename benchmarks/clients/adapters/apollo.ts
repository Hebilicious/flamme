import type { DocumentNode } from 'graphql';
import { ApolloClient, HttpLink, InMemoryCache } from '@apollo/client/core';
import { transportFetch } from './contract.js';
import {
  Card_SummaryFragmentDoc as fragment,
  CardDetailDocument as query,
  RenameCardDocument,
} from './generated/graphql.js';
import type { Create } from './api.js';

const mutation: DocumentNode = RenameCardDocument;

export const create: Create = (send, snapshot) => {
  const cache = new InMemoryCache();
  if (snapshot) cache.restore(JSON.parse(snapshot));
  const client = new ApolloClient({
    cache,
    link: new HttpLink({ uri: 'https://cards.invalid/graphql', fetch: transportFetch(send) }),
  });
  return {
    load: (id) => client.query({ query, variables: { id } }),
    read: (id) => cache.readFragment({ id: 'Card:' + id, fragment, optimistic: true }),
    snapshot: () => JSON.stringify(cache.extract()),
    subscribe: (id, notify) =>
      cache.watch({
        query,
        variables: { id },
        optimistic: true,
        immediate: true,
        callback: notify,
      }),
    async rename(id, title, optimistic) {
      const result = await client.mutate({
        mutation,
        variables: { id, title },
        errorPolicy: 'all',
        ...(optimistic
          ? { optimisticResponse: { renameCard: { __typename: 'Card', id, title } } }
          : {}),
      });
      return !result.error;
    },
  };
};
