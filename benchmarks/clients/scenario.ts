/* oxlint-disable no-await-in-loop */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSchema, execute, graphql, parse, validate, type DocumentNode } from 'graphql';
import type { Hono } from 'hono';
import type { Transport } from './starter/contract.ts';

type Card = { id: string; title: string };
type Call = ['query', string] | ['mutation', string, string];
export type CreateApp = (send: Transport) => Pick<Hono, 'request'>;

const schema = buildSchema(
  readFileSync(new URL('./starter/schema.graphql', import.meta.url), 'utf8'),
);
const largeEdits = [0, 249, 499, 999, 0, 249, 499, 999];
const edits = [0, 8, 16, 31, 0, 8, 16, 31];
export const workloads = {
  detail: { sweeps: 1, cards: 2, updates: [0], warmup: 25, journeys: 100 },
  collection: { sweeps: 1, cards: 32, updates: edits, warmup: 1, journeys: 5 },
  warm: { sweeps: 1, cards: 32, updates: edits, warmup: 5, journeys: 25 },
  hot: { sweeps: 12, cards: 1000, updates: largeEdits, warmup: 1, journeys: 1 },
  large: { sweeps: 1, cards: 1000, updates: largeEdits, warmup: 1, journeys: 2 },
};

export async function exercise(
  createApp: CreateApp,
  seed: number,
  workload = workloads.detail,
  documents?: Map<string, DocumentNode>,
) {
  const ids = Array.from({ length: workload.cards }, (_, i) => String(seed * workload.cards + i));
  const cards = new Map(ids.map((id) => [id, 'Card ' + id]));
  const calls: Call[] = [];
  const expected: Call[] = [];
  const reads: Card[] = [];
  let requests = 0;
  let loadMs = 0;
  let renameMs = 0;
  let cachedReadMs = 0;

  const rootValue = {
    card({ id }: Pick<Card, 'id'>) {
      calls.push(['query', id]);
      return { id, title: cards.get(id) };
    },
    renameCard({ id, title }: Card) {
      calls.push(['mutation', id, title]);
      cards.set(id, title);
      return { id, title };
    },
  };
  const send: Transport = async (source, variableValues) => {
    requests++;
    const args = { schema, variableValues, rootValue };
    if (documents) {
      let document = documents.get(source);
      if (!document) {
        document = parse(source);
        assert.deepEqual(validate(schema, document), []);
        documents.set(source, document);
      }
      return execute({ ...args, document });
    }
    return graphql({ ...args, source });
  };
  const app = createApp(async (source, variables) => {
    const result = await send(source, variables);
    assert.ifError(result.errors?.[0]);
    return result;
  });

  async function read(route: 'cards' | 'cached', id: string) {
    const before = requests;
    const start = performance.now();
    const response = await app.request('/' + route + '/' + id);
    const card: Card = await response.json();
    const elapsed = performance.now() - start;
    assert.equal(response.status, 200);
    assert.equal(requests - before, route === 'cached' ? 0 : 1);
    assert.deepEqual(card, { id, title: cards.get(id) });
    if (route === 'cached') cachedReadMs += elapsed;
    else loadMs += elapsed;
    reads.push(card);
  }

  for (const id of ids) {
    expected.push(['query', id]);
    await read('cards', id);
  }
  for (const [index, position] of workload.updates.entries()) {
    const id = ids[position]!;
    const title = index === 0 ? 'Renamed ' + seed : 'Renamed ' + seed + '-' + index;
    expected.push(['mutation', id, title]);
    const start = performance.now();
    const response = await app.request('/cards/' + id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    await response.arrayBuffer();
    renameMs += performance.now() - start;
    assert.ok(response.ok, 'rename returned ' + response.status);
    assert.equal(requests, expected.length);
    assert.equal(cards.get(id), title);
    if (workload.updates.length > 1) await read('cached', id);
  }
  for (let pass = 0; pass < workload.sweeps; pass++) {
    for (const id of ids) await read('cached', id);
  }
  assert.deepEqual(calls, expected);
  return { calls, reads, loadMs, renameMs, cachedReadMs, requests };
}
