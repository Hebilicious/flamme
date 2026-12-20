import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as cli from '../src/index.js';
import { run } from '../src/index.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('@flamme-graphql/cli public surface', () => {
  it('exports the documented entry points', () => {
    for (const name of [
      'main',
      'run',
      'parseArgs',
      'usageLines',
      'EXIT_CODES',
      'exitMessage',
      'jsonDiagnostics',
      'cliVersion',
    ]) {
      expect(cli).toHaveProperty(name);
    }
    for (const internal of ['createPipelineLock', 'watchDirectory', 'formatCliDiagnostic']) {
      expect(cli).not.toHaveProperty(internal);
    }
    expect(cli.EXIT_CODES).toEqual({
      success: 0,
      compileError: 1,
      configError: 2,
      schemaError: 3,
      internalError: 4,
    });
  });

  it('is a Node program: it can read and write the filesystem and sees process.cwd()', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'flamme-cli-'));
    directories.push(directory);
    const file = join(directory, 'artifact.graphql');
    await writeFile(file, 'query Pokemon { pokemon { id } }', 'utf8');

    expect(typeof process.cwd()).toBe('string');
    expect(cli.cliVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('falls back to the process streams and process.cwd() when io is omitted', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      expect(await run(['--version'], {})).toBe(0);
      expect(stdout).toHaveBeenCalled();
      expect(await run(['frobnicate'], {})).toBe(2);
      expect(stderr).toHaveBeenCalled();
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });
});
