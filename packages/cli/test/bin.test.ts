import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { runBin } from '../src/bin-main.js';
import { createFixture, type CliFixture } from './fixture.js';

const execFileAsync = promisify(execFile);
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const distBin = join(packageRoot, 'dist', 'bin.js');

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

  it('is published as the houdini-vue executable', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ bin: { 'houdini-vue': './dist/bin.js' } });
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
    expect(project.err.at(-1)).toBe('houdini-vue: config or usage error');
  });

  it('prints nothing extra on success', async () => {
    const project = await fixture();
    expect(await runBin(['--version'], project.io)).toBe(0);
    expect(project.out).toHaveLength(1);
    expect(project.err).toEqual([]);
  });
});
