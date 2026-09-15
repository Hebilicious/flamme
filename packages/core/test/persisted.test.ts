/**
 * Persisted-query manifest (Q4 slice 1): the compiler's `persisted.json`, the id rule
 * and the CI check mode.
 *
 * The id is Flamme's existing `hash = sha256(raw)`. `raw` is printed from the AST, so
 * whitespace, indentation, line breaks and comments never reach it, and the fragment
 * definitions it carries are always in name order. A server that registers a document by
 * hashing the bytes it receives therefore computes exactly the manifest id, which is what
 * makes the APQ retry coherent. These are the properties the tests below pin, all of them
 * read from the tree `compileFixture` wrote and from the diagnostics of a check run.
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { generate } from '../src/generate.js';
import { hashDocument } from '../src/hash.js';
import {
  FAVORITES_QUERY,
  FAVORITE_PREVIEW_FRAGMENT,
  INFO_QUERY,
  MOVE_DISPLAY_FRAGMENT,
  SPECIES_PREVIEW_FRAGMENT,
  SPRITE_INFO_FRAGMENT,
  TOGGLE_FAVORITE_MUTATION,
  readFixtureSchema,
} from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';
import type { FlammeConfig } from '../src/config.js';

/** The committed manifest's file name, relative to the generated directory. */
const PERSISTED_FILE = 'persisted.json';

/** The PoC documents, as `createPocProject` writes them (the fragments as `.gql` files). */
async function pocFiles(): Promise<Record<string, string>> {
  return {
    'schema.graphql': await readFixtureSchema(),
    'src/routes/[[id]]/+page.gql': INFO_QUERY,
    'src/routes/+layout.gql': FAVORITES_QUERY,
    'src/mutations/ToggleFavorite.ts': `import { graphql } from '$flamme'\n\nexport const ToggleFavorite = graphql\`${TOGGLE_FAVORITE_MUTATION}\`\n`,
    'src/components/SpriteInfo.gql': SPRITE_INFO_FRAGMENT,
    'src/components/SpeciesPreview.gql': SPECIES_PREVIEW_FRAGMENT,
    'src/components/MoveDisplay.gql': MOVE_DISPLAY_FRAGMENT,
    'src/components/FavoritePreview.gql': FAVORITE_PREVIEW_FRAGMENT,
  };
}

/** The PoC config: the one `createPocProject` resolves. */
const POC_CONFIG: FlammeConfig = {
  url: '/graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  types: { SpeciesMove: { keys: ['name'] } },
};

/** Compiles the PoC fixture; `persisted` decides whether the tree carries the manifest. */
async function compilePoc(persisted = false): Promise<CompiledFixture> {
  return compileFixture(await pocFiles(), POC_CONFIG, {
    prefix: 'flamme-persisted-',
    generate: { persisted },
  });
}

/** The committed manifest's path inside one compiled fixture. */
function manifestPath(compiled: CompiledFixture): string {
  return join(compiled.config.runtimeDir, PERSISTED_FILE);
}

/** Compiles one set of documents and returns the named artifact's printed bytes and id. */
async function compileOne(
  files: Readonly<Record<string, string>>,
  name = 'Favorites',
): Promise<{ readonly raw: string; readonly hash: string }> {
  const compiled = await compileFixture(
    { 'schema.graphql': await readFixtureSchema(), ...files },
    { include: ['src/**/*.gql'] },
  );
  try {
    const artifact = compiled.artifacts.find((entry) => entry.name === name);
    if (artifact === undefined) {
      throw new Error(`the document did not compile: ${JSON.stringify(compiled.diagnostics)}`);
    }
    return { raw: artifact.raw, hash: artifact.hash };
  } finally {
    await compiled.dispose();
  }
}

const PLAIN: Readonly<Record<string, string>> = {
  'src/Favorites.gql': `query Favorites {
\tfavorites {
\t\tid
\t\t...FavoritePreview
\t}
}
`,
  'src/FavoritePreview.gql': `fragment FavoritePreview on Species {
\tname
\tsprites {
\t\tfront
\t}
}
`,
};

describe('the persisted-query manifest', () => {
  it('is never written without the persisted option', async () => {
    const compiled = await compilePoc();
    try {
      expect(compiled.tree.has(PERSISTED_FILE)).toBe(false);
      const manifest: Record<string, unknown> = JSON.parse(compiled.file('manifest.json'));
      expect(manifest['persisted']).toBeUndefined();
      await expect(readFile(manifestPath(compiled), 'utf8')).rejects.toThrow('ENOENT');
    } finally {
      await compiled.dispose();
    }
  });

  it('maps every operation to its id and leaves fragments out', async () => {
    const compiled = await compilePoc(true);
    try {
      const text = compiled.file(PERSISTED_FILE);
      expect(text.endsWith('\n')).toBe(true);
      const manifest: {
        readonly format: string;
        readonly version: number;
        readonly idRule: string;
        readonly compiler: string;
        readonly operations: readonly {
          readonly id: string;
          readonly name: string;
          readonly type: string;
          readonly body: string;
        }[];
      } = JSON.parse(text);
      expect(manifest.format).toBe('flamme-persisted-query-manifest');
      expect(manifest.version).toBe(1);
      expect(manifest.idRule).toBe('sha256(raw)');
      expect(manifest.operations.map((entry) => entry.name).toSorted()).toEqual([
        'Favorites',
        'Info',
        'ToggleFavorite',
      ]);
      const kinds = new Map(manifest.operations.map((entry) => [entry.name, entry.type]));
      expect(kinds.get('Favorites')).toBe('query');
      expect(kinds.get('ToggleFavorite')).toBe('mutation');
      const byName = new Map(compiled.artifacts.map((entry) => [entry.name, entry]));
      for (const operation of manifest.operations) {
        const artifact = byName.get(operation.name);
        expect(artifact).toBeDefined();
        // The server-side registration rule: hashing the body it receives must
        // produce the advertised id, which is also `artifact.hash`.
        expect(hashDocument(operation.body)).toBe(operation.id);
        expect(artifact?.hash).toBe(operation.id);
        expect(operation.body).toBe(artifact?.raw);
      }
    } finally {
      await compiled.dispose();
    }
  });

  it('registers itself in manifest.json', async () => {
    const compiled = await compilePoc(true);
    try {
      const manifest: {
        readonly persisted?: {
          readonly file: string;
          readonly idRule: string;
          readonly operations: Readonly<Record<string, string>>;
        };
      } = JSON.parse(compiled.file('manifest.json'));
      expect(manifest.persisted?.file).toBe(PERSISTED_FILE);
      expect(manifest.persisted?.idRule).toBe('sha256(raw)');
      expect(manifest.persisted?.operations['Favorites']).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await compiled.dispose();
    }
  });

  it('is stable across formatting-only edits and unstable across semantic ones', async () => {
    const plain = await compileOne(PLAIN);
    // Whitespace, indentation, line breaks and comments are formatting-only: the
    // printer normalizes them away, so the id does not move.
    const reformatted = await compileOne({
      'src/Favorites.gql': `query Favorites{favorites{id
          ...FavoritePreview}}   # a comment the printer drops
`,
      'src/FavoritePreview.gql': `fragment FavoritePreview on Species
{
      name

      sprites   {   front   }
}
`,
    });
    expect(reformatted.raw).toBe(plain.raw);
    expect(reformatted.hash).toBe(plain.hash);
    // The fragment definitions a document carries are always in name order, no
    // matter which file declared them or in which order.
    const withSprites = await compileOne({
      'src/Favorites.gql': PLAIN['src/Favorites.gql'] ?? '',
      'src/ZzPreview.gql': `fragment FavoritePreview on Species {
\tname
\t...SpriteInfo
}
`,
      'src/AaSprite.gql': `fragment SpriteInfo on Species {
\tsprites {
\t\tfront
\t}
}
`,
    });
    expect(withSprites.raw.indexOf('fragment FavoritePreview')).toBeLessThan(
      withSprites.raw.indexOf('fragment SpriteInfo'),
    );
    // A semantic edit changes the printed document and therefore the id.
    const semantic = await compileOne({
      ...PLAIN,
      'src/Favorites.gql': (PLAIN['src/Favorites.gql'] ?? '').replace(
        '\t\t...FavoritePreview',
        '\t\tfavorite\n\t\t...FavoritePreview',
      ),
    });
    expect(semantic.raw).not.toBe(plain.raw);
    expect(semantic.hash).not.toBe(plain.hash);
  });

  it('is idempotent: a second generate writes nothing', async () => {
    const compiled = await compilePoc(true);
    try {
      const second = await generate(compiled.config, { persisted: true });
      expect(second.written).toEqual([]);
    } finally {
      await compiled.dispose();
    }
  });
});

describe('the persisted manifest check mode', () => {
  it('accepts a manifest that matches the compiled documents', async () => {
    const compiled = await compilePoc(true);
    try {
      const checked = await generate(compiled.config, { check: true, persisted: true });
      expect(checked.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(checked.written).toEqual([]);
    } finally {
      await compiled.dispose();
    }
  });

  it('reports FLM1025 when the committed manifest is missing', async () => {
    const compiled = await compilePoc(true);
    try {
      await rm(manifestPath(compiled));
      const checked = await generate(compiled.config, { check: true, persisted: true });
      const errors = checked.diagnostics.filter((entry) => entry.severity === 'error');
      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe('FLM1025');
      expect(errors[0]?.message).toContain('missing');
      expect(errors[0]?.location.file).toBe('.flamme/persisted.json');
      expect(checked.written).toEqual([]);
    } finally {
      await compiled.dispose();
    }
  });

  it('reports FLM1025 with the drifted operation when the manifest is stale', async () => {
    const compiled = await compilePoc(true);
    try {
      const path = manifestPath(compiled);
      const manifest: { operations: { id: string; name: string }[] } = JSON.parse(
        await readFile(path, 'utf8'),
      );
      const target = manifest.operations.find((entry) => entry.name === 'Favorites');
      if (target === undefined) {
        throw new Error('the fixture has no Favorites operation');
      }
      target.id = 'f'.repeat(64);
      await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      const checked = await generate(compiled.config, { check: true, persisted: true });
      const errors = checked.diagnostics.filter((entry) => entry.severity === 'error');
      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe('FLM1025');
      expect(errors[0]?.message).toContain('stale');
      expect(errors[0]?.message).toContain('Favorites');
      expect(errors[0]?.hint).toContain('flamme generate --persisted');
    } finally {
      await compiled.dispose();
    }
  });

  it('stays silent for a plain check with no persisted option', async () => {
    const compiled = await compilePoc();
    try {
      const checked = await generate(compiled.config, { check: true });
      expect(checked.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    } finally {
      await compiled.dispose();
    }
  });
});

describe('the manifest reader tolerates a hand-edited file', () => {
  it('treats an unreadable committed manifest as drift for every operation', async () => {
    const cases = ['not json', '[]', '{"operations": 42}', '{"operations": [null, 7]}'];
    const outcomes = await Promise.all(
      cases.map(async (text) => {
        const compiled = await compilePoc(true);
        try {
          await writeFile(manifestPath(compiled), text, 'utf8');
          const checked = await generate(compiled.config, { check: true, persisted: true });
          return checked.diagnostics
            .filter((entry) => entry.severity === 'error')
            .map((entry) => `${entry.code} ${entry.message}`);
        } finally {
          await compiled.dispose();
        }
      }),
    );
    for (const [index, messages] of outcomes.entries()) {
      expect(`${cases[index] ?? ''}: ${messages.join('|')}`).toContain('FLM1025');
      expect(`${cases[index] ?? ''}: ${messages.join('|')}`).toContain('stale');
    }
  });

  it('names an operation that was committed but no longer compiles', async () => {
    const compiled = await compilePoc(true);
    try {
      const path = manifestPath(compiled);
      const text = await readFile(path, 'utf8');
      const manifest: { operations: { id: string; name: string; type: string; body: string }[] } =
        JSON.parse(text);
      manifest.operations.push({ id: 'e'.repeat(64), name: 'Removed', type: 'query', body: '{}' });
      await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      const checked = await generate(compiled.config, { check: true, persisted: true });
      const error = checked.diagnostics.find((entry) => entry.severity === 'error');
      expect(error?.message).toContain('"Removed"');
    } finally {
      await compiled.dispose();
    }
  });
});
