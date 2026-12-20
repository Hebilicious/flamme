/**
 * The fixture dataset, decoded at the boundary.
 *
 * `data/pokeapi.json` is the committed fixture: the whole extraction, in the compact encoding
 * `data/compact.ts` documents. This module is where it becomes the readable `PokedexDataset` the
 * resolvers and `shared/dex-search.ts` consume. Two steps, both pure:
 *
 * 1. `decodeSnapshot()` resolves every numeric id in the file (move references, learn methods, types)
 *    back into the slugs and names the records are written with; it throws on an id with no entry, so
 *    a fixture that lost a move definition fails at import instead of at the first species request.
 * 2. `deriveDataset()` applies the app's own shape: the local sprite paths and the stat record in the
 *    order the panels render it.
 *
 * Nothing downstream knows the file is encoded, and nothing downstream changed when it became so. The
 * fixture used to be committed twice, as this expansion (`data/dataset.json`, 4.90 MB) and as the
 * extraction it was derived from (`data/pokeapi.json`, 4.83 MB); the expansion is now computed here,
 * once per process, from the one committed file.
 *
 * Both modules this imports are pure (no filesystem, no network), because this file is also loaded by
 * the jsdom test suites, where `import.meta.url` is not a `file://` URL.
 */
import rawFixture from '../data/pokeapi.json' with { type: 'json' };

import { decodeSnapshot } from '../data/compact.js';
import { deriveDataset, type PokedexDataset } from '../data/dataset.js';

export const dataset: PokedexDataset = deriveDataset(decodeSnapshot(rawFixture));
