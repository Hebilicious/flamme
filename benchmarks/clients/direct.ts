/* oxlint-disable no-await-in-loop */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSchema, graphql, type ExecutionResult } from 'graphql';
import { here, read } from './fixtures.ts';
import { workloads } from './scenario.ts';
import type { Create } from './starter/api.ts';
import type { Transport } from './starter/contract.ts';

const { cards, updates } = workloads.collection;
const ids = Array.from({ length: cards }, (_, i) => String(i + 1));
const edits = updates.map((position, i) => ({ id: ids[position]!, title: 'Edit ' + i }));

async function journey(create: Create, send: Transport) {
  let requests = 0;
  const client = create((source, variables) => {
    requests++;
    return send(source, variables);
  });
  const expected = new Map(ids.map((id) => [id, 'Card ' + id]));
  let reads = 0;
  function check(id: string) {
    const card = client.read(id);
    assert.equal(card?.id, id);
    assert.equal(card?.title, expected.get(id));
    reads++;
  }
  const start = performance.now();
  for (const id of ids) await client.load(id);
  const loadMs = performance.now() - start;
  assert.equal(requests, cards);
  for (const id of ids) check(id);
  assert.equal(requests, cards);
  let renameMs = 0;
  for (const { id, title } of edits) {
    const before = requests;
    const begin = performance.now();
    const ok = await client.rename(id, title, false);
    renameMs += performance.now() - begin;
    assert(ok);
    expected.set(id, title);
    assert.equal(requests, before + 1);
    check(id);
    assert.equal(requests, before + 1);
  }
  const begin = performance.now();
  const cached = ids.map((id) => {
    const card = client.read(id);
    return { id: card?.id, title: card?.title };
  });
  const readMs = performance.now() - begin;
  assert.equal(requests, cards + edits.length);
  for (const [index, id] of ids.entries()) {
    assert.equal(cached[index]?.id, id);
    assert.equal(cached[index]?.title, expected.get(id));
  }
  return { loadMs, renameMs, readMs, reads: reads + cached.length };
}

type Request = Parameters<Transport>;

async function measure(create: Create) {
  const schema = buildSchema(read(join(here, 'starter/schema.graphql')));
  const calls: { id: string; title?: string }[] = [];
  const rootValue = {
    card({ id }: { id: string }) {
      calls.push({ id });
      return { id, title: 'Card ' + id };
    },
    renameCard({ id, title }: { id: string; title: string }) {
      calls.push({ id, title });
      return { id, title };
    },
  };
  const requests: Request[] = [];
  const responses: ExecutionResult[] = [];
  await journey(create, async (source, variableValues) => {
    requests.push([source, variableValues]);
    const response = await graphql({ schema, source, variableValues, rootValue });
    assert.ifError(response.errors?.[0]);
    responses.push(structuredClone(response));
    return response;
  });
  assert.deepEqual(calls, [...ids.map((id) => ({ id })), ...edits]);
  assert.equal(requests.length, calls.length);
  const result = { journeys: 0, requests: 0, reads: 0, loadMs: 0, renameMs: 0, readMs: 0 };
  for (let i = 0; i < workloads.collection.journeys; i++) {
    const replies = structuredClone(responses);
    const sent: Request[] = [];
    const row = await journey(create, async (...request) => {
      sent.push(request);
      return replies[sent.length - 1]!;
    });
    assert.deepEqual(sent, requests);
    result.journeys++;
    result.requests += sent.length;
    result.reads += row.reads;
    result.loadMs += row.loadMs;
    result.renameMs += row.renameMs;
    result.readMs += row.readMs;
  }
  return result;
}

export type Direct = Awaited<ReturnType<typeof measure>>;
const { create }: { create: Create } = await import(
  pathToFileURL(join(process.argv[2]!, 'adapter.ts')).href
);
console.log(JSON.stringify(await measure(create)));
