import {
  createClient,
  makeErrorResult,
  makeResult,
  stringifyDocument,
  type Exchange,
  type Operation,
} from '@urql/core'
import { cacheExchange } from '@urql/exchange-graphcache'
import { Hono } from 'hono'
import { filter, fromPromise, mergeMap, pipe } from 'wonka'
import type { Transport } from './contract.js'
import { readFragment, type FragmentType } from './generated/fragment-masking.ts'
import {
  Card_SummaryFragmentDoc,
  CardDetailDocument,
  RenameCardDocument,
} from './generated/graphql.ts'

function transportExchange(send: Transport): Exchange {
  async function execute(operation: Operation) {
    try {
      const document = stringifyDocument(operation.query)
      return makeResult(operation, await send(document, operation.variables ?? {}))
    } catch (error) {
      return makeErrorResult(operation, error instanceof Error ? error : new Error(String(error)))
    }
  }

  return () => operations => pipe(
    operations,
    filter(operation => operation.kind === 'query' || operation.kind === 'mutation'),
    mergeMap(operation => fromPromise(execute(operation))),
  )
}

function cardSummary(card: FragmentType<typeof Card_SummaryFragmentDoc>) {
  const { id, title } = readFragment(Card_SummaryFragmentDoc, card)
  return { id, title }
}

export function createApp(send: Transport) {
  const client = createClient({
    url: '/graphql',
    exchanges: [cacheExchange(), transportExchange(send)],
  })

  return new Hono()
    .get('/cards/:id', async c => {
      const id = c.req.param('id')
      const result = await client.query(CardDetailDocument, { id }, { requestPolicy: 'network-only' })
      if (result.error || !result.data?.card) {
        return c.json({ error: 'Card query failed' }, 502)
      }
      return c.json(cardSummary(result.data.card))
    })
    .patch('/cards/:id', async c => {
      const id = c.req.param('id')
      const body = await c.req.json<unknown>().catch(() => null)
      if (!body || typeof body !== 'object' || !('title' in body) || typeof body.title !== 'string') {
        return c.json({ error: 'Expected a title string' }, 400)
      }
      const result = await client.mutation(RenameCardDocument, { id, title: body.title })
      if (result.error || !result.data?.renameCard) {
        return c.json({ error: 'Card rename failed' }, 502)
      }
      return c.body(null, 204)
    })
    .get('/cached/:id', async c => {
      const id = c.req.param('id')
      const result = await client.query(CardDetailDocument, { id }, { requestPolicy: 'cache-only' })
      if (!result.data?.card) {
        return c.json({ error: 'Card is not cached' }, 404)
      }
      return c.json(cardSummary(result.data.card))
    })
}
