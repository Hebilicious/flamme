import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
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
  it('is a shebang shim that defers to runProcess behind a main-module guard', async () => {
    const source = await readFile(new URL('../src/bin.ts', import.meta.url), 'utf8');
    expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(source).toContain('runProcess(process.argv.slice(2))');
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
    'runs the built executable and propagates AcidCat exit codes',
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

describe('generate with a JSON config', () => {
  it.each([
    ['an include that covers the generated tree', { include: ['**/*.gql'] }],
    ['a null inlineLeafFragments', { include: ['src/**/*.gql'], inlineLeafFragments: null }],
  ])('rejects %s', async (_what, config) => {
    const project = await fixture();
    await project.write(
      'flamme.config.json',
      JSON.stringify({ schemaPath: './server/schema.graphql', ...config }),
    );

    expect(await run(['generate', '--config', 'flamme.config.json'], project.io)).toBe(1);
  });

  it.skipIf(!existsSync(distBin))(
    'emits the exact same tree and JSON output through dist/bin/bin.js, also after edits, errors, and missing schemas',
    async () => {
      const project = await fixture();
      const reference = await fixture();
      const config = JSON.stringify({
        schemaPath: './server/schema.graphql',
        include: ['src/**/*.gql'],
      });
      await project.write('flamme.config.json', config);
      await reference.write('flamme.config.json', config);

      const executable = await execFileAsync(
        process.execPath,
        [distBin, 'generate', '--config', 'flamme.config.json'],
        { cwd: project.root },
      );
      expect(await run(['generate', '--config', 'flamme.config.json'], reference.io)).toBe(0);

      expect(await project.snapshot('.flamme')).toEqual(await reference.snapshot('.flamme'));
      expect(JSON.parse(executable.stdout.trim())).toEqual(JSON.parse(reference.out.join('\n')));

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
        code: 1,
        stdout: expect.stringContaining('FLM2002'),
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
        import { run } from ${JSON.stringify(new URL('../dist/index.js', import.meta.url).href)};
        const req = createRequire(import.meta.url);
        const code = await run(['generate', '--config', 'flamme.config.json']);
        const checkCode = await run(['check', '--config', 'flamme.config.json']);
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
