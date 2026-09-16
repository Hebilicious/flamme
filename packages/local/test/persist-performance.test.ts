/**
 * The persist cost, broken down and printed (C4's sibling: the write path, not the read path).
 *
 * The old write path was `client.serialize()` (a walk of the whole base layer, with a sort per
 * record and a scan of every field time) followed by `encodeSnapshot()` (one `JSON.stringify` of the
 * whole cache) on the main thread, on **every** navigation: the Pokédex wrote 3 payloads per
 * navigation, each re-encoding all 1 025 species (~246 KB).
 *
 * The numbers the owner reads are printed, not just asserted, so a regression shows the slope. The
 * bounds are deliberately generous (the shape of the old implementation was quadratic, and the
 * linear one needs a few milliseconds): this suite fails loudly on a return to a whole-cache walk,
 * not on a slow machine.
 *
 * `encode-incremental` is the number the fix exists for: after one record changes, the encoder
 * re-encodes that record and concatenates the fragments it already holds.
 */
import { describe, expect, it } from 'vitest';

import { createLocalFirst } from '@flamme/local';
import { Cache, createClient, type SerializedCache, type SerializedPage } from '@flamme/runtime';

import { recordingAdapter } from './helpers.js';
import { encodeSnapshot } from '../src/snapshot.js';

/** A payload shaped like the Pokédex cache: species records, a list of every id, one page each. */
function snapshot(count: number, pages: number): SerializedCache {
  const records: Record<string, Record<string, unknown>> = {};
  const links: Record<string, Record<string, string | null>> = {};
  for (let index = 0; index < count; index += 1) {
    records[`Species:${index}`] = {
      __typename: 'Species',
      id: index,
      name: `Species ${index}`,
      pokedexNumber: index,
      flavor_text: `Dex ${index}.`,
      favorite: index % 2 === 0,
      sprite: `https://example.test/sprites/${index}.png`,
    };
    links[`Species:${index}`] = { evolution_chain: `Species:${(index + 1) % count}` };
  }
  const pageTable: Record<string, SerializedPage> = {};
  for (let index = 0; index < pages; index += 1) {
    pageTable[`Info.species|{"id":${index}}`] = {
      path: ['species'],
      ids: [`Species:${index}`],
      edges: [{ cursor: null, id: `Species:${index}` }],
      pageInfo: {
        startCursor: null,
        endCursor: null,
        hasNextPage: false,
        hasPreviousPage: false,
      },
      complete: true,
      mode: 'SinglePage',
    };
  }
  return {
    v: 1,
    compiler: '0.0.0',
    records,
    links,
    lists: { Pokemon: { type: 'Species', connection: true, ids: Object.keys(records) } },
    pages: pageTable,
    fetchedAt: 0,
  };
}

/** The fastest of `turns` runs: the JIT's first pass is not what a user pays per navigation. */
function best(run: () => void, turns = 5): number {
  run();
  let fastest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < turns; index += 1) {
    const started = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

/** The fastest of `turns` awaited runs. Recursive: the runs are sequential by measurement. */
function bestAsync(run: () => Promise<void>, turns = 5): Promise<number> {
  const attempt = async (remaining: number, fastest: number): Promise<number> => {
    if (remaining <= 0) {
      return fastest;
    }
    const started = performance.now();
    await run();
    return attempt(remaining - 1, Math.min(fastest, performance.now() - started));
  };
  return attempt(turns, Number.POSITIVE_INFINITY);
}

/** One measurement, printed and asserted. */
interface Measured {
  readonly records: number;
  readonly bytes: number;
  readonly serializeMs: number;
  readonly encodeMs: number;
  readonly adapterMs: number;
  readonly fullPersistMs: number;
  readonly incrementalMs: number;
}

/** The bound the whole-cache path must stay under, whatever the machine. */
const FULL_BOUND_MS = 2_000;

/** The bound one changed record's persist must stay under. */
const INCREMENTAL_BOUND_MS = 250;

async function measure(count: number, pages: number): Promise<Measured> {
  const cache = new Cache({ defaultKeys: ['id'] });
  cache.hydrate(snapshot(count, pages));
  const client = createClient({ fetch: async () => ({ data: null }), cache });
  const adapter = recordingAdapter();
  // `now` is pinned so the queue stamps and `lastSyncedAt` are stable in the printed numbers
  const local = createLocalFirst({ adapter, client, events: null, now: () => 1 });

  const serializeMs = best(() => {
    client.serialize();
  });
  const serialized = client.serialize();
  const encodeMs = best(() => {
    encodeSnapshot({ v: 1, cache: serialized, queue: [], lastSyncedAt: null });
  });
  const encoded = encodeSnapshot({ v: 1, cache: serialized, queue: [], lastSyncedAt: null });
  const adapterMs = await bestAsync(async () => {
    await adapter.set('bench', encoded);
  });

  // the first persist has nothing to compare against: it builds every fragment
  const fullPersistMs = await bestAsync(async () => {
    cache.storage.set('Species:0', 'flavor_text', `Dex 0. run`, cache.storage.baseLayer());
    await local.persist();
  }, 1);
  // a navigation's write: one record changes, and only that record is re-encoded
  const incrementalMs = await bestAsync(async () => {
    cache.storage.set(
      'Species:1',
      'flavor_text',
      `Dex 1. run ${String(adapter.writes())}`,
      cache.storage.baseLayer(),
    );
    await local.persist();
  });

  local.dispose();
  return {
    records: count,
    bytes: encoded.length,
    serializeMs,
    encodeMs,
    adapterMs,
    fullPersistMs,
    incrementalMs,
  };
}

describe('the persist cost is proportional to the change, not to the cache', () => {
  for (const count of [1_000, 10_000]) {
    it(`${count} records: serialize, encode, adapter write, and one changed record`, async () => {
      const measured = await measure(count, count);
      const whole = measured.serializeMs + measured.encodeMs;
      console.log(
        `persist ${count} records: bytes=${measured.bytes} ` +
          `serialize=${measured.serializeMs.toFixed(2)}ms encode=${measured.encodeMs.toFixed(2)}ms ` +
          `adapter=${measured.adapterMs.toFixed(2)}ms whole=${whole.toFixed(2)}ms ` +
          `full-persist=${measured.fullPersistMs.toFixed(2)}ms one-record=${measured.incrementalMs.toFixed(2)}ms`,
      );
      expect(measured.bytes).toBeGreaterThan(0);
      // the old path, as the ceiling it was: a whole-cache walk plus a whole-cache stringify
      expect(whole).toBeLessThan(FULL_BOUND_MS);
      // the new path: re-encoding one record, then concatenating fragments
      expect(measured.incrementalMs).toBeLessThan(INCREMENTAL_BOUND_MS);
      expect(measured.incrementalMs).toBeLessThan(whole);
    });
  }
});
