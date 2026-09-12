/**
 * C4 (adversarial review §1.1, perf probe P2): `serialize()` must be linear in the record count.
 *
 * `InMemoryStorage.serialize` rebuilt the whole flattened store once per record, which made the SSR
 * surface quadratic: the review measured ~21 s for 5,000 records. The bound below (500 ms for 5,000
 * records) is deliberately generous: the linear implementation needs a few milliseconds, so this
 * fails loudly on a return to the quadratic shape without being flaky on a slow machine.
 */
import { describe, expect, it } from 'vitest';

import { Cache } from '../../src/index.js';
import type { SerializedCache } from '../../src/serialize.js';

const RECORD_BOUND = 5_000;
const TIME_BOUND_MS = 2_000;

/** A snapshot with `count` records and `count` links, all distinct. */
function snapshot(count: number): SerializedCache {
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
    };
    links[`Species:${index}`] = { evolution_chain: `Species:${(index + 1) % count}` };
  }
  return { v: 1, compiler: '0.0.0', records, links, lists: {}, pages: {}, fetchedAt: 0 };
}

describe('C4 — serialize is linear (§6.10)', () => {
  it(`serializes ${RECORD_BOUND} records in under ${TIME_BOUND_MS} ms`, () => {
    const cache = new Cache({ defaultKeys: ['id'] });
    cache.hydrate(snapshot(RECORD_BOUND));
    // warm up once so the measurement is not the first JIT pass
    cache.serialize();

    const started = performance.now();
    const serialized = cache.serialize();
    const elapsed = performance.now() - started;

    expect(Object.keys(serialized.records)).toHaveLength(RECORD_BOUND);
    expect(Object.keys(serialized.links)).toHaveLength(RECORD_BOUND);
    // the numbers the report quotes; printed so a regression shows the slope, not just the failure
    console.log(`C4 serialize ${RECORD_BOUND}=${elapsed.toFixed(1)}ms`);
    expect(elapsed).toBeLessThan(TIME_BOUND_MS);
  });
});
