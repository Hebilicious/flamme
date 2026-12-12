import { createClient, readDocument } from '@flamme/runtime'
import { Hono } from 'hono'
import { CardDetail, Card_summary, RenameCard } from './.flamme/index.js'
import type { CardDetail$input, Card_summary$key, RenameCard$input } from './.flamme/index.js'
import { cacheKeys, defaultKeys } from './.flamme/runtime/index.js'
import type { Transport } from './contract.js'

export function createApp(send: Transport) {
  const client = createClient({
    fetch: ({ query, variables }) => send(query, { ...variables }),
    keys: cacheKeys,
    defaultKeys,
    throwOnError: false,
  })

  function readCard(key: Card_summary$key | undefined) {
    const { data } = client.readFragment(Card_summary, key?.[' $fragments'].Card_summary)
    return data && { id: data.id, title: data.title }
  }

  return new Hono()
    .get('/cards/:id', async c => {
      const variables: CardDetail$input = { id: c.req.param('id') }
      const result = await client.query(CardDetail, { variables, policy: 'NetworkOnly' })
      const card = readCard(result.data?.card)
      if (result.errors?.length || !card) {
        return Response.json({ error: 'Could not load card' }, { status: 502 })
      }
      return c.json(card)
    })
    .patch('/cards/:id', async c => {
      const body: unknown = await c.req.json().catch(() => null)
      if (!body || typeof body !== 'object' || !('title' in body) || typeof body.title !== 'string') {
        return Response.json({ error: 'Expected a string title' }, { status: 400 })
      }

      const variables: RenameCard$input = { id: c.req.param('id'), title: body.title }
      const result = await client.mutate(RenameCard, { variables })
      if (result.errors?.length || !result.data?.renameCard) {
        return Response.json({ error: 'Could not rename card' }, { status: 502 })
      }
      return c.body(null, 204)
    })
    .get('/cached/:id', c => {
      const id = c.req.param('id')
      const { data, partial } = readDocument(client.cache, Card_summary, {}, { parent: 'Card:' + id })
      return data && !partial ? c.json(data) : Response.json({ error: 'Card is not cached' }, { status: 404 })
    })
}
