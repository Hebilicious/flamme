import { createClient } from '@urql/core'
import { cacheExchange } from '@urql/exchange-graphcache'
import { readFragment } from 'gql.tada'
import { transportExchange } from './exchange.js'
import { Hono } from 'hono'
import type { Transport } from './contract.js'
import { CardDetail, CardSummary, RenameCard } from './documents.js'

export function createApp(send: Transport) {
  const client = createClient({
    url: '/graphql',
    exchanges: [cacheExchange(), transportExchange(send)],
  })

  return new Hono()
    .get('/cards/:id', async c => {
      const result = await client.query(CardDetail, { id: c.req.param('id') }, {
        requestPolicy: 'network-only',
      }).toPromise()
      if (result.error || !result.data?.card) return c.json({ error: 'Card query failed' }, 502)

      const { id, title } = readFragment(CardSummary, result.data.card)
      return c.json({ id, title })
    })
    .patch('/cards/:id', async c => {
      const body: unknown = await c.req.json().catch(() => null)
      if (!body || typeof body !== 'object' || !('title' in body) || typeof body.title !== 'string') {
        return c.json({ error: 'Expected a title string' }, 400)
      }

      const result = await client.mutation(RenameCard, { id: c.req.param('id'), title: body.title }).toPromise()
      if (result.error || !result.data?.renameCard) return c.json({ error: 'Card rename failed' }, 502)

      return c.body(null, 204)
    })
    .get('/cached/:id', c => {
      const result = client.readQuery(CardDetail, { id: c.req.param('id') }, {
        requestPolicy: 'cache-only',
      })
      if (!result?.data?.card) return c.json({ error: 'Card is not cached' }, 404)

      const { id, title } = readFragment(CardSummary, result.data.card)
      return c.json({ id, title })
    })
}
