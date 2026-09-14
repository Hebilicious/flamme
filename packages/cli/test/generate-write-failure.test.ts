/**
 * A2/A3: a write failure must be reported as an FS diagnostic (FLM2003) with
 * exit 1 and no stack, and the summary must not claim that nothing was written
 * when part of the tree was rewritten.
 */

import { chmod, mkdir, rm, stat } from 'node:fs/promises';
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

describe('a write failure mid-emit', () => {
  it('does not claim that nothing was written when the tree was half-updated', async () => {
    const project = await fixture({
      'src/Info.gql': null,
      'src/Alpha.gql': 'query Alpha { species(id: 1) { id } }\n',
      'src/Beta.gql': 'query Beta { species(id: 1) { id } }\n',
    });
    expect(await run(['generate'], project.io)).toBe(0);

    // Block one target with a directory: its rename fails with EISDIR while the
    // other artifacts are still written.
    await rm(join(project.root, '.flamme/artifacts/Beta.ts'), { force: true });
    await mkdir(join(project.root, '.flamme/artifacts/Beta.ts'));
    await project.write('src/Alpha.gql', 'query Alpha { species(id: 1) { id name } }\n');
    await project.write('src/Beta.gql', 'query Beta { species(id: 1) { id name } }\n');
    project.clear();

    expect(await run(['generate'], project.io)).toBe(1);
    const text = [...project.out, ...project.err].join('\n');
    expect(text).toContain('FLM2003');
    expect(text).not.toContain('nothing was written');
    expect(text).toContain('may be incomplete');
    expect(hasStack([...project.out, ...project.err])).toBe(false);
    // Premise of that wording: the sibling this run wrote was rolled back with it, so the tree is
    // missing files rather than carrying a half-updated one.
    await expect(project.read('.flamme/artifacts/Alpha.ts')).rejects.toThrow(Error);
  });
});

describe('an afterEmit failure after the write', () => {
  it('reports that the tree was written instead of claiming nothing was written', async () => {
    const project = await fixture({
      'flamme.config.ts': `export default {
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
  plugins: [
    {
      name: 'custom:after',
      afterEmit: () => {
        throw new Error('the tree is on disk by now');
      },
    },
  ],
};
`,
    });

    expect(await run(['generate'], project.io)).toBe(1);
    const text = [...project.out, ...project.err].join('\n');
    expect(text).toContain('FLM2005');
    expect(text).toContain('afterEmit');
    expect(text).not.toContain('nothing was written');
    expect(text).toContain('the generated tree was written');
    // Premise of that wording: the write happened before the hook failed.
    expect(await project.exists('.flamme/artifacts/Info.ts')).toBe(true);
    expect(await project.read('.flamme/manifest.json')).toContain('"Info"');
  });
});

describe('generate --force on a read-only generated directory', () => {
  it('reports FLM2003 and exits 1 without a stack', async () => {
    const project = await fixture();
    expect(await run(['generate'], project.io)).toBe(0);
    const runtimeDir = join(project.root, '.flamme');
    await chmod(runtimeDir, 0o555);
    project.clear();
    try {
      expect(await run(['generate', '--force'], project.io)).toBe(1);
      const text = [...project.out, ...project.err].join('\n');
      expect(text).toContain('FLM2003');
      expect(text).toMatch(/cannot clear/);
      expect(text).not.toContain('internal error');
      expect(hasStack([...project.out, ...project.err])).toBe(false);
      // Nothing was destroyed: the previous tree is still complete.
      expect((await stat(join(runtimeDir, 'artifacts/Info.ts'))).isFile()).toBe(true);
    } finally {
      await chmod(runtimeDir, 0o755);
    }
  });
});
