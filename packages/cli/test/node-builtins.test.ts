import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';

/**
 * Proves that `packages/cli` can use Node builtins at both the type level and
 * at runtime. Before `"types": ["node"]` was added to this package's
 * `tsconfig.json`, `node:fs/promises` was TS2307 and `process` was TS2591.
 */
describe('@houdini-vue/cli node builtins', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'houdini-vue-cli-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('reads and writes files through node:fs/promises', async () => {
    const file = join(directory, 'artifact.graphql');

    await writeFile(file, 'query Pokemon { pokemon { id } }', 'utf8');

    await expect(readFile(file, 'utf8')).resolves.toContain('query Pokemon');
  });

  it('sees a real process.cwd()', () => {
    expect(typeof process.cwd()).toBe('string');
    expect(run({ cwd: process.cwd() })).toContain(process.cwd());
  });
});
