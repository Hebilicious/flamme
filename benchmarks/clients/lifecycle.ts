/* oxlint-disable no-await-in-loop */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';
import { pathToFileURL } from 'node:url';
import { here, prepare, products, read, save, scratch } from './fixtures.ts';
import { buildSchema, graphql } from 'graphql';
import assert from 'node:assert/strict';
import { html as render, raw } from 'hono/html';
import type { Create } from './starter/api.ts';
const schema = buildSchema(read(join(here, 'starter/schema.graphql')));
async function exercise(create: Create, round: number) {
  const size = 128;
  const ids = Array.from({ length: size }, (_, i) => String(i + 1));
  const target = ids[(64 + round * 37) % size]!;
  const calls: string[] = [];
  const confirmed = new Map(ids.map((id) => [id, 'Card ' + id]));
  const rootValue = {
    card({ id }: { id: string }) {
      calls.push(id);
      return { id, title: confirmed.get(id) };
    },
    renameCard({ id, title }: { id: string; title: string }) {
      calls.push(id + '=' + title);
      if (title === 'Rejected') throw new Error('Rejected');
      confirmed.set(id, title + '!');
      return { id, title: confirmed.get(id) };
    },
  };
  const server = create((source, variableValues) =>
    graphql({ schema, source, variableValues, rootValue }),
  );
  for (const id of ids) await server.load(id);
  assert.deepEqual(calls, ids);
  const start = performance.now();
  const items = ids.map((id) => render`<li>${server.read(id)?.title}</li>`);
  const state = server.snapshot().replaceAll('<', '\\u003c');
  const markup =
    await render`<ul>${items}</ul><script type="application/json">${raw(state)}</script>`;
  const renderMs = performance.now() - start;
  assert.equal(
    markup.split('</ul>')[0],
    '<ul>' + ids.map((id) => '<li>Card ' + id + '</li>').join(''),
  );
  const payload = markup.match(/<script type="application\/json">(.+)<\/script>$/);
  assert(payload?.[1]);
  const received = payload[1];
  assert.equal(received, state);
  let requests = 0;
  let pending: (() => Promise<void>) | undefined;
  const restore = performance.now();
  const client = create(async (source, variableValues) => {
    requests++;
    if (pending) await pending();
    return graphql({ schema, source, variableValues, rootValue });
  }, received);
  for (const id of ids) await client.load(id);
  const hydrationMs = performance.now() - restore;
  const hydrationRequests = requests;
  assert.equal(requests, 0, 'refetch on hydration');
  const check = () => {
    for (const id of ids) {
      const card = client.read(id);
      assert.equal(card?.id, id);
      assert.equal(card?.title, confirmed.get(id));
    }
  };
  check();
  const notifications: number[] = [];
  const watchers = [...ids.filter((id) => id !== target), ...Array<string>(32).fill(target)];
  const stop = watchers.map((id, index) => client.subscribe(id, () => notifications.push(index)));
  notifications.length = 0;
  const fan = performance.now();
  assert.equal(await client.rename(target, 'Edited', false), true);
  const fanoutMs = performance.now() - fan;
  assert.equal(client.read(target)?.title, 'Edited!');
  assert.deepEqual(
    new Set(notifications),
    new Set(watchers.flatMap((id, i) => (id === target ? [i] : []))),
    'wrong subscribers',
  );
  const callbacks = notifications.length;
  const notified = new Set(notifications).size;
  check();
  async function optimistic(title: string) {
    const sent = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    pending = () => {
      sent.resolve();
      return release.promise;
    };
    const begin = performance.now();
    const result = client.rename(target, title, true);
    await Promise.race([
      sent.promise,
      result.then(() => {
        throw new Error('mutation did not reach transport');
      }),
    ]);
    assert.equal(client.read(target)?.title, title, 'missing optimistic result');
    const visibleMs = performance.now() - begin;
    release.resolve();
    assert.equal(await result, title !== 'Rejected');
    const elapsed = performance.now() - begin;
    check();
    return { visibleMs, elapsed };
  }
  const commit = await optimistic('Accepted');
  const rollback = await optimistic('Rejected');
  stop.forEach((unsubscribe) => unsubscribe());
  assert.equal(requests, 3);
  assert.deepEqual(
    calls.slice(size),
    ['Edited', 'Accepted', 'Rejected'].map((title) => target + '=' + title),
  );
  assert.equal(client.read(target)?.title, 'Accepted!');
  return {
    cards: size,
    hydrationRequests,
    requests,
    subscribers: watchers.length,
    notified,
    renderMs,
    hydrationMs,
    bytes: Buffer.byteLength(state),
    fanoutMs,
    callbacks,
    target,
    visibleMs: commit.visibleMs,
    commitMs: commit.elapsed,
    rollbackMs: rollback.elapsed,
  };
}

type Observation = Awaited<ReturnType<typeof exercise>>;
type Rendering = Pick<Observation, 'renderMs' | 'bytes' | 'hydrationMs'>;
export type LifecycleRun = {
  encoding: { plain: Rendering[]; compact: Rendering[] };
  revision: string;
  node: string;
  cpu: string;
  order: string[][];
  samples: Record<string, Observation[]>;
};

async function loadAdapter(work: string, id: string): Promise<{ create: Create; plain?: Create }> {
  const dir = join(work, id);
  prepare(dir, id);
  const options = { cwd: dir, timeout: 120000, env: { ...process.env, NODE_ENV: 'production' } };
  execFileSync('pnpm', ['run', 'generate'], options);
  cpSync(join(here, 'starter/api.ts'), join(dir, 'api.ts'));
  cpSync(join(here, 'adapters', id + '.ts'), join(dir, 'lifecycle.ts'));
  const config = JSON.parse(read(join(dir, 'tsconfig.json')));
  config.files.push('lifecycle.ts');
  save(join(dir, 'tsconfig.json'), config);
  execFileSync('pnpm', ['exec', 'tsc', '--strict', '--noEmit', '-p', 'tsconfig.json'], {
    ...options,
    stdio: 'inherit',
  });
  return import(pathToFileURL(join(dir, 'lifecycle.ts')).href);
}

async function run(work: string, measure: boolean) {
  const ids = Object.keys(products);
  const factories = new Map<string, Create>();
  const results: LifecycleRun = {
    revision: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(),
    cpu: cpus()[0]!.model,
    node: process.version,
    order: [],
    samples: {},
    encoding: { plain: [], compact: [] },
  };
  let control: Create | undefined;
  for (const id of ids) {
    const { create, plain } = await loadAdapter(work, id);
    if (id === 'flamme') control = plain;
    factories.set(id, create);
    results.samples[id] = [];
    await exercise(create, 0);
    console.log(id, 'passed');
  }
  assert(control);
  await exercise(control, 0);
  if (!measure) return;
  for (let index = 0; index < ids.length * 7; index++) {
    const offset = index % ids.length;
    const order = ids.slice(offset).concat(ids.slice(0, offset));
    results.order.push(order);
    for (const id of order)
      results.samples[id]!.push(await exercise(factories.get(id)!, index + 1));
  }
  const compact = factories.get('flamme')!;
  const variants = ['plain', 'compact'] as const;
  for (let index = 0; index < results.order.length; index++) {
    for (const variant of index % 2 ? variants.toReversed() : variants) {
      const { renderMs, bytes, hydrationMs } = await exercise(
        variant === 'plain' ? control : compact,
        index + 1,
      );
      results.encoding[variant].push({ renderMs, bytes, hydrationMs });
    }
  }
  const output = join(mkdtempSync(join(scratch, 'card-lifecycle-')), 'lifecycle.json');
  save(output, results);
  console.log(output);
}

mkdirSync(scratch, { recursive: true });
const work = mkdtempSync(join(scratch, 'card-adapters-'));
try {
  await run(work, process.argv.includes('--measure'));
} finally {
  rmSync(work, { recursive: true, force: true });
}
