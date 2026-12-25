/**
 * A4: `init` is all-or-nothing. When one of its files cannot be written it
 * restores the ones it already changed and reports a typed `ConfigError`
 * failure without leaving a half-initialized project behind.
 */

import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { run } from '../src/index.js';
import { createFixture, type CliFixture } from './fixture.js';

const fixtures: CliFixture[] = [];

async function fixture(overrides: Record<string, string | null> = {}): Promise<CliFixture> {
  const created = await createFixture(overrides);
  fixtures.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((created) => created.dispose()));
});

/** True when any recorded line looks like a JavaScript stack trace. */
function hasStack(lines: readonly string[]): boolean {
  return lines.some((line) => /^\s+at \S+ \(/.test(line));
}

describe('init when a target cannot be written', () => {
  it('removes the files it created and exits 1 with ConfigError without a stack', async () => {
    const project = await fixture({
      'flamme.config.ts': null,
      'tsconfig.json': '{\n  "compilerOptions": {}\n}\n',
    });
    const tsconfig = join(project.root, 'tsconfig.json');
    await chmod(tsconfig, 0o444);
    try {
      expect(await run(['init'], project.io)).toBe(1);
      const text = [...project.out, ...project.err].join('\n');
      expect(text).toContain('ConfigError');
      expect(text).toContain('tsconfig.json');
      expect(text).not.toContain('internal error');
      expect(hasStack([...project.out, ...project.err])).toBe(false);
      expect(await project.exists('flamme.config.ts')).toBe(false);
      expect(await project.exists('.gitignore')).toBe(false);
    } finally {
      await chmod(tsconfig, 0o644);
    }
  });

  it('restores an updated file when a later write fails', async () => {
    const originalTsconfig = '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n';
    const project = await fixture({
      'flamme.config.ts': null,
      'tsconfig.json': originalTsconfig,
      '.gitignore': 'node_modules\n',
    });
    const gitignore = join(project.root, '.gitignore');
    await chmod(gitignore, 0o444);
    try {
      expect(await run(['init'], project.io)).toBe(1);
      expect(await project.exists('flamme.config.ts')).toBe(false);
      expect(await readFile(join(project.root, 'tsconfig.json'), 'utf8')).toBe(originalTsconfig);
      expect(await readFile(gitignore, 'utf8')).toBe('node_modules\n');
    } finally {
      await chmod(gitignore, 0o644);
    }
  });
});
