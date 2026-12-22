/**
 * Direct tests for native output landing (`writeOutputs` / `crates/flamme-napi/src/landing.rs`):
 * brand-new file creation, unchanged skips, atomic updates, lossy UTF-8 comparisons, and
 * deterministic error reporting with zero temporary-file leftovers.
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/landing.js';
import type { EmitBag } from '../src/plugins/host.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-landing-'));
  tempDirs.push(dir);
  return dir;
}

function bagOf(entries: Readonly<Record<string, string>>): EmitBag {
  const map = new Map(Object.entries(entries));
  return {
    get size() {
      return map.size;
    },
    get: (path) => map.get(path),
    set: (path, content) => {
      map.set(path, content);
    },
    add: (path, content) => {
      map.set(path, content);
    },
    delete: (path) => map.delete(path),
    has: (path) => map.has(path),
    paths: () => [...map.keys()],
    entries: () => [...map.entries()],
    deleted: () => [],
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('writeOutputs', () => {
  it('writes brand-new files, skips unchanged ones, and updates changed files', async () => {
    const root = await makeTempDir();
    const first: string[] = [];
    await writeOutputs(
      root,
      bagOf({
        'artifacts/A.ts': 'export const a = 1;\n',
        'artifacts/B.ts': 'export const b = 2;\n',
        'index.ts': 'export * from "./artifacts/A.js";\n',
      }),
      first,
    );
    expect(first).toEqual(['artifacts/A.ts', 'artifacts/B.ts', 'index.ts']);
    expect(await readFile(join(root, 'artifacts/A.ts'), 'utf8')).toBe('export const a = 1;\n');

    const second: string[] = [];
    await writeOutputs(
      root,
      bagOf({
        'artifacts/A.ts': 'export const a = 1;\n',
        'artifacts/B.ts': 'export const b = 2;\n',
        'index.ts': 'export * from "./artifacts/A.js";\n',
      }),
      second,
    );
    expect(second).toEqual([]);

    const third: string[] = [];
    await writeOutputs(
      root,
      bagOf({
        'artifacts/A.ts': 'export const a = 1;\n',
        'artifacts/B.ts': 'export const b = 20;\n',
        'artifacts/C.ts': 'export const c = 3;\n',
      }),
      third,
    );
    expect(third).toEqual(['artifacts/B.ts', 'artifacts/C.ts']);
    expect(await readFile(join(root, 'artifacts/B.ts'), 'utf8')).toBe('export const b = 20;\n');
    expect(await readFile(join(root, 'artifacts/C.ts'), 'utf8')).toBe('export const c = 3;\n');
  });

  it('preserves lossy UTF-8 replacement matching when comparing existing files', async () => {
    const root = await makeTempDir();
    await mkdir(join(root, 'artifacts'), { recursive: true });
    await writeFile(join(root, 'artifacts/raw.txt'), Buffer.from([0x61, 0xff, 0x62]));

    const unchanged: string[] = [];
    await writeOutputs(root, bagOf({ 'artifacts/raw.txt': 'a\uFFFDb' }), unchanged);
    expect(unchanged).toEqual([]);

    const changed: string[] = [];
    await writeOutputs(root, bagOf({ 'artifacts/raw.txt': 'axb' }), changed);
    expect(changed).toEqual(['artifacts/raw.txt']);
    expect(await readFile(join(root, 'artifacts/raw.txt'), 'utf8')).toBe('axb');
  });

  it('reports the first blocking-directory error while still recording other writes and leaving no .tmp files', async () => {
    const root = await makeTempDir();
    await mkdir(join(root, 'artifacts/B.ts'), { recursive: true });
    await mkdir(join(root, 'artifacts/D.ts'), { recursive: true });

    const written: string[] = [];
    await expect(
      writeOutputs(
        root,
        bagOf({
          'artifacts/A.ts': 'a',
          'artifacts/B.ts': 'b',
          'artifacts/C.ts': 'c',
          'artifacts/D.ts': 'd',
        }),
        written,
      ),
    ).rejects.toThrow(/cannot write artifacts\/B\.ts:/);

    expect(written).toEqual(['artifacts/A.ts', 'artifacts/C.ts']);
    const entries = await readdir(join(root, 'artifacts'));
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });
});
