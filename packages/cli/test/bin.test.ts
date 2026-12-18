import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { runBin } from '../src/bin-main.js';
import { tryFastGenerate } from '../src/fast-generate.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const distBin = join(packageRoot, 'dist', 'bin', 'bin.js');

const fixtures: CliFixture[] = [];

async function fixture(): Promise<CliFixture> {
  const created = await createFixture();
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

describe('bin', () => {
  it('is a shebang shim that defers to runBin behind a main-module guard', async () => {
    const source = await readFile(new URL('../src/bin.ts', import.meta.url), 'utf8');
    expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(source).toContain('runBin(process.argv.slice(2))');
    expect(source).toContain('process.exitCode');
    expect(source).toContain('__filename');
  });

  it('imports without running the CLI', async () => {
    const shim: unknown = await import('../src/bin.js');
    expect(shim).toBeDefined();
  });

  it('is published as the single flamme executable', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect(Reflect.get(Object(manifest), 'bin')).toEqual({ flamme: './dist/bin/bin.js' });
  });

  it.skipIf(!existsSync(distBin))(
    'runs the built executable and propagates its exit code',
    async () => {
      const { stdout } = await execFileAsync(process.execPath, [distBin, '--version'], {
        cwd: packageRoot,
      });
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
      await expect(
        execFileAsync(process.execPath, [distBin, 'frobnicate'], { cwd: packageRoot }),
      ).rejects.toMatchObject({ code: 2 });
    },
  );
});

describe('runBin', () => {
  it('returns the exit code and prints its message on failure', async () => {
    const project = await fixture();
    expect(await runBin(['frobnicate'], project.io)).toBe(2);
    expect(project.err.at(-1)).toBe('flamme: config or usage error');
  });

  it('prints nothing extra on success', async () => {
    const project = await fixture();
    expect(await runBin(['--version'], project.io)).toBe(0);
    expect(project.out).toHaveLength(1);
    expect(project.err).toEqual([]);
  });
});

describe('thin JSON generate path', () => {
  it('handles clean declarative JSON configs in-process and defers edge cases to runBin', async () => {
    const project = await fixture();
    const reference = await fixture();
    const config = JSON.stringify({
      schemaPath: './server/schema.graphql',
      include: ['src/**/*.gql'],
    });
    await project.write('flamme.config.json', config);
    await reference.write('flamme.config.json', config);

    let captured = '';
    expect(
      tryFastGenerate(['generate', '--config=flamme.config.json'], {
        cwd: project.root,
        writeStdout: (text) => {
          captured += text;
        },
      }),
    ).toBe(0);
    expect(await runBin(['generate', '--config', 'flamme.config.json'], reference.io)).toBe(0);
    expect(await project.snapshot('.flamme')).toEqual(await reference.snapshot('.flamme'));
    expect(captured.trim().split('\n')).toEqual(reference.out);

    expect(
      tryFastGenerate(['generate', '--config', 'flamme.config.json'], { cwd: project.root }),
    ).toBeUndefined();

    const silentProject = await fixture();
    await silentProject.write('flamme.config.json', config);
    let silentOut = '';
    expect(
      tryFastGenerate(['generate', '--silent', '--config', 'flamme.config.json'], {
        cwd: silentProject.root,
        writeStdout: (text) => {
          silentOut += text;
        },
      }),
    ).toBe(0);
    expect(silentOut).toBe('');

    const pagesProject = await fixture();
    await pagesProject.write('flamme.config.json', config);
    await pagesProject.write('src/pages/+page.gql', 'query Page { species(id: 1) { id } }');
    expect(
      tryFastGenerate(['generate', '--config', 'flamme.config.json'], { cwd: pagesProject.root }),
    ).toBeUndefined();

    const invalidConfigFixture = await fixture();
    await invalidConfigFixture.write(
      'overlap-include.json',
      JSON.stringify({ schemaPath: './server/schema.graphql', include: ['**/*.gql'] }),
    );
    await invalidConfigFixture.write(
      'null-inline.json',
      JSON.stringify({
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        inlineLeafFragments: null,
      }),
    );
    expect(
      tryFastGenerate(['generate', '--config', 'overlap-include.json'], {
        cwd: invalidConfigFixture.root,
      }),
    ).toBeUndefined();
    expect(
      tryFastGenerate(['generate', '--config', 'null-inline.json'], {
        cwd: invalidConfigFixture.root,
      }),
    ).toBeUndefined();
    expect(
      await runBin(['generate', '--config', 'overlap-include.json'], invalidConfigFixture.io),
    ).toBe(2);
    expect(
      await runBin(['generate', '--config', 'null-inline.json'], invalidConfigFixture.io),
    ).toBe(2);

    const fallbackCases = await fixture();
    await fallbackCases.write('bad.json', '{');
    await fallbackCases.write(
      'extra.json',
      JSON.stringify({
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
        runtimeDir: '.out',
      }),
    );
    await fallbackCases.write(
      'bad-include.json',
      JSON.stringify({ schemaPath: './server/schema.graphql', include: ['../escape.gql'] }),
    );
    await fallbackCases.write(
      'missing-schema.json',
      JSON.stringify({ schemaPath: './missing.graphql', include: ['src/**/*.gql'] }),
    );
    await fallbackCases.write(
      'introspection.json',
      JSON.stringify({ schemaPath: './schema.json', include: ['src/**/*.gql'] }),
    );
    await fallbackCases.write('schema.json', '{"__schema":{}}');
    await fallbackCases.write(
      'broken.json',
      JSON.stringify({ schemaPath: './server/schema.graphql', include: ['src/Broken.gql'] }),
    );
    await fallbackCases.write('src/Broken.gql', 'query Broken { missing }');

    for (const argv of [
      ['check', '--config', 'flamme.config.json'],
      ['generate', '--watch', '--config', 'flamme.config.json'],
      ['generate', '--config'],
      ['generate', '--config='],
      ['generate', '--config', 'flamme.config.ts'],
      ['generate', '--config', 'missing.json'],
      ['generate', '--config', 'bad.json'],
      ['generate', '--config', 'extra.json'],
      ['generate', '--config', 'bad-include.json'],
      ['generate', '--config', 'missing-schema.json'],
      ['generate', '--config', 'introspection.json'],
      ['generate', '--config', 'broken.json'],
    ]) {
      expect(tryFastGenerate(argv, { cwd: fallbackCases.root })).toBeUndefined();
    }
  });

  it.skipIf(!existsSync(distBin))(
    'emits the exact same tree and output through dist/bin/bin.js and falls back for edits, errors, and missing schemas',
    async () => {
      const project = await fixture();
      const reference = await fixture();
      const config = JSON.stringify({
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
      });
      await project.write('flamme.config.json', config);
      await reference.write('flamme.config.json', config);

      const fastRun = await execFileAsync(
        process.execPath,
        [distBin, 'generate', '--config', 'flamme.config.json'],
        { cwd: project.root },
      );
      expect(await runBin(['generate', '--config', 'flamme.config.json'], reference.io)).toBe(0);

      expect(await project.snapshot('.flamme')).toEqual(await reference.snapshot('.flamme'));
      expect(fastRun.stdout.trim().split('\n')).toEqual(reference.out);

      await project.write('src/Info.gql', 'query Info { species(id: 1) { id } }');
      await execFileAsync(
        process.execPath,
        [distBin, 'generate', '--config', 'flamme.config.json'],
        { cwd: project.root },
      );
      const updated = await project.snapshot('.flamme');
      expect(updated).not.toEqual(await reference.snapshot('.flamme'));

      await project.write('src/Info.gql', 'query Info { missing }');
      await expect(
        execFileAsync(process.execPath, [distBin, 'generate', '--config', 'flamme.config.json'], {
          cwd: project.root,
        }),
      ).rejects.toMatchObject({ code: 1 });
      expect(await project.snapshot('.flamme')).toEqual(updated);

      const broken = await fixture();
      await broken.write(
        'flamme.config.json',
        JSON.stringify({
          schemaPath: './missing.graphql',
          include: ['src/**/*.gql'],
        }),
      );
      await expect(
        execFileAsync(process.execPath, [distBin, 'generate', '--config', 'flamme.config.json'], {
          cwd: broken.root,
        }),
      ).rejects.toMatchObject({
        code: 3,
        stderr: expect.stringContaining('FLM2002'),
      });
    },
  );

  it.skipIf(!existsSync(distBin))(
    'does not eagerly load graphql, oxc-parser, or @vue/compiler-sfc on generate or check',
    async () => {
      const project = await fixture();
      await project.write(
        'flamme.config.json',
        JSON.stringify({
          schemaPath: './server/schema.graphql',
          include: ['src/**/*.gql'],
        }),
      );
      const probe = `
        import { createRequire } from 'node:module';
        import { runBin } from ${JSON.stringify(new URL('../dist/bin-main.js', import.meta.url).href)};
        const req = createRequire(import.meta.url);
        const code = await runBin(['generate', '--config', 'flamme.config.json']);
        const checkCode = await runBin(['check', '--config', 'flamme.config.json']);
        const loaded = Object.keys(req.cache);
        const heavy = loaded.filter((id) =>
          id.includes('/graphql/') || id.includes('/oxc-parser/') || id.includes('/@vue/compiler-sfc/'),
        );
        process.stdout.write(JSON.stringify({ code, checkCode, heavy }));
      `;
      const { stdout } = await execFileAsync(
        process.execPath,
        ['--input-type=module', '--eval', probe],
        { cwd: project.root },
      );
      const payload: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');
      expect(payload).toEqual({ code: 0, checkCode: 0, heavy: [] });
    },
  );
});
