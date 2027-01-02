import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { generate, loadConfig } from '@flamme-graphql/core';
import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture, type FixtureOverrides } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: FixtureOverrides = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/** True when any recorded line looks like a JavaScript stack trace. */
function hasStack(lines: readonly string[]): boolean {
  return lines.some((line) => /^\s+at \S+ \(/.test(line) || /^\w*Error: .+\n\s+at /m.test(line));
}

/** Parses the single JSON payload on stdout. */
function parseOut(project: CliFixture): Record<string, unknown> {
  expect(project.out).toHaveLength(1);
  return JSON.parse(project.out[0] ?? '{}');
}

describe('generate', () => {
  it('writes the tree and prints JSON with written files by default', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const payload = parseOut(project);
    expect(payload['diagnostics']).toEqual([]);
    const written = await project.tree('.flamme');
    expect(payload['written']).toEqual(written);
  });

  it('prints one project-relative file per line with --human', async () => {
    const project = await fixture();
    expect(await run(['generate', '--human'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    const lines = project.out.join('\n').split('\n');
    expect(lines).toEqual(await project.tree('.flamme'));
  });

  it('returns empty written array on a no-op run, and --force rewrites every file', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    const artifact = join(project.root, '.flamme/artifacts/Info.ts');
    const generated = await readFile(artifact, 'utf8');

    project.clear();
    expect(await run(['generate'], project.io)).toBe(0);
    expect(parseOut(project)['written']).toEqual([]);

    await writeFile(artifact, '// damaged\n', 'utf8');
    project.clear();
    expect(await run(['generate', '--force'], project.io)).toBe(0);
    expect(parseOut(project)['written']).toContain('.flamme/artifacts/Info.ts');
    expect(await readFile(artifact, 'utf8')).toBe(generated);
  });

  it('emits declaration files with generate --declarations in JSON and --human modes', async () => {
    const project = await fixture();
    expect(await run(['generate', '--declarations'], project.io)).toBe(0);
    const payload = parseOut(project);
    expect(payload['declarations']).toBe(true);
    expect(Array.isArray(payload['written'])).toBe(true);

    project.clear();
    expect(await run(['generate', '--declarations', '--human'], project.io)).toBe(0);
    expect(project.out.join('\n')).toMatch(/emitted \d+ declaration file\(s\)\./);
  });

  it('produces exactly the tree core produces for the same config', async () => {
    const cli = await fixture();
    const direct = await fixture();

    expect(await run(['generate'], cli.io)).toBe(0);
    const config = await loadConfig(direct.root);
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);

    const names = await cli.tree('.flamme');
    expect(names).toEqual(await direct.tree('.flamme'));
    const contents = await Promise.all(
      names.map(async (name) => {
        const [fromCli, fromCore] = await Promise.all([cli.read(name), direct.read(name)]);
        return { name, fromCli, fromCore };
      }),
    );
    for (const { name, fromCli, fromCore } of contents) {
      expect(`${name}: ${fromCli}`).toBe(`${name}: ${fromCore}`);
    }
  });
});

describe('check', () => {
  it('reports a clean project as JSON by default, writes nothing, and exits 0', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(parseOut(project)).toEqual({ ok: true, documents: 1, diagnostics: [] });
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('prints warnings in file:line:col  severity  FLMxxxx  message form under --human and exits 0', async () => {
    const project = await fixture({
      'src/warn.ts': 'export const doc = graphql`query Warn { species(id: 1) { id } }`;\n',
    });
    expect(await run(['check', '--human'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(
      project.out
        .join('\n')
        .split('\n')
        .some((line) => /^src\/warn\.ts:\d+:\d+ {2}warning {2}FLM1068 {2}\S/.test(line)),
    ).toBe(true);
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('sorts diagnostics by file, line and column, and exits 1 with a negative verdict', async () => {
    const project = await fixture({
      'src/b.gql': 'query Second { species(id: 2) { nope } }\n',
      'src/a.gql': 'query First { species(id: 1) { nope } }\n',
    });
    expect(await run(['check', '--human'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    const lines = project.out
      .join('\n')
      .split('\n')
      .filter((line) => /^src\/.*:\d+:\d+ {2}(?:error|warning) {2}FLM\d+ {2}/.test(line));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(
      lines.every((line) => /^[^:]+:\d+:\d+ {2}(?:error|warning) {2}FLM\d{4} {2}\S/.test(line)),
    ).toBe(true);
    const prefixes = lines.map((line) => line.split('  ')[0] ?? '');
    expect(prefixes).toEqual([...prefixes].toSorted());
    expect(prefixes[0]).toMatch(/^src\/a\.gql:/);
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('writes nothing on a dirty tree, where generate would rewrite files', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    const before = await project.snapshot('.flamme');
    expect(Object.keys(before).length).toBeGreaterThan(0);

    await project.write('src/Info.gql', 'query Info { species(id: 1) { id } }\n');
    project.clear();

    expect(await run(['check'], project.io)).toBe(0);
    expect(await project.snapshot('.flamme')).toEqual(before);
    expect(await project.exists('.flamme')).toBe(true);
  });

  it('accepts an explicit --config path', async () => {
    const project = await fixture({
      'flamme.config.ts': null,
      'graphql.config.ts': `export default { schemaPath: './server/schema.graphql' };\n`,
    });
    expect(await run(['check', '--config', 'graphql.config.ts'], project.io)).toBe(0);
    expect(
      await run(['check', '--config', join(project.root, 'graphql.config.ts')], project.io),
    ).toBe(0);
  });

  it('prints diagnostic hints under --human when present, including FLM1083', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', cacheMode: 'document' };\n`,
      'src/Card.gql': 'fragment Card on Species { id name }\n',
      'src/Info.gql': 'query Info { species(id: 1) { ...Card } }\n',
    });
    expect(await run(['check'], project.io)).toBe(1);
    const jsonReport = parseOut(project);
    const diagnostics = Array.isArray(jsonReport['diagnostics']) ? jsonReport['diagnostics'] : [];
    const flm1083 = diagnostics.find(
      (entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && Reflect.get(entry, 'code') === 'FLM1083',
    );
    const expectedHint = flm1083 === undefined ? undefined : Reflect.get(flm1083, 'hint');
    if (typeof expectedHint !== 'string' || expectedHint.length === 0) {
      throw new Error('Expected FLM1083 diagnostic to include a non-empty hint');
    }

    project.clear();
    expect(await run(['check', '--human'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    const rendered = project.out.join('\n');
    expect(rendered).toMatch(/^src\/Card\.gql:\d+:\d+ {2}error {2}FLM1083 {2}/m);
    expect(rendered).toContain(`  hint: ${expectedHint}`);

    const noHint = await fixture({
      'src/Broken.gql': 'query Broken { species(id: 1) { nope } }\n',
    });
    expect(await run(['check', '--human'], noHint.io)).toBe(1);
    expect(noHint.out.join('\n')).not.toContain('  hint:');
  });
});

describe('AcidCat exit codes and failures', () => {
  it('exits 1 with CompileFailed JSON on compile errors', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { nope }\n' });
    expect(await run(['generate'], project.io)).toBe(1);
    const failure = parseOut(project);
    expect(failure['_tag']).toBe('CompileFailed');
    expect(JSON.stringify(failure['diagnostics'])).toContain('FLM1007');
    expect(project.err).toEqual([]);
    expect(hasStack([...project.out, ...project.err])).toBe(false);
    expect(await project.exists('.flamme')).toBe(false);
  });

  it('exits 1 with ConfigError JSON for a project with no config file', async () => {
    const project = await fixture({ 'flamme.config.ts': null });
    expect(await run(['generate'], project.io)).toBe(1);
    expect(parseOut(project)).toMatchObject({ _tag: 'ConfigError', code: 'FLM2001' });
    expect(project.err).toEqual([]);
    expect(hasStack(project.out)).toBe(false);
  });

  it('exits 1 with ConfigError for an explicit --config that does not exist', async () => {
    const project = await fixture();
    expect(await run(['generate', '--config', 'nope.ts'], project.io)).toBe(1);
    expect(parseOut(project)).toMatchObject({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: expect.stringContaining('nope.ts'),
    });
    expect(hasStack([...project.out, ...project.err])).toBe(false);
  });

  it('exits 1 with ConfigError for an invalid config option', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', include: 'src' };\n`,
    });
    expect(await run(['check'], project.io)).toBe(1);
    expect(parseOut(project)).toMatchObject({ _tag: 'ConfigError', code: 'FLM2001' });
  });

  it('exits 3 on stderr for an unknown flag', async () => {
    const project = await fixture();
    expect(await run(['generate', '--nope'], project.io)).toBe(3);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('--nope');
  });

  it('refuses to --force a runtimeDir outside the project', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/schema.graphql', runtimeDir: '../generated' };\n`,
    });
    expect(await run(['generate', '--force'], project.io)).toBe(1);
    expect(parseOut(project)).toMatchObject({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: expect.stringContaining('runtimeDir'),
    });
  });

  it('exits 2 on stderr for an unknown command', async () => {
    const project = await fixture();
    expect(await run(['frobnicate'], project.io)).toBe(2);
    expect(project.out).toEqual([]);
    expect(project.err.join('\n')).toContain('frobnicate');
  });

  it('exits 1 with FLM2002 when the schema cannot be loaded', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['generate'], project.io)).toBe(1);
    expect(parseOut(project)).toMatchObject({ _tag: 'SchemaError', code: 'FLM2002' });
    expect(hasStack([...project.out, ...project.err])).toBe(false);

    project.clear();
    expect(await run(['check'], project.io)).toBe(1);
    const report = parseOut(project);
    expect(report['ok']).toBe(false);
    expect(JSON.stringify(report['diagnostics'])).toContain('FLM2002');
  });

  it('reports a plugin that throws as an FLM2005 diagnostic and exits 1', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default {
  schemaPath: './server/schema.graphql',
  plugins: [{ name: 'boom', beforeEmit() { throw new Error('plugin exploded'); } }],
};
`,
    });
    expect(await run(['generate'], project.io)).toBe(1);
    const failure = parseOut(project);
    expect(failure['_tag']).toBe('CompileFailed');
    const text = JSON.stringify(failure);
    expect(text).toContain('FLM2005');
    expect(text).toContain('plugin exploded');
    expect(text).toContain('boom');
    expect(hasStack([...project.out, ...project.err])).toBe(false);
    expect(await project.exists('.flamme')).toBe(false);
  });
});

describe('help and version', () => {
  it('prints usage for --help and exits 0', async () => {
    const project = await fixture();
    expect(await run(['--help'], project.io)).toBe(0);
    const text = project.out.join('\n');
    expect(text).toContain('generate');
    expect(text).toContain('check');
    expect(text).toContain('explain');
    expect(text).toContain('refs');
    expect(text).toContain('init');
    expect(text).toContain('lsp');
    expect(text).toContain('mcp');
    expect(project.err).toEqual([]);
  });

  it('prints command help for generate --help without --dry-run', async () => {
    const project = await fixture();
    expect(await run(['generate', '--help'], project.io)).toBe(0);
    const text = project.out.join('\n');
    expect(text).toContain('--force');
    expect(text).toContain('--persisted');
    expect(text).toContain('--declarations');
    expect(text).not.toContain('--dry-run');
  });

  it('formats ConfigError and SchemaError cleanly under --human', async () => {
    const missingConfig = await fixture({ 'flamme.config.ts': null });
    expect(await run(['check', '--human'], missingConfig.io)).toBe(1);
    expect(missingConfig.out.join('\n')).toMatch(/^flamme: FLM2001: /);

    const missingSchema = await fixture({
      'flamme.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['generate', '--human'], missingSchema.io)).toBe(1);
    expect(missingSchema.out.join('\n')).toMatch(/^flamme: FLM2002: /);
  });

  it('prints a version for --version and exits 0', async () => {
    const project = await fixture();
    expect(await run(['--version'], project.io)).toBe(0);
    expect(project.out).toHaveLength(1);
    expect(project.out[0]).toMatch(/^\d+\.\d+\.\d+/);
  });
});
