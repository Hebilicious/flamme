/**
 * `CompileOptions.saveCache` at the boundary.
 *
 * The session state carries the IR of every document: on the PoC project it is
 * megabytes of JSON the CLI and a one-off `check` build, serialize and then drop.
 * The driver already sends `saveCache: false` when the caller has no cache
 * (`native-backend.test.ts` pins the request); this suite pins the other half
 * against the real module: a run with no cache to keep reports no state at all.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { nativeModuleBuilt } from '../src/native.js';
import { runNative, type NativeResponse } from '../src/rust-backend.js';

const POC = fileURLToPath(
  new URL('../../../crates/flamme-core/tests/fixtures/poc', import.meta.url),
);
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** The PoC fixture, compiled into a generated directory of its own. */
async function pocConfig(): Promise<ReturnType<typeof resolveConfig>> {
  const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-save-cache-'));
  temporary.push(runtimeDir);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture config is JSON by construction
  const raw = JSON.parse(await readFile(join(POC, 'flamme.config.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  return resolveConfig({ ...raw, runtimeDir }, POC);
}

describe.skipIf(!nativeModuleBuilt())('saveCache is honoured by the native compiler', () => {
  it('reports no cache state at all when the caller keeps none', async () => {
    const config = await pocConfig();
    const run = await runNative(config, {}, [], []);
    expect(run.response.compiled.length).toBeGreaterThan(0);
    expect(run.response.cacheState).toBeUndefined();
  });

  it('still reports the state when the caller keeps one', async () => {
    const config = await pocConfig();
    const cache = {};
    const run = await runNative(config, { cache }, [], []);
    const state: string | undefined = run.response.cacheState;
    expect(typeof state).toBe('string');
    expect(state?.length).toBeGreaterThan(0);
    // The state is the session cache, not an empty marker.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the state is JSON by contract
    const parsed = JSON.parse(state ?? '{}') as { documents?: unknown[]; schemaHash?: string };
    expect(parsed.schemaHash).toBeTypeOf('string');
    expect(parsed.documents?.length).toBeGreaterThan(0);
  });

  it('leaves the key out of the serialized response entirely', async () => {
    // The `undefined` above is the JSON key's absence, which is what keeps the
    // megabytes off the wire: assert it on the raw text, not only on the parsed value.
    const config = await pocConfig();
    const run = await runNative(config, {}, [], []);
    const text = JSON.stringify(run.response satisfies NativeResponse);
    expect(text).not.toContain('cacheState');
  });
});
