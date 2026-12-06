import { Hono } from 'hono'
import type { Transport } from './contract.js'

export function createApp(_send: Transport) {
  return new Hono().get('/cards/:id', c => c.json({ id: c.req.param('id') }))
}
