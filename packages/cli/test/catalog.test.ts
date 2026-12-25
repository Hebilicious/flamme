import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderCatalog } from '@acid-cat/core-ts';
import { describe, expect, it } from 'vitest';

import { buildFlammeCatalog } from '../catalog.js';
import { flamme } from '../src/index.js';

const catalogPath = resolve(
  fileURLToPath(new URL('../src/acidcatgen/flamme.acidcat.json', import.meta.url)),
);

describe('AcidCat catalog contract', () => {
  it('matches the committed canonical flamme.acidcat.json byte for byte', async () => {
    const committed = await readFile(catalogPath, 'utf8');
    expect(buildFlammeCatalog().render()).toBe(committed);
    expect(renderCatalog(flamme)).toBe(committed);
  });
});
