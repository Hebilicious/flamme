/**
 * The incremental emit filter: an incremental run re-serializes only the artifacts
 * it rebuilt.
 *
 * A run with a change set (`files:`) and the previous run's cache reuses every
 * document the change cannot reach, so their artifact modules already hold the right
 * bytes. The filter is what keeps the writer from re-comparing the whole tree: the
 * compiler reports the documents it rebuilt (`CodegenResult.compiled`), hands that set
 * to the plugin host, and a plugin reads it as `context.options.artifacts`.
 */

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { generate, type GenerateCache } from '../src/generate.js';
import { definePlugin } from '../src/plugins/host.js';
import { createFixtureProject, readFixtureSchema, type FixtureProject } from './fixtures.js';

const temporary: string[] = [];
const projects: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** A project with two independent documents, so a change set can reach one of them. */
async function makeProject(): Promise<{ root: string; runtimeDir: string }> {
  const created = await createFixtureProject({
    'flamme.config.ts': `export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] }\n`,
    'schema.graphql': await readFixtureSchema(),
    'src/Info.gql': `query Info { species(id: 1) { id name } }\n`,
    'src/Other.gql': `query Other { species(id: 2) { id } }\n`,
  });
  projects.push(created);
  const runtimeDir = await mkdtemp(join(tmpdir(), 'flamme-filter-'));
  temporary.push(runtimeDir);
  return { root: created.root, runtimeDir };
}

describe('the incremental emit filter', () => {
  it('reports the rebuilt artifacts to a plugin and re-writes only those', async () => {
    const { root, runtimeDir } = await makeProject();
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
      root,
    );
    const cache: GenerateCache = {};
    const seen: (ReadonlySet<string> | undefined)[] = [];
    const observe = definePlugin({
      name: 'test:filter',
      beforeEmit: (context) => {
        seen.push(context.options.artifacts);
      },
    });
    const run = (files?: readonly string[]): Promise<{ written: readonly string[] }> =>
      generate(
        { ...config, runtimeDir, plugins: [observe] },
        { cache, ...(files === undefined ? {} : { files }) },
      );

    const cold = await run();
    expect([...cold.written].toSorted()).toContain('artifacts/Info.ts');
    // A cold run rebuilt everything, so there is nothing to narrow.
    expect(seen[0]).toBeUndefined();

    // An edit reaches one document; the other's module keeps the bytes it has, and
    // the plugin sees exactly the rebuilt set.
    const other = join(runtimeDir, 'artifacts/Other.ts');
    const before = (await stat(other)).mtimeMs;
    await writeFile(join(root, 'src/Info.gql'), `query Info { species(id: 1) { id name types } }\n`);
    const incremental = await run(['src/Info.gql']);
    expect([...incremental.written].toSorted()).toEqual([
      'artifacts/Info.ts',
      'index.ts',
      'manifest.json',
    ]);
    expect(incremental.written).not.toContain('artifacts/Other.ts');
    expect((await stat(other)).mtimeMs).toBe(before);
    expect([...(seen[1] ?? [])]).toEqual(['Info']);
    // The untouched artifact is still the document it was, and the rebuilt one moved.
    expect(await readFile(other, "utf8")).toContain('"name": "Other"');
    expect(await readFile(join(runtimeDir, 'artifacts/Info.ts'), 'utf8')).toContain('types');
  });
});
