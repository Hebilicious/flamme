import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expandBraces, globToRegExp, matchesAny, matchesGlob, walkFiles } from '../src/glob.js';

describe('glob matching', () => {
  it('expands brace alternatives, including several groups', () => {
    expect(expandBraces('src/**/*.{vue,ts}')).toEqual(['src/**/*.vue', 'src/**/*.ts']);
    expect(expandBraces('a{b,c}d{e,f}')).toEqual(['abde', 'abdf', 'acde', 'acdf']);
    expect(expandBraces('plain')).toEqual(['plain']);
    expect(expandBraces('broken{brace')).toEqual(['broken{brace']);
  });

  it('treats **/ as zero or more directories and * as one segment', () => {
    expect(matchesGlob('src/**/*.vue', 'src/App.vue')).toBe(true);
    expect(matchesGlob('src/**/*.vue', 'src/components/App.vue')).toBe(true);
    expect(matchesGlob('src/*.vue', 'src/components/App.vue')).toBe(false);
    expect(matchesGlob('src/**/*.{graphql,gql}', 'src/routes/+page.gql')).toBe(true);
    expect(matchesGlob('**/node_modules/**', 'node_modules/x.js')).toBe(true);
    expect(matchesGlob('**/*.d.ts', 'a/b/c.d.ts')).toBe(true);
    expect(matchesGlob('.flamme/**', '.flamme/artifacts/Info.ts')).toBe(true);
    expect(matchesGlob('src/a?.gql', 'src/ab.gql')).toBe(true);
    expect(matchesGlob('src/a?.gql', 'src/a/b.gql')).toBe(false);
  });

  it('escapes regular expression metacharacters', () => {
    expect(globToRegExp('src/routes/[[id]]/+page.gql').test('src/routes/[[id]]/+page.gql')).toBe(
      true,
    );
    expect(matchesGlob('**/+page.gql', 'src/routes/+page.gql')).toBe(true);
  });

  it('subtracts negated patterns', () => {
    expect(matchesAny(['src/**/*.ts', '!src/**/*.test.ts'], 'src/a.ts')).toBe(true);
    expect(matchesAny(['src/**/*.ts', '!src/**/*.test.ts'], 'src/a.test.ts')).toBe(false);
  });
});

describe('walkFiles', () => {
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'flamme-glob-'));
    await mkdir(join(root, 'src/routes'), { recursive: true });
    await mkdir(join(root, 'node_modules/pkg'), { recursive: true });
    await mkdir(join(root, '.flamme/artifacts'), { recursive: true });
    await writeFile(join(root, 'src/App.vue'), '<template />');
    await writeFile(join(root, 'src/routes/+page.gql'), 'query Info { species { id } }');
    await writeFile(join(root, 'src/types.d.ts'), 'declare const x: number');
    await writeFile(join(root, 'README.md'), '# no');
    await writeFile(join(root, 'node_modules/pkg/index.ts'), 'export {}');
    await writeFile(join(root, '.flamme/artifacts/Info.ts'), 'export default {}');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('walks include minus exclude, sorted by posix path', async () => {
    const files = await walkFiles(
      root,
      ['src/**/*.{vue,ts,tsx,graphql,gql}'],
      ['**/*.d.ts', '**/node_modules/**', '.flamme/**'],
    );
    expect(files.map((file) => file.relative)).toEqual(['src/App.vue', 'src/routes/+page.gql']);
    expect(files[0]?.absolute).toBe(join(root, 'src/App.vue'));
  });

  it('reports an unreadable directory instead of throwing', async () => {
    const diagnostics: Parameters<typeof walkFiles>[3] = [];
    const files = await walkFiles(
      join(root, 'does-not-exist'),
      ['**/*'],
      [],
      diagnostics,
      'flamme.config.ts',
    );
    expect(files).toEqual([]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics?.[0]?.code).toBe('FLM2001');
  });

  it('ignores dot directories and node_modules even when included', async () => {
    const files = await walkFiles(root, ['**/*.ts'], []);
    expect(files.map((file) => file.relative)).toEqual(['src/types.d.ts']);
  });

  it('walks ../ monorepo sibling include globs without leaking broad in-root globs or dotdirs', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'flamme-glob-mono-'));
    try {
      const appDir = join(workspace, 'packages', 'app');
      const sharedSrc = join(workspace, 'packages', 'shared', 'src');
      await mkdir(join(appDir, 'src'), { recursive: true });
      await mkdir(join(sharedSrc, '.hidden'), { recursive: true });
      await mkdir(join(sharedSrc, 'node_modules', 'dep'), { recursive: true });
      await writeFile(join(appDir, 'src', 'Local.gql'), 'query Local { ok }');
      await writeFile(join(sharedSrc, 'Shared.ts'), 'export const x = 1;');
      await writeFile(join(sharedSrc, 'Unmatched.gql'), 'query Unmatched { ok }');
      await writeFile(join(sharedSrc, 'Shared.d.ts'), 'export type X = 1;');
      await writeFile(join(sharedSrc, '.hidden', 'Secret.ts'), 'export const s = 1;');
      await writeFile(join(sharedSrc, 'node_modules', 'dep', 'Ignored.ts'), 'export const i = 1;');

      const diagnostics: Parameters<typeof walkFiles>[3] = [];
      const files = await walkFiles(
        appDir,
        ['**/*.gql', '../shared/src/**/*.ts', '../missing/**/*.gql'],
        ['**/*.d.ts', '**/node_modules/**'],
        diagnostics,
      );

      expect(diagnostics).toEqual([]);
      expect(files.map((file) => file.relative)).toEqual([
        '../shared/src/Shared.ts',
        'src/Local.gql',
      ]);
      expect(files[0]?.absolute).toBe(join(sharedSrc, 'Shared.ts'));
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')(
    'prunes unrelated sibling directories against static include prefixes',
    async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'flamme-glob-prune-'));
      const unrelated = join(workspace, 'packages', 'unrelated');
      try {
        const commonSrc = join(workspace, 'packages', 'common', 'src');
        await mkdir(commonSrc, { recursive: true });
        await mkdir(unrelated, { recursive: true });
        await writeFile(join(commonSrc, 'App.gql'), 'query App { ok }');
        await writeFile(join(unrelated, 'Ignored.gql'), 'query Ignored { ok }');
        await chmod(unrelated, 0o000);

        const diagnostics: Parameters<typeof walkFiles>[3] = [];
        const files = await walkFiles(workspace, ['packages/common/src/**/*.gql'], [], diagnostics);
        expect(diagnostics).toEqual([]);
        expect(files.map((file) => file.relative)).toEqual(['packages/common/src/App.gql']);
      } finally {
        await chmod(unrelated, 0o755).catch(() => undefined);
        await rm(workspace, { recursive: true, force: true });
      }
    },
  );
});
