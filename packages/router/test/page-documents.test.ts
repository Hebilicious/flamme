/**
 * Several documents on one route (the parity page's "several queries per page" gap).
 *
 * A page directory may declare more than one page document: `+page.gql` (or the configured
 * `routing.documentFile`) is the page's **primary** document, and `+page.<handle>.gql` declares an
 * additional one. Every declared query becomes its own loader on the route, in declaration order:
 * the primary first, then the named documents sorted by handle. A page reads the primary with
 * `usePageQuery()` and any document by handle with `usePageQuery({ document: '<handle>' })`.
 *
 * The single-document case is the pre-existing one and is byte-identical: no `handle` is emitted and
 * no document registry is declared.
 */
import { resolveConfig, type DocumentSurface, type RawDocument } from '@flamme/core';
import { parse } from 'graphql';
import { describe, expect, it } from 'vitest';

import { emitRoutesModule } from '../src/routes-module.js';
import { planRoutes, type PlannedLoader, type RoutePlan } from '../src/routes-plan.js';

const SCHEMA = 'type Query { species(id: Int): Species } type Species { id: ID }';

/** Builds one `RawDocument` the way `extractProject` would. */
function document(
  relativePath: string,
  name: string,
  raw: string,
  surface: DocumentSurface,
): RawDocument {
  return {
    name,
    kind: 'query',
    raw,
    file: `/app/${relativePath}`,
    relativePath,
    surface,
    offset: 0,
    start: 0,
    end: raw.length,
    sourceOffsets: [],
    ast: parse(raw),
    source: raw,
  };
}

/** One planned loader as the assertions below read it. */
function loaderTuple(loader: PlannedLoader): readonly unknown[] {
  return [loader.handle ?? null, loader.document, loader.surface, loader.source];
}

/** Plans a tree of `/app` with the router's own conventions and the given documents. */
function planOf(
  files: Readonly<Record<string, string>>,
  documents: readonly RawDocument[],
  routing?: Readonly<Record<string, unknown>>,
): RoutePlan {
  return planRoutes({
    config: resolveConfig(
      { schema: SCHEMA, include: ['src/**/*'], ...(routing === undefined ? {} : { routing }) },
      '/app',
    ),
    projectDir: '/app',
    runtimeDir: '/app/.flamme',
    files: { ...files },
    documents,
    artifacts: documents.map((entry) => entry.name),
  });
}

/** The species page, with a primary document and two named ones. */
function speciesPlan(): RoutePlan {
  return planOf(
    {
      '/app/src/pages/species.vue': '<template><p /></template>',
      '/app/src/pages/species/+page.gql': 'query Info($id: Int!) { species(id: $id) { id } }',
      '/app/src/pages/species/+page.evolution.gql':
        'query Evolution($id: Int!) { species(id: $id) { id } }',
      '/app/src/pages/species/+page.moves.gql': 'query Moves($id: Int!) { species(id: $id) { id } }',
    },
    [
      document(
        'src/pages/species/+page.gql',
        'Info',
        'query Info($id: Int!) { species(id: $id) { id } }',
        'file',
      ),
      document(
        'src/pages/species/+page.evolution.gql',
        'Evolution',
        'query Evolution($id: Int!) { species(id: $id) { id } }',
        'file',
      ),
      document(
        'src/pages/species/+page.moves.gql',
        'Moves',
        'query Moves($id: Int!) { species(id: $id) { id } }',
        'file',
      ),
    ],
  );
}

describe('several documents on one route', () => {
  it('plans one loader per declared document, primary first then handles sorted', () => {
    const route = speciesPlan().routes.find((entry) => entry.name === 'species');

    expect(route?.loaders.map(loaderTuple)).toEqual([
      [null, 'Info', 'file', 'src/pages/species.vue'],
      ['evolution', 'Evolution', 'file', 'src/pages/species.vue'],
      ['moves', 'Moves', 'file', 'src/pages/species.vue'],
    ]);
  });

  it('finds a named document beside the page or in the directory named after it', () => {
    // the `search/[term].vue` spelling reads `search/[term]/+page.gql`; a named document may sit in
    // either directory, and the page's own directory wins when both declare the same handle
    const plan = planOf(
      {
        '/app/src/pages/search/[term].vue': '<template><p /></template>',
        '/app/src/pages/search/[term]/+page.gql':
          'query Search($term: String!) { species(id: 1) { id } }',
        '/app/src/pages/search/[term]/+page.moves.gql':
          'query MovesHere($term: String!) { species(id: 1) { id } }',
        '/app/src/pages/search/+page.moves.gql': 'query MovesThere { species(id: 1) { id } }',
      },
      [
        document(
          'src/pages/search/[term]/+page.gql',
          'Search',
          'query Search($term: String!) { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/search/[term]/+page.moves.gql',
          'MovesHere',
          'query MovesHere($term: String!) { species(id: 1) { id } }',
          'file',
        ),
        document(
          'src/pages/search/+page.moves.gql',
          'MovesThere',
          'query MovesThere { species(id: 1) { id } }',
          'file',
        ),
      ],
    );
    const route = plan.routes.find((entry) => entry.name === 'search.[term]');

    expect(route?.loaders.map(loaderTuple)).toEqual([
      [null, 'Search', 'file', 'src/pages/search/[term].vue'],
      ['moves', 'MovesHere', 'file', 'src/pages/search/[term].vue'],
    ]);
  });

  it('derives the named pattern from the configured document file name', () => {
    const plan = planOf(
      {
        '/app/src/pages/species.vue': '<template><p /></template>',
        '/app/src/pages/species/+page.graphql': 'query Info { species(id: 1) { id } }',
        '/app/src/pages/species/+page.moves.graphql': 'query Moves { species(id: 1) { id } }',
      },
      [
        document('src/pages/species/+page.graphql', 'Info', 'query Info { species(id: 1) { id } }', 'file'),
        document(
          'src/pages/species/+page.moves.graphql',
          'Moves',
          'query Moves { species(id: 1) { id } }',
          'file',
        ),
      ],
      { documentFile: '+page.graphql' },
    );
    const route = plan.routes.find((entry) => entry.name === 'species');

    expect(route?.loaders.map((loader) => loader.handle ?? null)).toEqual([null, 'moves']);
  });

  it('keeps the FLM3004 warning for two documents on the primary surface only', () => {
    const plan = planOf(
      {
        '/app/src/pages/species.vue': '<template><p /></template>',
        '/app/src/pages/species/+page.gql': 'query Info { species(id: 1) { id } }',
        '/app/src/pages/species/+page.moves.gql': 'query Moves { species(id: 1) { id } }',
      },
      [
        document('src/pages/species.vue', 'Inline', 'query Inline { species(id: 1) { id } }', 'tag'),
        document('src/pages/species/+page.gql', 'Info', 'query Info { species(id: 1) { id } }', 'file'),
        document(
          'src/pages/species/+page.moves.gql',
          'Moves',
          'query Moves { species(id: 1) { id } }',
          'file',
        ),
      ],
    );
    const warnings = plan.warnings.filter((warning) => warning.code === 'FLM3004');

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('Inline');
    // the named document is a handle, not a competing primary surface
    expect(warnings[0]?.message).not.toContain('Moves');
    const route = plan.routes.find((entry) => entry.name === 'species');
    expect(route?.loaders.map((loader) => loader.handle ?? null)).toEqual([null, 'moves']);
  });

  it('still warns FLM3002 when a named document has no artifact', () => {
    const plan = planRoutes({
      config: resolveConfig({ schema: SCHEMA, include: ['src/**/*'] }, '/app'),
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      files: {
        '/app/src/pages/species.vue': '<template><p /></template>',
        '/app/src/pages/species/+page.gql': 'query Info { species(id: 1) { id } }',
        '/app/src/pages/species/+page.moves.gql': 'query Moves { species(id: 1) { id } }',
      },
      documents: [
        document('src/pages/species/+page.gql', 'Info', 'query Info { species(id: 1) { id } }', 'file'),
        document(
          'src/pages/species/+page.moves.gql',
          'Moves',
          'query Moves { species(id: 1) { id } }',
          'file',
        ),
      ],
      artifacts: ['Info'],
    });

    const warnings = plan.warnings.filter((warning) => warning.code === 'FLM3002');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('"Moves"');
  });
});

describe('the generated module for several documents', () => {
  it('emits a handle per named loader and a document registry', () => {
    const code = emitRoutesModule(speciesPlan()).code;

    expect(code).toContain("    name: 'species',");
    expect(code).toContain('      {');
    expect(code).toContain("        handle: 'evolution',");
    expect(code).toContain("        handle: 'moves',");
    // the primary loader entry is byte-identical to the single-document one
    expect(code).toContain('        load: (client) => createPageLoader(client, DocInfo, []),');
    expect(code).toContain('  interface FlammeGeneratedPageDocuments {');
    expect(code).toContain('    readonly evolution: PageData<typeof DocEvolution>');
    expect(code).toContain('    readonly moves: PageData<typeof DocMoves>');
    expect(code).toContain('  interface FlammeGeneratedRouteDocuments {');
    expect(code).toContain(
      '    readonly species: readonly [PageData<typeof DocInfo>, PageData<typeof DocEvolution>, PageData<typeof DocMoves>]',
    );
  });

  it('emits no handle and no document registry for a single-document route', () => {
    const plan = planOf(
      {
        '/app/src/pages/species.vue': '<template><p /></template>',
        '/app/src/pages/species/+page.gql': 'query Info { species(id: 1) { id } }',
      },
      [document('src/pages/species/+page.gql', 'Info', 'query Info { species(id: 1) { id } }', 'file')],
    );
    const code = emitRoutesModule(plan).code;

    expect(code).not.toContain('handle:');
    expect(code).not.toContain('FlammeGeneratedPageDocuments');
    expect(code).not.toContain('FlammeGeneratedRouteDocuments');
  });
});
