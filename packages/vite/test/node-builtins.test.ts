import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { houdiniVue } from '../src/index.js';

/**
 * Proves that `packages/vite` can use Node builtins at both the type level and
 * at runtime. Before `"types": ["node"]` was added to this package's
 * `tsconfig.json`, these imports were TS2307.
 */
describe('@houdini-vue/vite node builtins', () => {
  it('resolves plugin paths through node:path', () => {
    const here = dirname(fileURLToPath(import.meta.url));

    expect(join(here, '..', 'src', 'index.ts').endsWith('packages/vite/src/index.ts')).toBe(true);
  });

  it('reads plugin sources through node:fs/promises', async () => {
    const source = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.ts');

    await expect(readFile(source, 'utf8')).resolves.toContain('houdiniVue');
  });

  it('exposes process.env for build-time flags', () => {
    process.env['HOUDINI_VUE_PROBE'] = 'on';

    expect(process.env['HOUDINI_VUE_PROBE']).toBe('on');

    delete process.env['HOUDINI_VUE_PROBE'];
  });

  it('still returns the two plugins', () => {
    expect(houdiniVue().map((plugin) => plugin.name)).toEqual([
      'vite:houdini-vue:transform',
      'vite:houdini-vue',
    ]);
  });
});
