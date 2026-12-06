import {
  createClient,
  makeErrorResult,
  makeResult,
  stringifyDocument,
  type Exchange,
} from '@urql/core'
import { cacheExchange } from '@urql/exchange-graphcache'
import { Hono } from 'hono'
import { filter, fromPromise, mergeMap, pipe, takeUntil } from 'wonka'
import type { Transport } from './contract.js'
import { readFragment } from './generated/fragment-masking.js'
import {
  CardDetailDocument,
  Card_SummaryFragmentDoc,
  RenameCardDocument,
  type RenameCardMutation,
  type RenameCardMutationVariables,
} from './generated/graphql.js'

function transportExchange(send: Transport): Exchange {
  return () => operations => pipe(
    operations,
    filter(operation => operation.kind === 'query' || operation.kind === 'mutation'),
    mergeMap(operation => {
      async function execute() {
        try {
          const document = stringifyDocument(operation.query)
          const result = await send(document, operation.variables ?? {})
          return makeResult(operation, result)
        } catch (error) {
          return makeErrorResult(operation, error instanceof Error ? error : new Error(String(error)))
        }
      }

      return pipe(
        fromPromise(execute()),
        takeUntil(pipe(
          operations,
          filter(candidate => candidate.kind === 'teardown' && candidate.key === operation.key),
        )),
      )
    }),
  )
}

export function createApp(send: Transport) {
  const client = createClient({
    url: 'http://transport.invalid/graphql',
    exchanges: [
      cacheExchange({
        updates: {
          Mutation: {
            renameCard(result: RenameCardMutation, { id }: RenameCardMutationVariables, cache) {
              if (result.renameCard) {
                const card = readFragment(Card_SummaryFragmentDoc, result.renameCard)
                cache.link('Query', 'card', { id }, { __typename: 'Card', id: card.id })
              }
            },
          },
        },
      }),
      transportExchange(send),
    ],
  })

  return new Hono()
    .get('/cards/:id', async c => {
      const id = c.req.param('id')
      const result = await client.query(CardDetailDocument, { id }, { requestPolicy: 'network-only' })
      if (result.error || !result.data?.card) return c.json({ error: 'Card query failed' }, 502)

      const card = readFragment(Card_SummaryFragmentDoc, result.data.card)
      return c.json({ id: card.id, title: card.title })
    })
    .patch('/cards/:id', async c => {
      const body = await c.req.json<{ title?: unknown } | null>().catch(() => null)
      if (typeof body?.title !== 'string') return c.json({ error: 'Expected a title string' }, 400)

      const id = c.req.param('id')
      const result = await client.mutation(RenameCardDocument, { id, title: body.title })
      if (result.error || !result.data?.renameCard) return c.json({ error: 'Card rename failed' }, 502)

      return c.body(null, 204)
    })
    .get('/cached/:id', c => {
      const id = c.req.param('id')
      const result = client.readQuery(CardDetailDocument, { id }, { requestPolicy: 'cache-only' })
      if (!result?.data?.card) return c.json({ error: 'Card is not cached' }, 404)

      const card = readFragment(Card_SummaryFragmentDoc, result.data.card)
      return c.json({ id: card.id, title: card.title })
    })
}
