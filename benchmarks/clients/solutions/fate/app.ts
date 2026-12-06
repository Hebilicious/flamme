import { view } from '@nkzw/fate';
import { Hono } from 'hono';
import { transportFetch, type Transport } from './contract.js';
import { createFateClient, type GraphQLEntities } from './.fate/client.generated.js';

const cardView = view<GraphQLEntities['Card']>()({ id: true, title: true });

export function createApp(send: Transport) {
  const client = createFateClient({ url: 'https://cards.invalid/graphql', fetch: transportFetch(send), live: false });
  function cached(id: string) {
    const data = client.peekView(cardView, client.ref('Card', id, cardView))?.data;
    return data && { id: data.id, title: data.title };
  }
  return new Hono()
    .get('/cards/:id', async c => {
      const id = c.req.param('id');
      await client.request({ card: { args: { id }, view: cardView } });
      const card = cached(id);
      return card ? c.json(card) : c.notFound();
    })
    .patch('/cards/:id', async c => {
      const { title } = await c.req.json<{ title: string }>();
      const { error } = await client.mutations.card.rename({ input: { id: c.req.param('id'), title }, view: cardView });
      if (error) throw error;
      return c.body(null, 204);
    })
    .get('/cached/:id', c => {
      const card = cached(c.req.param('id'));
      return card ? c.json(card) : c.notFound();
    });
}
