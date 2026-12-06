import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { buildSchema, graphql } from 'graphql';

const schema = buildSchema(
  readFileSync(new URL('./starter/schema.graphql', import.meta.url), 'utf8'),
);

export async function exercise(createApp, seed) {
  const cards = new Map();
  const calls = [];
  let requests = 0;
  const rootValue = {
    card({ id }) {
      calls.push(['query', id]);
      return { id, title: cards.get(id) };
    },
    renameCard({ id, title }) {
      calls.push(['mutation', id, title]);
      cards.set(id, title);
      return { id, title };
    },
  };
  const app = createApp(async (source, variableValues) => {
    requests++;
    const result = await graphql({ schema, source, variableValues, rootValue });
    assert.ifError(result.errors?.[0]);
    return result;
  });
  const ids = [String(seed * 2), String(seed * 2 + 1)];
  for (const id of ids) cards.set(id, 'Card ' + id);
  const log = [];
  let cachedReadMs = 0;
  async function read(route, id) {
    const before = requests;
    const start = performance.now();
    const response = await app.request('/' + route + '/' + id);
    assert.equal(response.status, 200);
    const card = await response.json();
    if (route === 'cached') cachedReadMs += performance.now() - start;
    assert.equal(requests - before, route === 'cached' ? 0 : 1);
    assert.deepEqual(card, { id, title: cards.get(id) });
    log.push(card);
  }
  for (const id of ids) await read('cards', id);
  const title = 'Renamed ' + seed;
  const response = await app.request('/cards/' + ids[0], {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  assert.ok(response.ok, 'rename returned ' + response.status);
  await response.arrayBuffer();
  for (const id of ids) await read('cached', id);
  assert.equal(requests, 3);
  assert.deepEqual(calls, [
    ['query', ids[0]],
    ['query', ids[1]],
    ['mutation', ids[0], title],
  ]);
  return { calls, reads: log, cachedReadMs, requests };
}
