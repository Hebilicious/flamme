/**
 * The generated barrel's auto-imports: every document the manifest lists, from the barrel that
 * exports it, without the composed route documents, and nothing until codegen has written a manifest.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { barrelImports } from '../src/imports.js';

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A generated directory holding the given manifests, keyed by their path inside it. */
async function runtime(manifests: Readonly<Record<string, unknown>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flamme-nuxt-imports-'));
  created.push(dir);
  await Promise.all(
    Object.entries(manifests).map(async ([path, manifest]) => {
      await mkdir(join(dir, path), { recursive: true });
      await writeFile(join(dir, path, 'manifest.json'), JSON.stringify(manifest), 'utf8');
    }),
  );
  return dir;
}

describe('the barrel auto-imports', () => {
  it('imports every document but the composed ones from $flamme', async () => {
    const dir = await runtime({
      '.': {
        documents: [
          { name: 'Dex', sources: ['app/pages/index.gql'] },
          { name: 'Routeindex_vue_1', sources: ['.flamme/composed/Routeindex_vue_1.composed.gql'] },
          { name: 'Card', sources: ['app/components/Card.vue'] },
          { name: '' },
          'not a document',
        ],
      },
    });
    await expect(barrelImports(dir, undefined)).resolves.toEqual([
      { name: 'Dex', from: '$flamme' },
      { name: 'Card', from: '$flamme' },
    ]);
  });

  it('imports each client’s documents from its own barrel', async () => {
    const dir = await runtime({
      shop: { documents: [{ name: 'Product', sources: ['src/shop/Product.gql'] }] },
      cms: { documents: [{ name: 'Page', sources: ['src/cms/Page.gql'] }] },
    });
    await expect(barrelImports(dir, ['shop', 'cms'])).resolves.toEqual([
      { name: 'Product', from: '$flamme/shop' },
      { name: 'Page', from: '$flamme/cms' },
    ]);
  });

  it('answers nothing before codegen wrote a manifest, and an empty list for a manifest with none', async () => {
    const empty = await runtime({ '.': { version: 1 } });
    await expect(barrelImports(empty, undefined)).resolves.toEqual([]);
    await expect(barrelImports(join(empty, 'missing'), undefined)).resolves.toBeUndefined();
  });
});
