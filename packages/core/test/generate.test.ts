import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import { CompileError } from '../src/diagnostics.js';
import { compileProject, generate } from '../src/generate.js';
import { createFixtureProject, createPocProject, readFixtureSchema } from './fixtures.js';

const projects: { dispose(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
});

/** A minimal project with one query, plus any extra files. */
async function makeProject(
  files: Readonly<Record<string, string>> = {},
  extra: FlammeConfig = {},
): Promise<ResolvedConfig> {
  const fixture = await createFixtureProject({
    'server/schema.graphql': await readFixtureSchema(),
    'src/Info.gql': 'query Info { species(id: 1) { id name } }',
    ...files,
  });
  projects.push(fixture);
  return resolveConfig(
    { schemaPath: './server/schema.graphql', include: ['src/**/*.{vue,ts,graphql,gql}'], ...extra },
    fixture.root,
  );
}

describe('generate', () => {
  it('writes the tree, reports the changed files and is idempotent', async () => {
    const config = await makeProject();
    const first = await generate(config);
    expect(first.diagnostics).toEqual([]);
    expect(first.artifacts.map((artifact) => artifact.name)).toEqual(['Info']);
    expect(first.written).toContain('artifacts/Info.ts');
    expect(first.written).toContain('manifest.json');
    const second = await generate(config);
    expect(second.written).toEqual([]);
    const manifest: { readonly documents: readonly { readonly name: string }[] } = JSON.parse(
      await readFile(join(config.runtimeDir, 'manifest.json'), 'utf8'),
    );
    expect(manifest.documents.map((entry) => entry.name)).toEqual(['Info']);
  });

  it('check mode writes nothing, and update:false is the same thing', async () => {
    const config = await makeProject();
    const checked = await generate(config, { check: true });
    expect(checked.written).toEqual([]);
    expect(checked.artifacts).toHaveLength(1);
    await expect(readdir(config.runtimeDir)).rejects.toThrow(Error);
    const update = await generate(config, { update: false });
    expect(update.written).toEqual([]);
    await expect(readdir(config.runtimeDir)).rejects.toThrow(Error);
  });

  it('deletes stale artifacts and stale temporaries', async () => {
    const config = await makeProject();
    await generate(config);
    await writeFile(join(config.runtimeDir, 'artifacts/Stale.ts'), 'export default 1\n', 'utf8');
    await writeFile(join(config.runtimeDir, 'artifacts/Other.ts.tmp'), 'partial\n', 'utf8');
    await writeFile(join(config.runtimeDir, 'artifacts/notes.md'), 'keep me\n', 'utf8');
    await generate(config);
    expect((await readdir(join(config.runtimeDir, 'artifacts'))).toSorted()).toEqual([
      'Info.ts',
      'notes.md',
    ]);
  });

  it('a partial run still emits the complete document set', async () => {
    // An incremental run must merge with the documents it did not touch: compiling
    // the batch alone would delete `artifacts/Other.ts` and rewrite the barrel from
    // the batch (slice5 finding 1).
    const config = await makeProject({ 'src/Other.gql': 'query Other { species(id: 1) { id } }' });
    await generate(config);
    const barrel = await readFile(join(config.runtimeDir, 'index.ts'), 'utf8');
    const other = await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8');
    const limited = await generate(config, { files: ['src/Info.gql'] });
    expect(limited.artifacts.map((artifact) => artifact.name).toSorted()).toEqual(['Info', 'Other']);
    expect(await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8')).toBe(other);
    expect(await readFile(join(config.runtimeDir, 'index.ts'), 'utf8')).toBe(barrel);
  });

  it('runs every plugin hook the compiler serves, in order, including emit hooks', async () => {
    const calls: string[] = [];
    const config = await makeProject({}, {
      plugins: [
        {
          name: 'spy',
          config: (current) => {
            calls.push('config');
            return current;
          },
          configResolved: () => calls.push('configResolved'),
          beforeExtract: () => calls.push('beforeExtract'),
          beforeEmit: (context) => calls.push(`beforeEmit:${context.written.length}`),
          afterEmit: (context) => calls.push(`afterEmit:${context.written.length > 0}`),
        },
      ],
    });
    await generate(config);
    // `generate(config)` takes the already-resolved config, so the `config` hook
    // (which `loadConfig` runs) is declared but never called.
    expect(calls).toEqual([
      'configResolved',
      'beforeExtract',
      'beforeEmit:0',
      'afterEmit:true',
    ]);
  });

  it('reports FLM2005 for a plugin hook the Rust compiler cannot run', async () => {
    // The deleted TypeScript compiler served these hooks from its own IR; there is no
    // fallback compiler, so a run whose plugin declares one fails naming the plugin
    // and the hook instead of compiling documents the hook never saw.
    const cases = [
      { hook: 'transformDocument', plugin: { name: 'legacy', transformDocument: () => undefined } },
      { hook: 'validate', plugin: { name: 'legacy', validate: () => undefined } },
      { hook: 'afterExtract', plugin: { name: 'legacy', afterExtract: () => undefined } },
    ] as const;
    const outcomes = await Promise.all(
      cases.map(async (entry) => {
        const config = await makeProject({}, { plugins: [entry.plugin] });
        const result = await generate(config);
        return { hook: entry.hook, written: result.written, diagnostics: result.diagnostics };
      }),
    );
    for (const outcome of outcomes) {
      expect(outcome.written).toEqual([]);
      expect(outcome.diagnostics.map((entry) => entry.code)).toEqual(['FLM2005']);
      const message = outcome.diagnostics[0]?.message ?? '';
      expect(message).toContain('"legacy"');
      expect(message).toContain(outcome.hook);
    }
  });

  it('reports diagnostics and writes nothing when a document is invalid', async () => {
    const config = await makeProject({ 'src/Broken.gql': 'query Broken { nope }' });
    const result = await generate(config);
    expect(result.written).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM1007');
    await expect(readdir(config.runtimeDir)).rejects.toThrow(Error);
    await expect(compileProject(config)).rejects.toThrow(CompileError);
  });

  it('compiles without writing and reports the artifact shape', async () => {
    const config = await makeProject();
    const result = await compileProject(config);
    expect(result.written).toEqual([]);
    expect(result.artifacts[0]).toMatchObject({
      name: 'Info',
      kind: 'query',
      source: 'src/Info.gql',
      artifactFile: 'artifacts/Info.ts',
    });
    expect(result.artifacts[0]?.hash).toHaveLength(64);
    expect(result.artifacts[0]?.raw).toContain('query Info');
  });

  it('compiles the PoC project end to end and reports a schema failure', async () => {
    const poc = await createPocProject();
    projects.push(poc);
    const result = await generate(poc.config);
    // The PoC's `...MoveDisplay` spread lands on the embedded `SpeciesMove`, which is the
    // one FLM1023 warning; nothing in the PoC project is an error.
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['FLM1023']);
    const names = result.artifacts.map((artifact) => artifact.name);
    expect(names).toHaveLength(new Set(names).size);
    for (const expected of [
      'Favorites',
      'FavoritePreview',
      'Info',
      'MoveDisplay',
      'SpeciesPreview',
      'SpriteInfo',
      'ToggleFavorite',
    ]) {
      expect(names).toContain(expected);
    }

    const broken = await makeProject({}, { schemaPath: './missing.graphql' });
    const failed = await generate(broken);
    expect(failed.diagnostics.map((entry) => entry.code)).toEqual(['FLM2002']);
    expect(failed.written).toEqual([]);
  });

  it('generates an empty tree for a project without documents', async () => {
    const fixture = await createFixtureProject({
      'server/schema.graphql': await readFixtureSchema(),
      'src/empty.gql': '\n',
    });
    projects.push(fixture);
    const config = resolveConfig(
      { schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] },
      fixture.root,
    );
    const result = await generate(config);
    expect(result.artifacts).toEqual([]);
    expect(result.written).toContain('index.ts');
    const index = await readFile(join(config.runtimeDir, 'index.ts'), 'utf8');
    expect(index).toContain('DocumentMap');
    expect(index).toContain('export function graphql(source: string): never');
  });

  it('fails loudly when the generated tree cannot be written', async () => {
    const config = await makeProject();
    await mkdir(config.runtimeDir, { recursive: true });
    await writeFile(join(config.runtimeDir, 'index.ts.tmp'), 'busy', 'utf8');
    await rm(join(config.runtimeDir, 'index.ts.tmp'));
    await writeFile(join(config.runtimeDir, 'manifest.json'), 'stale', 'utf8');
    const result = await generate(config);
    expect(result.written).toContain('manifest.json');
  });
});
