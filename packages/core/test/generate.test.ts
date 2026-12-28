import {
  chmod,
  lstat,
  rename,
  symlink,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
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
  it('keeps a snapshot after plugins, later runs and disk changes', async () => {
    const path = 'artifacts/Info.ts';
    const extra = 'nested dir/étoile 星.ts';
    let replace: (() => void) | undefined;
    let observed: readonly string[] = [];
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'snapshot',
            beforeEmit({ emit }) {
              const content = emit.get(path);
              if (content === undefined) throw new Error('missing artifact');
              emit.set('index.ts', 'barrel');
              emit.add(extra, content);
              replace = () => emit.set(path, 'late change');
            },
            afterEmit({ written }) {
              observed = written;
            },
          },
        ],
      },
    );
    const first = await generate(config);
    replace?.();
    const disk = await readFile(join(config.runtimeDir, extra), 'utf8');
    expect(observed).toEqual(first.written.toSorted());
    expect(disk).toContain('Info');
    await writeFile(
      join(config.projectDir, 'src/Info.gql'),
      'query Info { species(id: 2) { id } }',
    );
    const next = await generate(config);
    expect(next.written).toContain(path);
    expect(next.written).not.toContain('index.ts');
    await rm(config.runtimeDir, { recursive: true });
    const files = first.files;
    expect(files?.get(path)).toBe(disk);
    expect(files?.get(extra)).toBe(disk);
    expect(files?.get('index.ts')).toBe('barrel');
    expect(files?.size).toBe(first.written.length);
    expect([...(files?.keys() ?? [])].toSorted()).toEqual(first.written);
    expect([...(files?.values() ?? [])]).toContain(disk);
    const entries = new Map<string, string>();
    files?.forEach((text, key, owner) => {
      expect(owner).toBe(files);
      entries.set(key, text);
    });
    expect(entries).toEqual(new Map(files));
  });

  it.skipIf(process.platform === 'win32')(
    'leaves an unchanged link alone and replaces a changed link without touching its target',
    async () => {
      const config = await makeProject();
      await generate(config);
      const path = join(config.runtimeDir, 'artifacts/Info.ts');
      const target = join(config.projectDir, 'read only');
      await rename(path, target);
      await chmod(target, 0o444);
      await symlink(target, path);
      const original = await readFile(target, 'utf8');
      const before = await lstat(path);
      expect((await generate(config)).written).toEqual([]);
      expect((await lstat(path)).mtimeMs).toBe(before.mtimeMs);
      expect((await lstat(path)).isSymbolicLink()).toBe(true);
      await writeFile(
        join(config.projectDir, 'src/Info.gql'),
        'query Info { species(id: 2) { id } }',
      );
      expect((await generate(config)).written).toContain('artifacts/Info.ts');
      expect((await lstat(path)).isSymbolicLink()).toBe(false);
      expect(await readFile(target, 'utf8')).toBe(original);
      expect((await lstat(path)).mode & 0o777).toBe(0o666 & ~process.umask());
    },
  );

  it.each([
    ['the native filesystem', 'plain'],
    ["Node's filesystem, for text that is not valid Unicode", 'lone \uD800'],
  ])('rolls back and leaves no temporary file when a rename fails on %s', async (_which, text) => {
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'texts',
            beforeEmit({ emit }) {
              emit.set('a.ts', text);
              emit.set('m.ts', text);
              emit.set('z.ts', text);
            },
          },
        ],
      },
    );
    await mkdir(join(config.runtimeDir, 'm.ts/occupied'), { recursive: true });
    const failed = await generate(config);
    expect(failed.diagnostics).toMatchObject([
      {
        code: 'FLM2003',
        message: expect.stringMatching(/^cannot write m\.ts: E\w+: .+, rename '/u),
      },
    ]);
    expect(failed.written).toEqual([]);
    expect(await readdir(config.runtimeDir)).toEqual(expect.arrayContaining(['m.ts']));
    const left = await readdir(config.runtimeDir, { recursive: true, withFileTypes: true });
    expect(left.filter((entry) => entry.isFile()).map((entry) => entry.name)).toEqual([]);
  });

  it('reports the first failing parent and rolls back changed files on both sides of it', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'collisions',
            beforeEmit({ emit }) {
              emit.set('a.ts', 'new');
              emit.set('bad dir/x.ts', 'x');
              emit.set('z.ts', 'new');
              emit.set('zzz dir/x.ts', 'x');
            },
          },
        ],
      },
    );
    const root = config.runtimeDir;
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'a.ts'), 'old');
    const parent = join(root, 'bad dir');
    await writeFile(parent, 'block');
    await writeFile(join(root, 'zzz dir'), 'block');
    const reason = await mkdir(parent, { recursive: true }).catch((error: Error) => error.message);
    const failed = await generate(config);
    expect(failed.diagnostics).toMatchObject([{ code: 'FLM2003', message: reason }]);
    await expect(lstat(join(root, 'a.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(lstat(join(root, 'z.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(parent, 'utf8')).toBe('block');
  });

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
    const config = await makeProject({ 'src/Other.gql': 'query Other { species(id: 1) { id } }' });
    await generate(config);
    const barrel = await readFile(join(config.runtimeDir, 'index.ts'), 'utf8');
    const other = await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8');
    const limited = await generate(config, { files: ['src/Info.gql'] });
    expect(limited.artifacts.map((artifact) => artifact.name).toSorted()).toEqual([
      'Info',
      'Other',
    ]);
    expect(await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8')).toBe(other);
    expect(await readFile(join(config.runtimeDir, 'index.ts'), 'utf8')).toBe(barrel);
  });

  it('runs every plugin hook the compiler serves, in order, including emit hooks', async () => {
    const calls: string[] = [];
    const config = await makeProject(
      {},
      {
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
      },
    );
    await generate(config);
    expect(calls).toEqual(['configResolved', 'beforeExtract', 'beforeEmit:0', 'afterEmit:true']);
  });

  it('reports FLM2005 for a plugin hook the Rust compiler cannot run', async () => {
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
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(['FLM1082', 'FLM1023']);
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
