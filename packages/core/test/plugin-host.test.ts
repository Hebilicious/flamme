/**
 * The compiler plugin host (`apps/docs/content/plugins.md`): the lifecycle and its ordering,
 * the emit bag, the error contract, and the evidence that a new feature is an
 * additive plugin rather than a change to `generate()`'s fixed path.
 *
 * Every import below comes from the package root, because a plugin author is a
 * consumer of `@flamme/core`, not of its internals.
 *
 * The compiler is Rust, so the hooks that would change the compiler's own documents
 * (`transformDocument`, `validate`, `afterExtract`) fail the run with an `FLM2005`
 * diagnostic instead of falling back to a second compiler. The observing hooks
 * (`config`, `configResolved`, `beforeExtract`), the composer (`routeDocuments`) and
 * the emit hooks (`beforeEmit`, `afterEmit`) run unchanged.
 */

import { chmod, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import { CompileError, createDiagnostic } from '../src/diagnostics.js';
import {
  compileDocuments,
  compileProject,
  generate,
  type CodegenResult,
  type GenerateCache,
} from '../src/generate.js';
import {
  createCompilerHost,
  definePlugin,
  type CompilerPlugin,
  type PluginContext,
} from '../src/index.js';
import { createFixtureProject, createPocProject, readFixtureSchema } from './fixtures.js';

const projects: { dispose(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map((project) => project.dispose()));
});

/** A minimal project with one query, plus any extra files and config. */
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

/** One plugin of a given enforce position, for the ordering test. */
function withEnforce(name: string, enforce?: 'pre' | 'post'): CompilerPlugin {
  return enforce === undefined ? { name } : { name, enforce };
}

/** Every file under `runtimeDir`, as `relative posix path -> content`. */
async function treeOf(config: ResolvedConfig): Promise<Record<string, string>> {
  const entries = await readdir(config.runtimeDir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  const pairs = await Promise.all(
    files.map(async (entry): Promise<readonly [string, string]> => {
      const absolute = join(entry.parentPath, entry.name);
      const relative = absolute.slice(config.runtimeDir.length + 1).replaceAll('\\', '/');
      return [relative, await readFile(absolute, 'utf8')];
    }),
  );
  return Object.fromEntries(pairs);
}

describe('the compiler’s tree', () => {
  // Dropped: "lists one plugin per default output, and gates the persisted plugin".
  // `defaultPlugins()` is gone: the generated tree is the compiler's own response, so
  // there is no plugin per output member to list or to gate.
  it('writes exactly the tree the compiler describes, byte for byte', async () => {
    const project = await createPocProject();
    projects.push(project);
    const first = await generate(project.config);
    expect(first.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const compiled = await compileDocuments(project.config);
    const documents = compiled.documents.map((document) => document.name).toSorted();
    const tree = await treeOf(project.config);
    expect(Object.keys(tree).toSorted()).toEqual(
      [
        'ambient.d.ts',
        'graphql/enums.ts',
        'graphql/inputs.ts',
        'index.ts',
        'manifest.json',
        'props.ts',
        'runtime/index.ts',
        'schema.graphql',
        'tsconfig.json',
        ...documents.map((name) => `artifacts/${name}.ts`),
      ].toSorted(),
    );
    // a second run rewrites nothing: every file on disk already carries the compiler's bytes
    const second = await generate(project.config);
    expect(second.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(second.written).toEqual([]);
  });

  it('writes the persisted member the compiler describes, and nothing on a second run', async () => {
    const project = await createPocProject();
    projects.push(project);
    await generate(project.config, { persisted: true });
    const tree = await treeOf(project.config);
    expect(Object.keys(tree)).toContain('persisted.json');
    const manifest: { readonly persisted?: { readonly file: string } } = JSON.parse(
      tree['manifest.json'] ?? '{}',
    );
    expect(manifest.persisted?.file).toBe('persisted.json');
    const second = await generate(project.config, { persisted: true });
    expect(second.written).toEqual([]);
  });

  it('reports a missing persisted manifest in check mode, and none once it is current', async () => {
    const project = await createPocProject();
    projects.push(project);
    const missing = await generate(project.config, { check: true, persisted: true });
    expect(missing.diagnostics.map((entry) => entry.code)).toContain('FLM1025');
    await generate(project.config, { persisted: true });
    const current = await generate(project.config, { check: true, persisted: true });
    expect(current.diagnostics.map((entry) => entry.code)).not.toContain('FLM1025');
  });
});

describe('the plugin host', () => {
  it('orders pre plugins before the unordered ones and post plugins after them', async () => {
    const calls: string[] = [];
    const config = await makeProject(
      {},
      {
        plugins: [
          { ...withEnforce('plain'), configResolved: () => calls.push('plain') },
          { ...withEnforce('pre', 'pre'), configResolved: () => calls.push('pre') },
          { ...withEnforce('post', 'post'), configResolved: () => calls.push('post') },
        ],
      },
    );
    const host = createCompilerHost(config);
    expect(host.plugins.map((entry) => entry.name)).toEqual(['pre', 'plain', 'post']);
    await generate(config);
    expect(calls).toEqual(['pre', 'plain', 'post']);
  });

  it('refuses every hook that would change the compiler’s own documents', async () => {
    // none of these hooks may run: the compiler built the documents before a
    // TypeScript hook could see them, and there is no fallback compiler
    const calls: string[] = [];
    const cases: readonly (readonly [string, CompilerPlugin])[] = [
      [
        'transformDocument',
        {
          name: 'renames',
          transformDocument: (document) => {
            calls.push('transformDocument');
            return { ...document, name: `${document.name}X` };
          },
        },
      ],
      [
        'validate',
        {
          name: 'checks',
          validate: () => {
            calls.push('validate');
          },
        },
      ],
      [
        'afterExtract',
        {
          name: 'adds',
          afterExtract: () => {
            calls.push('afterExtract');
          },
        },
      ],
    ];
    for (const [hook, plugin] of cases) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one fixture per hook
      const config = await makeProject({}, { plugins: [plugin] });
      // oxlint-disable-next-line eslint/no-await-in-loop -- one run per hook
      const result = await generate(config);
      const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
      expect(diagnostic?.message).toContain(plugin.name);
      expect(diagnostic?.message).toContain(hook);
      expect(result.written).toEqual([]);
      expect(result.compiled).toEqual([]);
    }
    expect(calls).toEqual([]);
  });

  it('gives every supported hook the run context, and keeps a hook async-safe', async () => {
    const calls: string[] = [];
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'spy',
            configResolved: (resolved) => calls.push(`configResolved:${resolved.plugins.length}`),
            beforeExtract: async (context) => {
              await Promise.resolve();
              calls.push(`beforeExtract:${context.rawDocuments.length}`);
            },
            beforeEmit: (context) => calls.push(`beforeEmit:${context.options.check}`),
            afterEmit: (context) => calls.push(`afterEmit:${context.written.length > 0}`),
          },
        ],
      },
    );
    await generate(config);
    expect(calls).toEqual([
      'configResolved:1',
      'beforeExtract:0',
      'beforeEmit:false',
      'afterEmit:true',
    ]);
  });

  it('fails a project whose plugin needs the compiler IR, naming the plugin and the hook', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'broken',
            afterExtract: () => {
              throw new Error('kaboom');
            },
          },
        ],
      },
    );
    const result = await generate(config);
    expect(result.written).toEqual([]);
    expect(result.compiled).toEqual([]);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.message).toContain('broken');
    expect(diagnostic?.message).toContain('afterExtract');
    expect(diagnostic?.severity).toBe('error');
    // the hook never ran, so its own error is not what is reported: there is no
    // fallback compiler that could have run it
    expect(diagnostic?.message).not.toContain('kaboom');
    await expect(readdir(config.runtimeDir)).rejects.toThrow(Error);
    await expect(compileProject(config)).rejects.toThrow(CompileError);
  });

  it('fails the run when an async hook rejects, naming the hook', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          {
            name: 'rejects',
            beforeEmit: async () => {
              throw new Error('no disk');
            },
          },
        ],
      },
    );
    const result = await generate(config);
    expect(result.written).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2005');
    expect(result.diagnostics.find((entry) => entry.code === 'FLM2005')?.message).toContain(
      'beforeEmit',
    );
  });

  it('reports an afterEmit failure after the tree is on disk, and the next run repairs it', async () => {
    let fail = true;
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'broken:after',
            afterEmit: () => {
              if (fail) {
                throw new Error('too late');
              }
            },
          }),
        ],
      },
    );
    const first = await generate(config);
    const diagnostic = first.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.message).toContain('afterEmit');
    expect(diagnostic?.message).toContain('too late');
    // `afterEmit` observes a tree that is already written: the promise is "reported
    // once the write happened", not "nothing was written"
    expect(first.written.length).toBeGreaterThan(0);
    await expect(readFile(join(config.runtimeDir, 'manifest.json'), 'utf8')).resolves.not.toBe('');

    fail = false;
    const second = await generate(config);
    expect(second.diagnostics).toEqual([]);
    expect(second.written).toEqual([]);
  });

  it('fails a directory run with the config hook diagnostic and writes nothing', async () => {
    const fixture = await createFixtureProject({
      'server/schema.graphql': await readFixtureSchema(),
      'flamme.config.ts': [
        'export default {',
        "  schemaPath: './server/schema.graphql',",
        "  include: ['src/**/*.gql'],",
        "  plugins: [{ name: 'broken', config() { throw new Error('kaboom') } }],",
        '}',
        '',
      ].join('\n'),
      'src/Info.gql': 'query Info { species(id: 1) { id name } }',
    });
    projects.push(fixture);
    const result = await generate(fixture.root);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.message).toContain('broken');
    expect(diagnostic?.message).toContain('config');
    expect(result.written).toEqual([]);
    await expect(readdir(join(fixture.root, '.flamme'))).rejects.toThrow(Error);
  });
});

describe('an additive plugin needs no core change', () => {
  it('adds a generated file, replaces a built-in output and reads the compiler’s output in post', async () => {
    const contexts: PluginContext[] = [];
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:extra',
            beforeEmit: (context) => {
              context.emit.add(
                'custom/documents.ts',
                `export const count = ${context.documents.length}\n`,
              );
            },
          }),
          definePlugin({
            name: 'custom:post',
            enforce: 'post',
            beforeEmit: (context) => {
              contexts.push(context);
              context.emit.set('props.ts', '/** replaced by custom:post */\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);
    expect(await readFile(join(config.runtimeDir, 'custom/documents.ts'), 'utf8')).toBe(
      'export const count = 1\n',
    );
    expect(result.written).toContain('custom/documents.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).toContain(
      'export type Info',
    );
    expect(await readFile(join(config.runtimeDir, 'props.ts'), 'utf8')).toBe(
      '/** replaced by custom:post */\n',
    );
    const seen = contexts[0];
    expect(seen?.emit.has('manifest.json')).toBe(true);
    // the compiler's own tree is in the bag before `beforeEmit` runs, under the
    // artifact's own name
    expect(seen?.emit.get('artifacts/Info.ts')).toContain('Info');
    expect(seen?.emit.has('artifacts/Info.ts')).toBe(true);
  });

  it('deletes a built-in output an earlier run wrote', async () => {
    let remove = false;
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:delete',
            beforeEmit: (context) => {
              if (remove) {
                context.emit.delete('graphql/inputs.ts');
              }
            },
          }),
        ],
      },
    );
    // the first run keeps the built-in's file, so the second one has something to remove
    const first = await generate(config);
    expect(first.diagnostics).toEqual([]);
    expect(await readFile(join(config.runtimeDir, 'graphql/inputs.ts'), 'utf8')).not.toBe('');

    remove = true;
    const second = await generate(config);
    expect(second.diagnostics).toEqual([]);
    expect(second.written).not.toContain('graphql/inputs.ts');
    await expect(readFile(join(config.runtimeDir, 'graphql/inputs.ts'), 'utf8')).rejects.toThrow(
      Error,
    );
  });

  it('keeps an artifact module a plugin contributed', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:artifact',
            beforeEmit: (context) => {
              context.emit.add('artifacts/Custom.ts', 'export const custom = true\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);
    expect(result.written).toContain('artifacts/Custom.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Custom.ts'), 'utf8')).toBe(
      'export const custom = true\n',
    );
  });

  it('rolls back the files of a partial batch, and only those', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:batch',
            beforeEmit: (context) => {
              context.emit.add('custom/a.ts', 'export const a = 1\n');
              context.emit.add('custom/boom.ts', 'export const boom = 0\n');
            },
          }),
        ],
      },
    );
    // `custom/boom.ts` is a directory, so the rename onto it fails after `custom/a.ts`
    // has already been written.
    await mkdir(join(config.runtimeDir, 'custom/boom.ts'), { recursive: true });

    const result = await generate(config);
    expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2003');
    expect(result.written).toEqual([]);
    await expect(readFile(join(config.runtimeDir, 'custom/a.ts'), 'utf8')).rejects.toThrow(Error);
  });

  it('still runs every remaining plugin after one fails', async () => {
    const calls: string[] = [];
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'broken',
            beforeEmit: () => {
              calls.push('broken');
              throw new Error('kaboom');
            },
          }),
          definePlugin({
            name: 'after',
            beforeEmit: () => {
              calls.push('after');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    // the failure does not stop the next plugin's hook
    expect(calls).toEqual(['broken', 'after']);
    expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM2005');
    expect(result.written).toEqual([]);
  });

  it('re-serializes only the edited document on an incremental run', async () => {
    const config = await makeProject({
      'src/Other.gql': 'query Other { species(id: 2) { id name } }',
    });
    const cache: GenerateCache = {};
    const first = await generate(config, { cache });
    expect(first.written).toContain('artifacts/Info.ts');
    expect(first.written).toContain('artifacts/Other.ts');

    // one edit of one source: the incremental run rebuilds `Info` alone
    await writeFile(
      join(config.projectDir, 'src/Info.gql'),
      'query Info { species(id: 1) { id name pokedexNumber } }',
      'utf8',
    );
    const second = await generate(config, { files: ['src/Info.gql'], cache });
    expect(second.diagnostics).toEqual([]);
    expect(second.compiled).toEqual(['Info']);
    expect(second.written).toContain('artifacts/Info.ts');
    expect(second.written).not.toContain('artifacts/Other.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).toContain(
      'pokedexNumber',
    );
  });

  it('rejects an emit key that escapes the generated directory', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:escape',
            beforeEmit: (context) => {
              context.emit.add('../escaped.ts', 'nope\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.severity).toBe('error');
    expect(diagnostic?.message).toContain('custom:escape');
    expect(diagnostic?.message).toContain('../escaped.ts');
    expect(result.written).toEqual([]);
    await expect(readFile(join(config.projectDir, 'escaped.ts'), 'utf8')).rejects.toThrow(Error);
  });

  it('rejects an absolute emit key', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:absolute',
            beforeEmit: (context) => {
              context.emit.set('/tmp/flamme-escaped.ts', 'nope\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.message).toContain('custom:absolute');
    expect(diagnostic?.message).toContain('/tmp/flamme-escaped.ts');
    expect(result.written).toEqual([]);
  });

  it('accepts a nested emit key under the generated directory', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:nested',
            beforeEmit: (context) => {
              context.emit.add('custom/nested/file.ts', 'export const nested = true\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);
    expect(result.written).toContain('custom/nested/file.ts');
    expect(await readFile(join(config.runtimeDir, 'custom/nested/file.ts'), 'utf8')).toBe(
      'export const nested = true\n',
    );
  });

  it('turns a bag collision into a diagnostic that names the plugin', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:clash',
            beforeEmit: (context) => {
              context.emit.add('manifest.json', '{}\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    const diagnostic = result.diagnostics.find((entry) => entry.code === 'FLM2005');
    expect(diagnostic?.message).toContain('custom:clash');
    expect(result.written).toEqual([]);
  });

  it('writes nothing a plugin adds in check mode', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:extra',
            beforeEmit: (context) => {
              context.emit.add('custom/documents.ts', 'export const count = 1\n');
            },
          }),
        ],
      },
    );
    const checked = await generate(config, { check: true });
    expect(checked.written).toEqual([]);
    await expect(readdir(config.runtimeDir)).rejects.toThrow(Error);
  });

  it('normalises an emit key so the write and the stale sweep agree', async () => {
    const config = await makeProject(
      {},
      {
        plugins: [
          definePlugin({
            name: 'custom:spellings',
            beforeEmit: (context) => {
              context.emit.add('artifacts/./Dotted.ts', 'export const dotted = true\n');
              context.emit.add('artifacts//Doubled.ts', 'export const doubled = true\n');
              // A backslash is a separator before normalization, as documented in
              // apps/docs/content/plugins.md: the key is stored (and written) as a nested path.
              context.emit.add('custom\\Backslash.ts', 'export const backslash = true\n');
            },
          }),
        ],
      },
    );
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);
    // the bag stores the normalised key, which is what `written` reports and what the
    // stale sweep compares, so the file cannot be written and then swept away
    expect(result.written).toContain('artifacts/Dotted.ts');
    expect(result.written).toContain('artifacts/Doubled.ts');
    expect(result.written).not.toContain('artifacts/./Dotted.ts');
    expect(result.written).toContain('custom/Backslash.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Dotted.ts'), 'utf8')).toBe(
      'export const dotted = true\n',
    );
    expect(await readFile(join(config.runtimeDir, 'artifacts/Doubled.ts'), 'utf8')).toBe(
      'export const doubled = true\n',
    );
    expect(await readFile(join(config.runtimeDir, 'custom/Backslash.ts'), 'utf8')).toBe(
      'export const backslash = true\n',
    );
  });
});

describe('a tree a failed run damaged', () => {
  it('does not cache a document whose artifact a failed emit never wrote', async () => {
    // A plugin that reports an error while it fills the bag: compilation succeeds, the
    // cache is built, and `emitProject` returns before anything is written.
    let block = false;
    const config = await makeProject(
      { 'src/Other.gql': 'query Other { species(id: 2) { id name } }' },
      {
        plugins: [
          definePlugin({
            name: 'custom:blocked',
            beforeEmit: (context) => {
              if (block) {
                context.report(
                  createDiagnostic({
                    code: 'FLM1001',
                    severity: 'error',
                    message: 'the emit is blocked',
                    location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
                  }),
                );
              }
            },
          }),
        ],
      },
    );
    const cache: GenerateCache = {};
    const first = await generate(config, { cache });
    expect(first.diagnostics).toEqual([]);
    const original = await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8');

    await writeFile(
      join(config.projectDir, 'src/Info.gql'),
      'query Info { species(id: 1) { id name pokedexNumber } }',
      'utf8',
    );
    block = true;
    const second = await generate(config, { files: ['src/Info.gql'], cache });
    expect(second.compiled).toEqual(['Info']);
    expect(second.diagnostics.map((entry) => entry.code)).toEqual(['FLM1001']);
    expect(second.written).toEqual([]);
    // the previous tree is untouched
    expect(await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).toBe(original);

    // The run that never wrote may not leave the cache claiming the edited document
    // current: without a rebuild the artifact would stay stale until the next edit.
    block = false;
    const third = await generate(config, { files: [], cache });
    expect(third.diagnostics).toEqual([]);
    expect(third.written).toContain('artifacts/Info.ts');
    const artifact = await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8');
    expect(artifact).toContain('pokedexNumber');
    const manifest: {
      readonly documents: readonly { readonly name: string; readonly hash: string }[];
    } = JSON.parse(await readFile(join(config.runtimeDir, 'manifest.json'), 'utf8'));
    expect(manifest.documents.find((entry) => entry.name === 'Info')?.hash).toBe(
      third.artifacts.find((entry) => entry.name === 'Info')?.hash,
    );
  });

  it('rebuilds a document whose own write failed and left the old bytes in place', async () => {
    const config = await makeProject(
      { 'src/Other.gql': 'query Other { species(id: 2) { id name } }' },
      {},
    );
    const cache: GenerateCache = {};
    const first = await generate(config, { cache });
    expect(first.written).toContain('artifacts/Info.ts');
    const original = await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8');

    await writeFile(
      join(config.projectDir, 'src/Info.gql'),
      'query Info { species(id: 1) { id name pokedexNumber } }',
      'utf8',
    );
    // A read-only `artifacts/`: the module writes fail before the rename, so every
    // artifact keeps the bytes it already had, and the run rolls back the aggregate
    // files it did manage to write.
    const artifacts = join(config.runtimeDir, 'artifacts');
    await chmod(artifacts, 0o555);
    let second: CodegenResult;
    try {
      second = await generate(config, { files: ['src/Info.gql'], cache });
    } finally {
      await chmod(artifacts, 0o755);
    }
    expect(second.diagnostics.map((entry) => entry.code)).toContain('FLM2003');
    expect(second.written).toEqual([]);
    // The premise of the finding: the module still carries the old bytes, so the
    // missing-module repair cannot see it.
    expect(await readFile(join(artifacts, 'Info.ts'), 'utf8')).toBe(original);

    // The failed run may not cache the document: without a rebuild the next run would
    // rewrite the manifest from the cache and leave the module stale forever.
    const third = await generate(config, { files: [], cache });
    expect(third.diagnostics).toEqual([]);
    expect(third.compiled).toEqual(['Info']);
    expect(third.written).toContain('artifacts/Info.ts');
    expect(await readFile(join(artifacts, 'Info.ts'), 'utf8')).toContain('pokedexNumber');
    const manifest: {
      readonly documents: readonly { readonly name: string; readonly hash: string }[];
    } = JSON.parse(await readFile(join(config.runtimeDir, 'manifest.json'), 'utf8'));
    expect(manifest.documents.find((entry) => entry.name === 'Info')?.hash).toBe(
      third.artifacts.find((entry) => entry.name === 'Info')?.hash,
    );
  });

  it('re-puts an artifact a rollback removed on the next incremental run', async () => {
    const config = await makeProject(
      { 'src/Other.gql': 'query Other { species(id: 2) { id name } }' },
      {},
    );
    const cache: GenerateCache = {};
    const first = await generate(config, { cache });
    expect(first.written).toContain('artifacts/Info.ts');
    expect(first.written).toContain('artifacts/Other.ts');

    // One edit, and a later file of the batch is blocked, so the run fails after
    // `artifacts/Info.ts` landed; the rollback takes it away again.
    await writeFile(
      join(config.projectDir, 'src/Info.gql'),
      'query Info { species(id: 1) { id name pokedexNumber } }',
      'utf8',
    );
    await rm(join(config.runtimeDir, 'manifest.json'), { force: true });
    await mkdir(join(config.runtimeDir, 'manifest.json'), { recursive: true });
    const second = await generate(config, { files: ['src/Info.gql'], cache });
    expect(second.diagnostics.map((entry) => entry.code)).toContain('FLM2003');
    expect(second.written).toEqual([]);
    await expect(readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).rejects.toThrow(
      Error,
    );

    // The failed run may not advance the cache: `Info` is rebuilt, not re-used, so
    // the artifact that the rollback took away is rewritten from the source.
    await rm(join(config.runtimeDir, 'manifest.json'), { recursive: true, force: true });
    const third = await generate(config, { files: [], cache });
    expect(third.diagnostics).toEqual([]);
    expect(third.compiled).toEqual(['Info']);
    expect(third.written).toContain('artifacts/Info.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Info.ts'), 'utf8')).toContain(
      'pokedexNumber',
    );
  });

  it('re-puts an artifact an emit.delete tombstoned on the next incremental run', async () => {
    let remove = false;
    const config = await makeProject(
      { 'src/Other.gql': 'query Other { species(id: 2) { id name } }' },
      {
        plugins: [
          definePlugin({
            name: 'custom:drop',
            beforeEmit: (context) => {
              if (remove) {
                context.emit.delete('artifacts/Other.ts');
              }
            },
          }),
        ],
      },
    );
    const cache: GenerateCache = {};
    await generate(config, { cache });
    expect(await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8')).not.toBe('');

    remove = true;
    const second = await generate(config, { files: [], cache });
    expect(second.diagnostics).toEqual([]);
    await expect(readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8')).rejects.toThrow(
      Error,
    );

    // the delete was for that run only: the next run puts the artifact back
    remove = false;
    const third = await generate(config, { files: [], cache });
    expect(third.diagnostics).toEqual([]);
    expect(third.compiled).toEqual([]);
    expect(third.written).toContain('artifacts/Other.ts');
    expect(await readFile(join(config.runtimeDir, 'artifacts/Other.ts'), 'utf8')).not.toBe('');
  });
});
