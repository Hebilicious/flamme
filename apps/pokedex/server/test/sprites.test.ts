/**
 * The sprite set is part of the app's offline contract: every species' `sprites.front`/`back` in the
 * dataset derived from `data/pokeapi.json` must point at a file that is actually on disk, and the set
 * must stay small enough to ship. This test checks the filesystem, the manifest and the dataset
 * against each other, so a generator run that forgot to download, or a dataset that points at a
 * remote URL, fails here rather than in a browser with the network off.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { generateDataset, readManifest } from '../../data/generate.js';

const SPRITE_DIR = fileURLToPath(new URL('../../public/sprites/', import.meta.url));
const ICON_DIR = fileURLToPath(new URL('../../public/icons/', import.meta.url));

/** The whole set has to stay small: sprites are 96x96 PNGs of about 1 KB each. */
const MAX_SET_BYTES = 4 * 1024 * 1024;

describe('the local sprite set', () => {
  it('holds one front and one back file per species, all present and non-empty', () => {
    const manifest = readManifest();
    expect(manifest.count).toBe(1025);
    expect(manifest.entries).toHaveLength(1025);
    expect(manifest.entries.map((entry) => entry.id)).toEqual(
      Array.from({ length: 1025 }, (_unused, index) => index + 1),
    );

    for (const entry of manifest.entries) {
      const front = `${SPRITE_DIR}${String(entry.id)}.png`;
      const back = `${SPRITE_DIR}back/${String(entry.id)}.png`;
      expect(existsSync(front)).toBe(true);
      expect(existsSync(back)).toBe(true);
      expect(statSync(front).size).toBe(entry.front);
      expect(statSync(back).size).toBe(entry.back);
      expect(entry.front).toBeGreaterThan(0);
      expect(entry.back).toBeGreaterThan(0);
    }
  });

  it('is what the dataset points at, and stays under the size budget', () => {
    const dataset = generateDataset();
    const manifest = readManifest();
    let bytes = 0;

    for (const record of dataset.species) {
      const front = fileURLToPath(new URL(`../../public${record.sprites.front}`, import.meta.url));
      const back = fileURLToPath(new URL(`../../public${record.sprites.back}`, import.meta.url));
      expect(existsSync(front)).toBe(true);
      expect(existsSync(back)).toBe(true);
      bytes += statSync(front).size + statSync(back).size;
    }

    expect(bytes).toBe(manifest.bytes - statSync(`${SPRITE_DIR}missing.png`).size);
    expect(manifest.bytes).toBeLessThan(MAX_SET_BYTES);
    // The manifest is a record of the set, not a copy of it: no bytes are inlined.
    expect(readFileSync(`${SPRITE_DIR}manifest.json`, 'utf8')).not.toContain('data:image');
  });

  it('ships the two install icons the manifest references', () => {
    for (const size of [192, 512]) {
      const file = `${ICON_DIR}icon-${String(size)}.png`;
      expect(existsSync(file)).toBe(true);
      // PNG signature, then IHDR width/height at bytes 16..24.
      const header = readFileSync(file).subarray(0, 24);
      expect([...header.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(header.readUInt32BE(16)).toBe(size);
      expect(header.readUInt32BE(20)).toBe(size);
    }
  });
});
