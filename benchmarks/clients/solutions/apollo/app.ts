import { ApolloClient, HttpLink, InMemoryCache } from '@apollo/client/core';
import { Hono } from 'hono';
import { transportFetch, type Transport } from './contract.js';
import { readFragment, type FragmentType } from './generated/fragment-masking.js';
import { Card_SummaryFragmentDoc, CardDetailDocument, RenameCardDocument } from './generated/graphql.js';

function summary(ref: FragmentType<typeof Card_SummaryFragmentDoc>) {
  const { id, title } = readFragment(Card_SummaryFragmentDoc, ref);
  return { id, title };
}

export function createApp(send: Transport) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new HttpLink({ uri: 'https://cards.invalid/graphql', fetch: transportFetch(send) }),
  });
  return new Hono()
    .get('/cards/:id', async c => {
      const id = c.req.param('id');
      const { data } = await client.query({ query: CardDetailDocument, variables: { id }, fetchPolicy: 'network-only' });
      return data ? c.json(summary(data.card)) : c.notFound();
    })
    .patch('/cards/:id', async c => {
      const { title } = await c.req.json<{ title: string }>();
      await client.mutate({ mutation: RenameCardDocument, variables: { id: c.req.param('id'), title } });
      return c.body(null, 204);
    })
    .get('/cached/:id', c => {
      const cached = client.readQuery({ query: CardDetailDocument, variables: { id: c.req.param('id') } });
      return cached ? c.json(summary(cached.card)) : c.notFound();
    });
}
