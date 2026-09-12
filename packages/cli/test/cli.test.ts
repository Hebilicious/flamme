import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { generate, loadConfig } from '@houdini-vue/core';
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

/** Every recorded line of both streams, joined for whole-output assertions. */
function allText(project: CliFixture): string {
  return [...project.out, ...project.err].join('\n');
}

describe('generate', () => {
  it('writes the tree and prints one project-relative file per line', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(project.out).toContain('.houdini-vue/artifacts/Info.ts');
    expect(project.out).toContain('.houdini-vue/manifest.json');
    expect(project.out).toContain('.houdini-vue/schema.graphql');
    const written = await project.tree('.houdini-vue');
    expect(project.out).toEqual(written);
  });

  it('prints nothing on a no-op run, and --force rewrites every file', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    const artifact = join(project.root, '.houdini-vue/artifacts/Info.ts');
    const before = await stat(artifact);

    project.clear();
    expect(await run(['generate'], project.io)).toBe(0);
    expect(project.out).toEqual([]);

    project.clear();
    expect(await run(['generate', '--force'], project.io)).toBe(0);
    expect(project.out).toContain('.houdini-vue/artifacts/Info.ts');
    expect((await stat(artifact)).ino).not.toBe(before.ino);
  });

  it('--silent writes the tree but prints nothing', async () => {
    const project = await fixture();
    expect(await run(['generate', '--silent'], project.io)).toBe(0);
    expect(project.out).toEqual([]);
    expect(project.err).toEqual([]);
    expect(await project.exists('.houdini-vue/artifacts/Info.ts')).toBe(true);
  });

  it('produces exactly the tree core produces for the same config', async () => {
    const cli = await fixture();
    const direct = await fixture();

    expect(await run(['generate'], cli.io)).toBe(0);
    const config = await loadConfig(direct.root);
    const result = await generate(config);
    expect(result.diagnostics).toEqual([]);

    const names = await cli.tree('.houdini-vue');
    expect(names).toEqual(await direct.tree('.houdini-vue'));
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
  it('reports a clean project, writes nothing and exits 0', async () => {
    const project = await fixture();
    expect(await run(['check'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(await project.exists('.houdini-vue')).toBe(false);
  });

  it('prints warnings in file:line:col  HVxxxx  message form and still exits 0', async () => {
    const project = await fixture({
      'src/warn.ts': 'export const doc = graphql`query Warn { species(id: 1) { id } }`;\n',
    });
    expect(await run(['check'], project.io)).toBe(0);
    expect(project.err).toEqual([]);
    expect(project.out.some((line) => /^src\/warn\.ts:\d+:\d+ {2}HV1011 {2}\S/.test(line))).toBe(
      true,
    );
    expect(await project.exists('.houdini-vue')).toBe(false);
  });

  it('sorts diagnostics by file, line and column, and exits 1', async () => {
    const project = await fixture({
      'src/b.gql': 'query Second { species(id: 2) { nope } }\n',
      'src/a.gql': 'query First { species(id: 1) { nope } }\n',
    });
    expect(await run(['check'], project.io)).toBe(1);
    expect(project.err).toEqual([]);
    const lines = project.out.filter((line) => /^src\/.*:\d+:\d+ {2}HV\d+ {2}/.test(line));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.every((line) => /^[^:]+:\d+:\d+ {2}HV\d{4} {2}\S/.test(line))).toBe(true);
    const prefixes = lines.map((line) => line.split('  ')[0] ?? '');
    expect(prefixes).toEqual([...prefixes].toSorted());
    expect(prefixes[0]).toMatch(/^src\/a\.gql:/);
    expect(await project.exists('.houdini-vue')).toBe(false);
  });

  it('writes nothing on a dirty tree, where generate would rewrite files', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    const before = await project.snapshot('.houdini-vue');
    expect(Object.keys(before).length).toBeGreaterThan(0);

    // A source change that a `generate` would turn into a different tree.
    await project.write('src/Info.gql', 'query Info { species(id: 1) { id } }\n');
    project.clear();

    expect(await run(['check'], project.io)).toBe(0);
    expect(await project.snapshot('.houdini-vue')).toEqual(before);
    expect(await project.exists('.houdini-vue')).toBe(true);
  });

  it('accepts an explicit --config path', async () => {
    const project = await fixture({
      'houdini-vue.config.ts': null,
      'graphql.config.ts': `export default { schemaPath: './server/schema.graphql' };\n`,
    });
    expect(await run(['check', '--config', 'graphql.config.ts'], project.io)).toBe(0);
    expect(
      await run(['check', '--config', join(project.root, 'graphql.config.ts')], project.io),
    ).toBe(0);
  });
});

describe('exit codes', () => {
  it('exits 1 on compile errors, printing diagnostics and one summary line', async () => {
    const project = await fixture({ 'src/Broken.gql': 'query Broken { nope }\n' });
    expect(await run(['generate'], project.io)).toBe(1);
    expect(allText(project)).toMatch(/HV1007/);
    expect(project.err.filter((line) => line.startsWith('houdini-vue:'))).toHaveLength(1);
    expect(project.out.filter((line) => line.startsWith('houdini-vue:'))).toHaveLength(0);
    expect(hasStack([...project.out, ...project.err])).toBe(false);
    expect(await project.exists('.houdini-vue')).toBe(false);
  });

  it('exits 2 for a project with no config file, without a stack trace', async () => {
    const project = await fixture({ 'houdini-vue.config.ts': null });
    expect(await run(['generate'], project.io)).toBe(2);
    expect(project.err).toHaveLength(1);
    expect(project.err[0]).toMatch(/^houdini-vue: HV2001: /);
    expect(project.out).toEqual([]);
    expect(hasStack(project.err)).toBe(false);
  });

  it('exits 2 for an explicit --config that does not exist', async () => {
    const project = await fixture();
    expect(await run(['generate', '--config', 'nope.ts'], project.io)).toBe(2);
    expect(project.err.join('\n')).toContain('HV2001');
    expect(project.err.join('\n')).toContain('nope.ts');
    expect(hasStack(project.err)).toBe(false);
  });

  it('exits 2 for an invalid config option', async () => {
    const project = await fixture({
      'houdini-vue.config.ts': `export default { schemaPath: './server/schema.graphql', include: 'src' };\n`,
    });
    expect(await run(['check'], project.io)).toBe(2);
    expect(project.err.join('\n')).toMatch(/HV2001/);
  });

  it('exits 2 for a bad flag, printing usage on stderr', async () => {
    const project = await fixture();
    expect(await run(['generate', '--nope'], project.io)).toBe(2);
    expect(project.err.some((line) => line.includes('--nope'))).toBe(true);
    expect(project.err.some((line) => line.includes('Usage:'))).toBe(true);
    expect(project.out).toEqual([]);
    expect(hasStack(project.err)).toBe(false);
  });

  it('refuses to --force a runtimeDir outside the project', async () => {
    const project = await fixture({
      'houdini-vue.config.ts': `export default { schemaPath: './server/schema.graphql', runtimeDir: '../generated' };\n`,
    });
    expect(await run(['generate', '--force'], project.io)).toBe(2);
    expect(project.err.join('\n')).toMatch(/HV2001.*runtimeDir/);
  });

  it('exits 2 for an unknown command', async () => {
    const project = await fixture();
    expect(await run(['frobnicate'], project.io)).toBe(2);
    expect(project.err.some((line) => line.includes('frobnicate'))).toBe(true);
    expect(project.err.some((line) => line.includes('Usage:'))).toBe(true);
  });

  it('exits 3 when the schema cannot be loaded', async () => {
    const project = await fixture({
      'houdini-vue.config.ts': `export default { schemaPath: './server/missing.graphql' };\n`,
    });
    expect(await run(['generate'], project.io)).toBe(3);
    expect(allText(project)).toContain('HV2002');
    expect(project.err.filter((line) => line.startsWith('houdini-vue:'))).toHaveLength(1);
    expect(hasStack(project.err)).toBe(false);

    project.clear();
    expect(await run(['check'], project.io)).toBe(3);
    expect(allText(project)).toContain('HV2002');
    expect(project.out.filter((line) => /HV2002/.test(line))).toHaveLength(1);
  });

  it('exits 4 for an internal error, where a stack is allowed', async () => {
    const project = await fixture({
      'houdini-vue.config.ts': `export default {
  schemaPath: './server/schema.graphql',
  plugins: [{ name: 'boom', schema() { throw new Error('plugin exploded'); } }],
};
`,
    });
    expect(await run(['generate'], project.io)).toBe(4);
    const text = project.err.join('\n');
    expect(text).toContain('houdini-vue: internal error');
    expect(text).toContain('plugin exploded');
    expect(text).toMatch(/^\s+at /m);
  });
});

describe('help and version', () => {
  it('prints usage for --help and exits 0', async () => {
    const project = await fixture();
    expect(await run(['--help'], project.io)).toBe(0);
    const text = project.out.join('\n');
    expect(text).toContain('houdini-vue generate');
    expect(text).toContain('houdini-vue check');
    expect(text).toContain('houdini-vue init');
    expect(text).toContain('--dry-run');
    expect(project.err).toEqual([]);
  });

  it('prints command help for generate --help', async () => {
    const project = await fixture();
    expect(await run(['generate', '--help'], project.io)).toBe(0);
    const text = project.out.join('\n');
    expect(text).toContain('--watch');
    expect(text).not.toContain('--dry-run');
  });

  it('prints a version for --version and exits 0', async () => {
    const project = await fixture();
    expect(await run(['--version'], project.io)).toBe(0);
    expect(project.out).toHaveLength(1);
    expect(project.out[0]).toMatch(/^\d+\.\d+\.\d+/);
  });
});
