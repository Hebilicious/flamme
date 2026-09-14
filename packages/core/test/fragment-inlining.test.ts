/**
 * Defect fixes: a spread's fields are inlined into the parent selection so the
 * cache can write them (§3.5), and `visible` marks exactly the compiler-injected
 * fields. The last test proves the cache write/read round trip with no
 * `registerFragment` call.
 */

import { Cache } from '@flamme/runtime';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitArtifact } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { prepareProject, validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  species(id: Int!): Species
  favorites: [Species!]!
}
type Species { id: Int! name: String! favorite: Boolean! sprites: SpeciesSprites! moves(first: Int, after: String): SpeciesMoveConnection! }
type SpeciesSprites { front: String! back: String }
type SpeciesMoveConnection { edges: [SpeciesMoveEdge!]! pageInfo: PageInfo! }
type SpeciesMoveEdge { cursor: String node: SpeciesMove }
type SpeciesMove { learned_at: Int! }
type PageInfo { startCursor: String endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! }
`;

const open: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

interface Compiled {
  readonly artifacts: readonly IrDocument[];
  readonly fragment: IrDocument;
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  dispose(): Promise<void>;
}

async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
  fragmentName = 'SpeciesInfo',
): Promise<Compiled> {
  const fixture = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  open.push(fixture);
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'], ...extra },
    fixture.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  const diagnostics: Diagnostic[] = [
    ...extracted.diagnostics,
    ...validateProject({ config, schema, documents: extracted.documents }),
  ];
  const index = prepareProject({ config, schema, documents: extracted.documents }).index;
  const artifacts = extracted.documents.map((document) => buildIr(document, index, schema, config));
  const fragment = artifacts.find((artifact) => artifact.name === fragmentName);
  if (fragment === undefined) {
    throw new Error(`missing fragment ${fragmentName}`);
  }
  return {
    artifacts,
    fragment,
    diagnostics,
    schema,
    config,
    dispose: () => fixture.dispose(),
  };
}

const SPECIES_INFO = 'fragment SpeciesInfo on Species { name sprites { front } }';

/** The operation artifact named `Q` (artifact order is by source path). */
function queryArtifact(result: Compiled, name = 'Q'): IrDocument {
  const artifact = result.artifacts.find((entry) => entry.name === name);
  if (artifact === undefined) {
    throw new Error(`missing artifact ${name}`);
  }
  return artifact;
}

/** The `species` field of a compiled query document. */
function speciesField(artifact: IrDocument): NonNullable<IrDocument['selection']['fields']>[string] {
  const field = artifact.selection.fields?.['species'];
  if (field === undefined) {
    throw new Error('missing species field');
  }
  return field;
}

describe('fragment field inlining', () => {
  it('inlines a masked spread with visible: false and keeps raw as a spread', async () => {
    const result = await compile({
      'src/Q.gql': `query Q { species(id: 1) { id ...SpeciesInfo } }`,
      'src/F.gql': SPECIES_INFO,
    });
    expect(result.diagnostics).toEqual([]);
    const species = speciesField(queryArtifact(result));
    expect(species.selection?.fragments?.['SpeciesInfo']).toEqual({ arguments: {} });
    expect(species.selection?.fields?.['name']).toMatchObject({ visible: false, keyRaw: 'name' });
    expect(species.selection?.fields?.['sprites']).toMatchObject({ visible: false });
    // Nested depth too: `front` is not a visible field of the parent's read.
    expect(
      species.selection?.fields?.['sprites']?.selection?.fields?.['front'],
    ).toMatchObject({ visible: false });
    // The parent's own field stays visible.
    expect(species.selection?.fields?.['id']).toMatchObject({ visible: true });
    // `raw` still carries the spread, never the inlined text.
    const artifact = queryArtifact(result);
    expect(artifact.raw).toContain('...SpeciesInfo');
    // Only the operation is printed with the spread; the fragment definition it
    // pulls in carries the fields, as before.
    expect(artifact.raw.slice(0, artifact.raw.indexOf('\n\nfragment '))).not.toContain('sprites');
  });

  it('keeps an @mask_disable spread visible at every depth', async () => {
    const result = await compile({
      'src/Q.gql': `query Q { species(id: 1) { id ...SpeciesInfo @mask_disable } }`,
      'src/F.gql': SPECIES_INFO,
    });
    const species = speciesField(queryArtifact(result));
    expect(species.selection?.fields?.['name']).toMatchObject({ visible: true });
    expect(
      species.selection?.fields?.['sprites']?.selection?.fields?.['front'],
    ).toMatchObject({ visible: true });
  });

  it('honours a project that disables masking by default', async () => {
    const result = await compile(
      {
        'src/Q.gql': 'query Q { species(id: 1) { id ...SpeciesInfo } }',
        'src/F.gql': SPECIES_INFO,
      },
      { defaultFragmentMasking: 'disable' },
    );
    expect(speciesField(queryArtifact(result)).selection?.fields?.['name']).toMatchObject(
      { visible: true },
    );
    const forced = await compile(
      {
        'src/Q.gql': 'query Q { species(id: 1) { id ...SpeciesInfo @mask_enable } }',
        'src/F.gql': SPECIES_INFO,
      },
      { defaultFragmentMasking: 'disable' },
    );
    expect(speciesField(queryArtifact(forced)).selection?.fields?.['name']).toMatchObject(
      { visible: false },
    );
  });

  it('inlines a two-level spread at both depths', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { species(id: 1) { id ...SpeciesInfo } }',
      'src/F.gql': 'fragment SpeciesInfo on Species { name ...SpriteInfo }',
      'src/G.gql': 'fragment SpriteInfo on Species { sprites { front } }',
    });
    const species = speciesField(queryArtifact(result));
    expect(species.selection?.fields?.['name']).toMatchObject({ visible: false });
    expect(species.selection?.fields?.['sprites']).toMatchObject({ visible: false });
    expect(species.selection?.fragments?.['SpriteInfo']).toBeDefined();
    expect(species.selection?.fragments?.['SpeciesInfo']).toBeDefined();
  });

  it('inlines a fragment used twice at different depths both times', async () => {
    const result = await compile({
      'src/Q.gql': `query Q { species(id: 1) { id ...SpeciesInfo moves(first: 1) { edges { node { learned_at } } } } favorites { id ...SpeciesInfo } }`,
      'src/F.gql': SPECIES_INFO,
    });
    const artifact = queryArtifact(result);
    const species = speciesField(artifact);
    expect(species.selection?.fields?.['sprites']).toMatchObject({ visible: false });
    const favorites = artifact.selection.fields?.['favorites'];
    const element = favorites?.selection?.fields;
    expect(element?.['sprites']).toMatchObject({ visible: false });
    expect(element?.['name']).toMatchObject({ visible: false });
    expect(favorites?.selection?.fragments?.['SpeciesInfo']).toBeDefined();
  });

  it('keeps masked fields out of $result and inside $unmasked', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { species(id: 1) { id ...SpeciesInfo } }',
      'src/F.gql': SPECIES_INFO,
    });
    const source = emitArtifact(queryArtifact(result), result.schema, result.config);
    const masked = source.slice(
      source.indexOf('export type Q$result'),
      source.indexOf('export type Q$input'),
    );
    const unmasked = source.slice(
      source.indexOf('export type Q$unmasked'),
      source.indexOf('const document:'),
    );
    expect(masked).not.toContain('readonly sprites');
    expect(masked).toContain('readonly " $fragments"');
    expect(unmasked).toContain('readonly sprites');
    expect(unmasked).toContain('readonly front: string;');
  });

  it('marks a user-selected pageInfo visible and an injected one invisible', async () => {
    const user = await compile({
      'src/Q.gql': `query Q { species(id: 1) { id moves(first: 1) @paginate(name: "Paged_fragment_inlining_test") { edges { node { learned_at } } pageInfo { hasNextPage hasPreviousPage } } } }`,
      'src/F.gql': SPECIES_INFO,
    });
    const moves = speciesField(queryArtifact(user)).selection?.fields?.['moves'];
    expect(moves?.selection?.fields?.['pageInfo']).toMatchObject({ visible: true });
    expect(
      moves?.selection?.fields?.['pageInfo']?.selection?.fields?.['hasNextPage'],
    ).toMatchObject({ visible: true });
    expect(
      moves?.selection?.fields?.['pageInfo']?.selection?.fields?.['endCursor'],
    ).toMatchObject({ visible: false });
    expect(moves?.selection?.fields?.['edges']?.selection?.fields?.['cursor']).toMatchObject({
      visible: false,
    });

    const injected = await compile({
      'src/Q2.gql':
        'query Q2 { species(id: 1) { id moves(first: 1) @paginate(name: "Paged_fragment_inlining_test") { edges { node { learned_at } } } } }',
      'src/F2.gql': SPECIES_INFO,
    });
    const injectedMoves = speciesField(queryArtifact(injected, 'Q2')).selection?.fields?.['moves'];
    expect(injectedMoves?.selection?.fields?.['pageInfo']).toMatchObject({ visible: false });
    expect(
      injectedMoves?.selection?.fields?.['pageInfo']?.selection?.fields?.['hasNextPage'],
    ).toMatchObject({ visible: false });
  });

  it('records @loading on the spread and merges nested selections', async () => {
    const result = await compile({
      'src/Q.gql':
        'query Q { species(id: 1) { id sprites { back } ...SpeciesInfo @loading } }',
      'src/F.gql': SPECIES_INFO,
    });
    const species = speciesField(queryArtifact(result));
    expect(species.selection?.fragments?.['SpeciesInfo']).toEqual({
      arguments: {},
      loading: true,
    });
    // The parent selected `sprites` first; the spread's nested selection merges in.
    const sprites = species.selection?.fields?.['sprites'];
    expect(sprites?.visible).toBe(true);
    expect(Object.keys(sprites?.selection?.fields ?? {}).toSorted()).toEqual([
      '__typename',
      'back',
      'front',
    ]);
    expect(sprites?.selection?.fields?.['front']).toMatchObject({ loading: { kind: 'value' } });
  });

  it('inlines a fragment spread inside a nested list element', async () => {
    const result = await compile({
      'src/Q.gql':
        'query Q { favorites { id ...SpeciesInfo } }',
      'src/F.gql': SPECIES_INFO,
    });
    const element = queryArtifact(result).selection.fields?.['favorites']?.selection?.fields;
    expect(element?.['name']).toMatchObject({ visible: false });
    expect(element?.['sprites']?.selection?.fields?.['front']).toMatchObject({ visible: false });
  });

  it('writes a query response and reads the fragment fields with no registerFragment', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { species(id: 1) { id ...SpeciesInfo } }',
      'src/F.gql': SPECIES_INFO,
    });
    const query = queryArtifact(result);
    const cache = new Cache({ keys: result.schema.keyFields });
    const written = cache.write({
      selection: query.selection,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          name: 'Bulbasaur',
          sprites: { front: 'front.png' },
        },
      },
    });

    // The parent's masked read hides the spread's fields...
    const masked = cache.read<{ readonly species: Record<string, unknown> }>({
      selection: query.selection,
    });
    expect(masked.data?.species?.['name']).toBeUndefined();
    expect(masked.data?.species?.[' $fragments']).toBeDefined();

    // ...and the fragment's own selection reads them straight out of the record.
    const parent = written.records.find((record) => record.startsWith('Species:')) ?? '';
    const fragmentRead = cache.read<{ readonly name: string; readonly sprites: { readonly front: string } }>(
      { selection: result.fragment.selection, parent },
    );
    expect(fragmentRead.data?.name).toBe('Bulbasaur');
    expect(fragmentRead.data?.sprites.front).toBe('front.png');
    expect(fragmentRead.partial).toBe(false);
  });
});
