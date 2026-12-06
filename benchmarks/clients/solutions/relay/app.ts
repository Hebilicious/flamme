import { Hono } from 'hono'
import {
  commitMutation,
  createOperationDescriptor,
  Environment,
  fetchQuery,
  getFragment,
  getRequest,
  getSingularSelector,
  Network,
  RecordSource,
  Store,
} from 'relay-runtime'
import cardDetail, { type CardDetailQuery } from './__generated__/CardDetailQuery.graphql.ts'
import cardRename, { type CardRenameMutation } from './__generated__/CardRenameMutation.graphql.ts'
import cardSummary, { type Card_summary$data } from './__generated__/Card_summary.graphql.ts'
import type { Transport } from './contract.js'

export function createApp(send: Transport) {
  const environment = new Environment({
    network: Network.create(async (request, variables) => {
      if (request.text == null) throw new Error('Relay request is missing its document')

      const { data, errors, extensions } = await send(request.text, variables)
      if (errors?.length) throw new Error(errors.map(error => error.message).join('\n'))
      if (data == null) throw new Error('GraphQL response is missing data')
      return { data, extensions }
    }),
    store: new Store(new RecordSource(), { gcReleaseBufferSize: Infinity }),
  })

  function readCard(variables: CardDetailQuery['variables']) {
    const operation = createOperationDescriptor(getRequest(cardDetail), variables)
    const query = environment.lookup(operation.fragment)
    const data = query.data as CardDetailQuery['response'] | undefined
    if (query.isMissingData || !data?.card) return undefined

    const selector = getSingularSelector(getFragment(cardSummary), data.card)
    if (!selector) return undefined

    const fragment = environment.lookup(selector)
    if (fragment.isMissingData || fragment.data == null) return undefined

    const { id, title } = fragment.data as Card_summary$data
    return { id, title }
  }

  return new Hono()
    .get('/cards/:id', async c => {
      const variables = { id: c.req.param('id') }
      await fetchQuery<CardDetailQuery>(environment, cardDetail, variables).toPromise()
      const card = readCard(variables)
      return card ? c.json(card) : c.notFound()
    })
    .patch('/cards/:id', async c => {
      const body = await c.req.json<{ title?: unknown } | null>().catch(() => null)
      if (typeof body?.title !== 'string') return c.json({ error: 'title must be a string' }, 400)

      const variables = { id: c.req.param('id'), title: body.title }
      await new Promise<void>((resolve, reject) => {
        commitMutation<CardRenameMutation>(environment, {
          mutation: cardRename,
          variables,
          onCompleted: () => resolve(),
          onError: reject,
        })
      })
      return c.body(null, 204)
    })
    .get('/cached/:id', c => {
      const card = readCard({ id: c.req.param('id') })
      return card ? c.json(card) : c.notFound()
    })
}
