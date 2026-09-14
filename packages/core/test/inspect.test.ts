/**
 * Q1 option (d): the compiler's own knowledge, readable in one shot.
 *
 * `explainDocument` renders the IR of one document the way `flamme explain`
 * prints it, and `findFragmentReferences` is the reverse spread index `flamme
 * refs` exposes. Both are pure folds over what the compiler already produces, so
 * the tests pin the structure the CLI formats.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveConfig } from '../src/config.js';
import { compileDocuments } from '../src/generate.js';
import {
  explainDocument,
  explainDocumentOf,
  findFragmentReferences,
  findReferences,
} from '../src/inspect.js';
import type { SchemaIndex } from '../src/schema.js';
import { createFixtureProject, createPocProject, readFixtureSchema, type FixtureProject } from './fixtures.js';
import type { ResolvedConfig } from '../src/config.js';
import type { IrDocument } from '../src/ir.js';

/** The document of the compiled fixture with this name, or a test failure. */
function documentNamed(documents: readonly IrDocument[], name: string): IrDocument {
  const found = documents.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`the fixture has no document named "${name}"`);
  }
  return found;
}

/** The text of `file` at `line`/`column`, for checking a reported position. */
async function textAt(root: string, file: string, line: number, column: number): Promise<string> {
  const source = await readFile(join(root, file), 'utf8');
  const text = source.split('\n')[line - 1] ?? '';
  return text.slice(column - 1);
}

describe('explainDocument', () => {
  let project: FixtureProject & { config: ResolvedConfig };
  let schema: SchemaIndex;
  let documents: readonly IrDocument[];

  beforeAll(async () => {
    project = await createPocProject();
    const compiled = await compileDocuments(project.config);
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    if (errors.length > 0 || compiled.schema === undefined) {
      throw new Error(`the fixture did not compile: ${JSON.stringify(errors)}`);
    }
    schema = compiled.schema;
    documents = compiled.documents;
  });

  afterAll(async () => {
    await project.dispose();
  });

  it('reports the identity, the raw document and the generated type names', () => {
    const info = explainDocument(documentNamed(documents, 'Info'), schema);
    expect(info.name).toBe('Info');
    expect(info.kind).toBe('query');
    expect(info.rootType).toBe('Query');
    expect(info.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(info.source).toBe('src/routes/[[id]]/+page.gql');
    expect(info.raw).toBe(documentNamed(documents, 'Info').raw);
    expect(info.types).toEqual(['Info$result', 'Info$input', 'Info$unmasked', 'Info$artifact']);
    // The document's own variable plus the four cursors `@paginate` injected.
    expect(info.variables.map((entry) => entry.name)).toEqual([
      'after',
      'before',
      'first',
      'id',
      'last',
    ]);
    expect(info.variables.find((entry) => entry.name === 'id')).toEqual({
      name: 'id',
      type: 'Int!',
      hasDefault: true,
    });
    // A cursor argument the document wrote as a literal arrives as a defaulted
    // variable in the compiled input.
    expect(info.variables.find((entry) => entry.name === 'first')?.hasDefault).toBe(true);
  });

  it('names fragment artifacts differently from operations', () => {
    const preview = explainDocument(documentNamed(documents, 'SpriteInfo'), schema);
    expect(preview.kind).toBe('fragment');
    expect(preview.rootType).toBe('Species');
    expect(preview.types).toEqual(['SpriteInfo$data', 'SpriteInfo$key', 'SpriteInfo$artifact']);
  });

  it('carries the selection tree with visible flags and fragment refs', () => {
    const favorites = explainDocument(documentNamed(documents, 'Favorites'), schema);
    const favoritesRow = favorites.selection[0];
    expect(favoritesRow?.key).toBe('favorites');
    expect(favoritesRow?.modifiers).toBe('[Species!]!');
    expect(favoritesRow?.visible).toBe(true);
    expect(favoritesRow?.list).toEqual({
      name: 'FavoriteSpecies',
      type: 'Species',
      connection: false,
    });

    const rows = favoritesRow?.fields ?? [];
    const id = rows.find((entry) => entry.key === 'id');
    expect(id?.visible).toBe(true);
    // The masked spread inlines its fields as invisible, which is what the
    // runtime read filters on.
    expect(rows.find((entry) => entry.key === 'name')?.visible).toBe(false);
    const spread = rows.find((entry) => entry.kind === 'fragment');
    expect(spread?.key).toBe('...FavoritePreview');
    expect(spread?.fragment).toBe('FavoritePreview');
    expect(spread?.type).toBe('Species');
    expect(spread?.visible).toBe(false);
  });

  it('reports the document metadata: loading, lists and pagination', () => {
    const info = explainDocument(documentNamed(documents, 'Info'), schema);
    expect(info.loading).toBe('global');
    // `@paginate(name:)` enrols the connection in the list system, so the inspect rows show it.
    expect(info.lists).toEqual([{ name: 'Paged_fixtures', type: 'SpeciesMove', connection: true }]);
    expect(info.paginated).toEqual([['species', 'moves']]);
    expect(info.refetch?.path).toEqual(['species', 'moves']);
    expect(info.policy).toBe('CacheOrNetwork');

    const favorites = explainDocument(documentNamed(documents, 'Favorites'), schema);
    expect(favorites.lists).toEqual([
      { name: 'FavoriteSpecies', type: 'Species', connection: false },
    ]);
    const speciesRow = info.selection.find((entry) => entry.key === 'species');
    const moves = (speciesRow?.fields ?? []).find((entry) => entry.key === 'moves');
    expect(moves?.pagination?.mode).toBe('SinglePage');
    // `updates` only exists for Infinite pagination; SinglePage merges nothing.
    expect(moves?.updates).toBeUndefined();
  });

  it('keeps an inlined `@mask_disable` spread visible in the tree', async () => {
    const fixtureProject = await createFixtureProject({
      'schema.graphql': await readFixtureSchema(),
      'src/Doc.gql': `query Unmasked {
\tspecies(id: 1) {
\t\tid
\t\t...Preview @mask_disable
\t}
}
`,
      'src/Preview.gql': `fragment Preview on Species {
\tname
}
`,
    });
    try {
      const compiled = await compileDocuments(
        resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
          fixtureProject.root,
        ),
      );
      expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      if (compiled.schema === undefined) {
        throw new Error('the schema did not load');
      }
      const doc = explainDocument(documentNamed(compiled.documents, 'Unmasked'), compiled.schema);
      const species = doc.selection.find((entry) => entry.key === 'species');
      const spread = (species?.fields ?? []).find((entry) => entry.kind === 'fragment');
      expect(spread?.fragment).toBe('Preview');
      // No ` $fragments` entry exists for an unmasked spread (§7.12); the source
      // AST is what keeps the spread visible in the explanation.
      expect(spread?.inlined).toBe(true);
      expect(spread?.visible).toBe(true);
      // The fragment's field is the parent's own, so it is visible too.
      expect((species?.fields ?? []).find((entry) => entry.key === 'name')?.visible).toBe(true);
    } finally {
      await fixtureProject.dispose();
    }
  });

  it('renders inline fragments on an abstract type at their own depth', async () => {
    const inlineProject = await createFixtureProject({
      'schema.graphql': `type Query {
  things: [Thing!]!
}

interface Thing {
  id: ID!
}

type A implements Thing {
  id: ID!
  a: String!
}

type B implements Thing {
  id: ID!
  b: String!
}
`,
      'src/Doc.gql': `query Things {
\tthings {
\t\tid
\t\t... on A {
\t\t\ta
\t\t}
\t\t... on B {
\t\t\tb
\t\t}
\t}
}
`,
    });
    try {
      const compiled = await compileDocuments(
        resolveConfig(
          { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
          inlineProject.root,
        ),
      );
      expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      if (compiled.schema === undefined) {
        throw new Error('the schema did not load');
      }
      const doc = explainDocument(documentNamed(compiled.documents, 'Things'), compiled.schema);
      const things = doc.selection.find((entry) => entry.key === 'things');
      const inline = (things?.fields ?? []).filter((entry) => entry.kind === 'inline');
      // `%other` is the compiler's bucket for the fields no type condition claims.
      expect(inline.map((entry) => entry.key)).toEqual(['on %other', 'on A', 'on B']);
      // The `%other` bucket holds the fields written outside a type condition;
      // each concrete condition carries its own injected `__typename`.
      expect(inline.find((entry) => entry.key === 'on A')?.fields?.map((entry) => entry.key)).toEqual(
        ['__typename', 'id', 'a'],
      );
      expect(doc.keys.some((entry) => entry.type === 'A')).toBe(true);
    } finally {
      await inlineProject.dispose();
    }
  });

  it('lists the key fields used, marking the injected ones', () => {
    const favorites = explainDocument(documentNamed(documents, 'Favorites'), schema);
    const species = favorites.keys.find((entry) => entry.type === 'Species');
    expect(species?.fields).toEqual(['id']);
    expect(species?.path).toEqual(['favorites[]']);
    // The document wrote `id` itself, so nothing was injected here.
    expect(species?.injected).toBe(false);
    // An embedded type has no key fields, and the entry says so.
    expect(favorites.keys.find((entry) => entry.type === 'SpeciesSprites')?.fields).toEqual([]);

    // A fragment gets its key field injected at its root (§3.5).
    const sprite = explainDocument(documentNamed(documents, 'SpriteInfo'), schema);
    const root = sprite.keys.find((entry) => entry.type === 'Species');
    expect(root?.path).toEqual([]);
    expect(root?.fields).toEqual(['id']);
    expect(root?.injected).toBe(true);
  });

  it('describes a fragment spread with its evaluated arguments', () => {
    const info = explainDocument(documentNamed(documents, 'Info'), schema);
    const species = info.selection.find((entry) => entry.key === 'species');
    const spread = (species?.fields ?? []).find((entry) => entry.kind === 'fragment');
    expect(spread?.fragment).toBe('SpriteInfo');
    expect(spread?.arguments).toEqual({});
    expect(spread?.type).toBe('Species');
    // Masking is on by default, so this row is a real ` $fragments` reference:
    // the spread's fields are invisible in the parent's own result.
    expect(spread?.visible).toBe(false);
    expect(spread?.inlined).toBeUndefined();
    // The nested spread inside `evolution_chain` is reported at its own depth.
    const chain = (species?.fields ?? []).find((entry) => entry.key === 'evolution_chain');
    expect((chain?.fields ?? []).find((entry) => entry.kind === 'fragment')?.fragment).toBe(
      'SpeciesPreview',
    );
  });
});

describe('the explain drivers', () => {
  it('report an unknown name with the names that do exist', async () => {
    const project = await createPocProject();
    try {
      const missing = await explainDocumentOf(project.config, 'Nope');
      expect(missing.explanation).toBeUndefined();
      expect(missing.names).toEqual([
        'FavoritePreview',
        'Favorites',
        'Info',
        'MoveDisplay',
        'SpeciesPreview',
        'SpriteInfo',
        'ToggleFavorite',
      ]);
      // The fragment filter excludes an operation with the same name.
      const filtered = await explainDocumentOf(project.config, 'Favorites', { fragment: true });
      expect(filtered.explanation).toBeUndefined();
      const found = await explainDocumentOf(project.config, 'Favorites');
      expect(found.explanation?.kind).toBe('query');
      const references = await findReferences(project.config, 'FavoritePreview');
      expect(references.references).toHaveLength(1);
      // The PoC fixture carries its own FLM1023 warning; only errors matter here.
      expect(references.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    } finally {
      await project.dispose();
    }
  });
});

describe('findFragmentReferences', () => {
  it('finds every spread across documents, with the position in the source file', async () => {
    const project = await createPocProject();
    try {
      const compiled = await compileDocuments(project.config);
      const references = findFragmentReferences(
        'FavoritePreview',
        compiled.documents,
      ).references;
      expect(references).toHaveLength(1);
      expect(references[0]?.document).toBe('Favorites');
      expect(references[0]?.kind).toBe('query');
      expect(references[0]?.file).toBe('src/routes/+layout.gql');
      expect(references[0]?.line).toBe(4);
      await expect(
        textAt(project.root, 'src/routes/+layout.gql', 4, references[0]?.column ?? 0),
      ).resolves.toBe('...FavoritePreview');
    } finally {
      await project.dispose();
    }
  });

  it('locates a spread inside a graphql() tag through the file offset map', async () => {
    const project = await createPocProject();
    try {
      const compiled = await compileDocuments(project.config);
      const references = findFragmentReferences('SpriteInfo', compiled.documents).references;
      const fromPreview = references.find((entry) => entry.document === 'SpeciesPreview');
      expect(fromPreview?.file).toBe('src/components/SpeciesPreview.vue');
      await expect(
        textAt(
          project.root,
          'src/components/SpeciesPreview.vue',
          fromPreview?.line ?? 0,
          fromPreview?.column ?? 0,
        ),
      ).resolves.toBe('...SpriteInfo');
      // SpriteInfo is also spread by the Info query through SpeciesPreview.
      expect(references.map((entry) => entry.document)).toEqual(['SpeciesPreview', 'Info']);
    } finally {
      await project.dispose();
    }
  });

  it('reports the definition site and an empty list for an unspread fragment', async () => {
    const project = await createPocProject();
    try {
      const compiled = await compileDocuments(project.config);
      const found = findFragmentReferences('MoveDisplay', compiled.documents);
      expect(found.definition?.file).toBe('src/components/MoveDisplay.vue');
      expect(found.definition?.onType).toBe('SpeciesMove');
      await expect(
        textAt(
          project.root,
          'src/components/MoveDisplay.vue',
          found.definition?.line ?? 0,
          found.definition?.column ?? 0,
        ),
      ).resolves.toContain('fragment MoveDisplay');

      const none = findFragmentReferences('NoSuchFragment', compiled.documents);
      expect(none.definition).toBeUndefined();
      expect(none.references).toEqual([]);
    } finally {
      await project.dispose();
    }
  });
});
