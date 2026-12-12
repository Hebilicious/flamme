import { Hono } from 'hono'
import { CachePolicy } from 'houdini/runtime'
import { Cache } from 'houdini/runtime/cache'
import cardDetail, {
  type CardDetail$input,
  type CardDetail$result,
} from './.houdini/artifacts/CardDetail.js'
import cardSummary from './.houdini/artifacts/Card_summary.js'
import renameCard, {
  type RenameCard$input,
  type RenameCard$result,
} from './.houdini/artifacts/RenameCard.js'
import { HoudiniClient, fetch as houdiniFetch } from './.houdini/runtime/client.js'
import { getCurrentConfig } from './.houdini/runtime/config.js'
import type { CacheTypeDef } from './.houdini/runtime/generated.js'
import { Cache as TypedCache } from './.houdini/runtime/public/index.js'
import type { Transport } from './contract.js'

export function createApp(send: Transport) {
  const cache = new Cache({ ...getCurrentConfig(), disabled: false, cacheBufferSize: Infinity })
  const cards = new TypedCache<CacheTypeDef>(cache)
  const client = new HoudiniClient({
    cache,
    plugins: [
      houdiniFetch(async ({ text, variables }) => {
        const { data, errors, extensions } = await send(text, variables)
        return {
          data: structuredClone(data ?? null),
          errors: errors ? [...errors] : null,
          extensions,
        }
      }),
    ],
  })
  const cacheParams = { serverSideFallback: false, disableSubscriptions: true }

  function readSummary(id: string) {
    const { data, partial } = cards.get('Card', { id }).read({
      fragment: { artifact: cardSummary },
    })
    return data && !partial ? { id: data.id, title: data.title } : null
  }

  return new Hono()
    .get('/cards/:id', async c => {
      const variables: CardDetail$input = { id: c.req.param('id') }
      const query = client.observe<CardDetail$result, CardDetail$input>({ artifact: cardDetail })
      const { data, errors } = await query.send({
        variables,
        policy: CachePolicy.NetworkOnly,
        cacheParams,
      })
      const card = data?.card && readSummary(data.card.id)
      return card && !errors?.length ? c.json(card) : c.body(null, 502)
    })
    .patch('/cards/:id', async c => {
      const body = await c.req.json<Partial<RenameCard$input> | null>().catch(() => null)
      if (typeof body?.title !== 'string') return c.body(null, 400)

      const variables: RenameCard$input = { id: c.req.param('id'), title: body.title }
      const mutation = client.observe<RenameCard$result, RenameCard$input>({ artifact: renameCard })
      const { data, errors } = await mutation.send({ variables, cacheParams })
      return data?.renameCard && !errors?.length ? c.body(null, 204) : c.body(null, 502)
    })
    .get('/cached/:id', c => {
      const variables: CardDetail$input = { id: c.req.param('id') }
      const { data } = cards.read({ query: { artifact: cardDetail }, variables })
      const card = data?.card && readSummary(data.card.id)
      return card ? c.json(card) : c.body(null, 404)
    })
}
