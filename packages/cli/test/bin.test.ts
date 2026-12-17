import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { runBin } from '../src/bin-main.js';
import {
  STATIC_HANDOFF_EXIT_CODE,
  isExecutableFile,
  resolveStaticBinaryPath,
  runStaticBin,
} from '../src/flamme-static-main.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const distBin = join(packageRoot, 'dist', 'bin.js');
const distStaticBin = join(packageRoot, 'dist', 'flamme-static.js');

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
    expect(source).toContain('import.meta.url');
  });

  it('imports without running the CLI', async () => {
    const shim: unknown = await import('../src/bin.js');
    expect(shim).toBeDefined();
  });

  it('is published as the flamme and flamme-static executables', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({
      bin: { flamme: './dist/bin.js', 'flamme-static': './dist/flamme-static.js' },
    });
  });

  it('imports flamme-static without running it and guards main execution', async () => {
    const source = await readFile(new URL('../src/flamme-static.ts', import.meta.url), 'utf8');
    expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(source).toContain('runStaticBin(process.argv.slice(2))');
    const shim: unknown = await import('../src/flamme-static.js');
    expect(shim).toBeDefined();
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

describe('runStaticBin', () => {
  it('resolves native static paths across platforms and env overrides', () => {
    expect(resolveStaticBinaryPath('/pkg', {}, 'linux')).toBe(
      join('/pkg', 'native', 'flamme-static'),
    );
    expect(resolveStaticBinaryPath('/pkg', {}, 'win32')).toBe(
      join('/pkg', 'native', 'flamme-static.exe'),
    );
    expect(resolveStaticBinaryPath('/pkg', { FLAMME_STATIC_PATH: '/custom/static' }, 'win32')).toBe(
      '/custom/static',
    );
  });

  it('checks executability for absent paths and Windows', async () => {
    const project = await fixture();
    await project.write('plain.txt', 'not executable');
    const plain = join(project.root, 'plain.txt');
    expect(isExecutableFile(join(project.root, 'absent'), 'linux')).toBe(false);
    expect(isExecutableFile(join(project.root, 'absent'), 'win32')).toBe(false);
    expect(isExecutableFile(plain, 'win32')).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('requires execute bit on POSIX', async () => {
    const project = await fixture();
    await project.write('plain.txt', 'not executable');
    expect(isExecutableFile(join(project.root, 'plain.txt'), 'linux')).toBe(false);
  });

  it('returns the native exit code directly and falls back on 125 or spawn error', async () => {
    const project = await fixture();
    expect(
      await runStaticBin([], project.io, {
        isExecutable: () => true,
        spawnNative: () => ({ status: 0 }),
      }),
    ).toBe(0);
    expect(
      await runStaticBin([], project.io, {
        isExecutable: () => true,
        spawnNative: () => ({ status: null }),
      }),
    ).toBe(1);

    await project.write(
      'flamme.config.json',
      JSON.stringify({ schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] }),
    );
    expect(
      await runStaticBin([], project.io, {
        isExecutable: () => true,
        spawnNative: () => ({ status: STATIC_HANDOFF_EXIT_CODE }),
      }),
    ).toBe(0);
    expect(existsSync(join(project.root, '.flamme', 'index.ts'))).toBe(true);
  });
});

it.skipIf(process.platform === 'win32')(
  'publishes the same static tree and falls back for edits and errors',
  async () => {
    const project = await fixture();
    const reference = await fixture();
    const config = JSON.stringify({
      schemaPath: './server/schema.graphql',
      include: ['src/**/*.gql'],
    });
    await project.write('flamme.config.json', config);
    await reference.write('flamme.config.json', config);
    const options = { cwd: project.root };
    const native = join(packageRoot, 'native', 'flamme-static');
    await execFileAsync(native, [], options);
    await execFileAsync(process.execPath, [distBin, 'generate', '--config', 'flamme.config.json'], {
      cwd: reference.root,
    });
    expect(await project.snapshot('.flamme')).toEqual(await reference.snapshot('.flamme'));
    await project.write('src/Info.gql', 'query Info { species(id: 1) { id } }');
    await execFileAsync(process.execPath, [distStaticBin], options);
    const updated = await project.snapshot('.flamme');
    expect(updated).not.toEqual(await reference.snapshot('.flamme'));
    await project.write('src/Info.gql', 'query Info { missing }');
    await expect(execFileAsync(process.execPath, [distStaticBin], options)).rejects.toMatchObject({
      code: 1,
    });
    expect(await project.snapshot('.flamme')).toEqual(updated);
  },
);

it.skipIf(process.platform === 'win32')(
  'reports unreadable static projects instead of retrying generation',
  async () => {
    const project = await fixture();
    await project.write(
      'flamme.config.json',
      JSON.stringify({
        schemaPath: './missing.graphql',
        include: ['src/**/*.gql'],
      }),
    );
    await expect(
      execFileAsync(process.execPath, [distStaticBin], {
        cwd: project.root,
      }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('flamme-static: ./missing.graphql'),
    });
  },
);

it('falls back cleanly to dist/bin.js when no native flamme-static binary is installed', async () => {
  const project = await fixture();
  await project.write(
    'flamme.config.json',
    JSON.stringify({ schemaPath: './server/schema.graphql', include: ['src/**/*.gql'] }),
  );
  await execFileAsync(process.execPath, [distStaticBin], {
    cwd: project.root,
    env: { ...process.env, FLAMME_STATIC_PATH: join(project.root, 'missing-static-binary') },
  });
  expect(existsSync(join(project.root, '.flamme', 'index.ts'))).toBe(true);
});
