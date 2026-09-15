import { describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitAmbient, emitArtifact, emitEnums, emitIndex, emitInputs, emitManifest } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { indexProject, validateProject } from '../src/validate.js';
import { createFixtureProject, readFixtureSchema } from './fixtures.js';

/** Compiles `documents` (path → text) and returns the artifacts plus diagnostics. */
async function compile(
  documents: Readonly<Record<string, string>>,
  extra: Readonly<Record<string, unknown>> = {},
  schemaSdl?: string,
): Promise<{
  readonly artifacts: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  dispose(): Promise<void>;
}> {
  const fixture = await createFixtureProject({
    'schema.graphql': schemaSdl ?? (await readFixtureSchema()),
    ...documents,
  });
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
    ...validateProject({
      config,
      schema,
      documents: extracted.documents,
      imports: extracted.imports,
      importedNames: extracted.importedNames,
    }),
  ];
  const index = indexProject(extracted.documents, schema, []);
  const artifacts = extracted.documents.map((document) => buildIr(document, index, schema, config));
  return { artifacts, diagnostics, schema, config, dispose: () => fixture.dispose() };
}

/** The compiled artifact named `name`, or the only artifact when `name` is omitted. */
function artifactOf(result: { readonly artifacts: readonly IrDocument[] }, name?: string): IrDocument {
  const found =
    name === undefined
      ? result.artifacts[0]
      : result.artifacts.find((artifact) => artifact.name === name);
  if (found === undefined) {
    throw new Error(
      name === undefined ? 'no artifacts were compiled' : `no artifact named "${name}"`,
    );
  }
  return found;
}

const SPECIES_SCHEMA = `type Query {
  species(id: Int!): Species
  search(filter: SpeciesFilter): [Species!]!
}
type Species { id: Int! name: String! favorite: Boolean! sprites: SpeciesSprites! }
type SpeciesSprites { front: String! back: String }
type Mutation { toggle(id: Int!): Species }
input SpeciesFilter { name: String types: [Type!] }
enum Type { Grass Fire }
`;

describe('emitter', () => {
  it('emits a compiling artifact for a plain query, with only the used imports', async () => {
    const result = await compile({ 'src/A.gql': 'query A { species(id: 1) { id name } }' });
    const source = emitArtifact(artifactOf(result), result.schema, result.config);
    expect(source).toContain("import type { Artifact } from '@flamme/runtime'");
    expect(source).not.toContain('LoadingType');
    expect(source).toContain('query A {');
    expect(source).toContain('export type A$result = {');
    expect(source).toContain('export type A$unmasked = {');
    expect(source).toContain('export type A$input = Record<string, never>;');
    expect(source).toContain('export default document');
    expect(source.endsWith('\n')).toBe(true);
    expect(result.diagnostics).toEqual([]);
    await result.dispose();
  });

  it('imports enum unions from the generated graphql/enums module', async () => {
    const result = await compile(
      { 'src/T.gql': 'query T { species(id: 1) { id } }' },
      {},
      SPECIES_SCHEMA,
    );
    const source = emitArtifact(artifactOf(result), result.schema, result.config);
    expect(source).toContain("import type { Artifact } from '@flamme/runtime'");
    expect(emitEnums(result.schema)).toContain("export type Type$options =");
    expect(emitEnums(result.schema)).toContain("| \"Grass\"");
    expect(emitInputs(result.schema)).toContain('export interface SpeciesFilter');
    expect(emitInputs(result.schema)).toContain('readonly types?: ReadonlyArray<Type$options> | null;');
    await result.dispose();
  });

  it('emits custom scalar imports and falls back to unknown', async () => {
    const result = await compile(
      { 'src/S.gql': 'query S { species(id: 1) { id stats price } }' },
      {
        scalars: {
          Map: { type: 'ReadonlyMap<string, unknown>', module: 'immutable' },
          Decimal: { type: 'Decimal', module: 'decimal.js', default: true },
        },
      },
      'type Query { species(id: Int!): Thing }\nscalar Map\nscalar Decimal\ntype Thing { id: ID! stats: Map! price: Decimal! }',
    );
    const source = emitArtifact(artifactOf(result), result.schema, result.config);
    expect(source).toContain("import type Decimal from 'decimal.js'");
    expect(source).not.toContain("from 'immutable'");
    expect(source).toContain('readonly stats: ReadonlyMap<string, unknown>;');
    expect(source).toContain('readonly price: Decimal;');
    await result.dispose();
  });

  it('emits a loading union, a $key without the frame discriminant and $optimistic', async () => {
    const result = await compile({
      'src/Info.gql': `query Info($id: Int! = 1) @loading {
  species(id: $id) { id name ...Sprites }
}`,
      'src/Sprites.gql': 'fragment Sprites on Species @loading { sprites { front } }',
      'src/M.gql': 'mutation M($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    });
    const info = emitArtifact(artifactOf(result), result.schema, result.config);
    expect(info).toContain('readonly " $loadingFrame"?: undefined;');
    expect(info).toContain('readonly " $loadingFrame": true;');
    expect(info).toContain('readonly id?: number;');
    const fragment = emitArtifact(
      artifactOf(result, 'Sprites'),
      result.schema,
      result.config,
    );
    const keyBlock = fragment.slice(
      fragment.indexOf('export type Sprites$key'),
      fragment.indexOf('export type Sprites$data'),
    );
    expect(keyBlock).toContain('readonly Sprites: FragmentRef;');
    expect(keyBlock).not.toContain('$loadingFrame');
    expect(fragment).toContain('readonly id: LoadingType | number;');
    const mutation = emitArtifact(
      artifactOf(result, 'M'),
      result.schema,
      result.config,
    );
    expect(mutation).toContain('export type M$optimistic = {');
    expect(mutation).not.toContain('policy');
    await result.dispose();
  });

  it('marks @include fields optional and records the directive', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q($with: Boolean!) { species(id: 1) { id name @include(if: $with) } }',
    });
    const artifact = artifactOf(result);
    const source = emitArtifact(artifact, result.schema, result.config);
    expect(source).toContain('readonly name?: string;');
    expect(JSON.stringify(artifact.selection)).toContain('"include"');
    await result.dispose();
  });

  it('emits list metadata and mutation operations', async () => {
    const result = await compile({
      'src/F.gql':
        'query F { favorites @list(name: "Found", connection: false) { id name } }',
      'src/M.gql':
        'mutation M($id: Int!) { toggleFavorite(id: $id) { species { id ...Found_toggle } } }',
    });
    const favorites = emitArtifact(artifactOf(result), result.schema, result.config);
    expect(favorites).toContain('"list"');
    expect(favorites).toContain('"name": "Found"');
    const mutation = artifactOf(result, 'M');
    expect(JSON.stringify(mutation.selection)).toContain('"action":"toggle"');
    await result.dispose();
  });

  it('emits Infinite pagination metadata', async () => {
    const result = await compile({
      'src/P.gql': `query P { species(id: 1) { id moves(first: 2) @paginate(mode: Infinite, name: "Paged_emit_test") { edges { node { learned_at } } pageInfo { hasNextPage } } } }`,
    });
    const artifact = artifactOf(result);
    expect(JSON.stringify(artifact.selection)).toContain('::paginated');
    expect(JSON.stringify(artifact.selection)).toContain('"updates"');
    await result.dispose();
  });

  it('inlines a @mask_disable spread into the parent result', async () => {
    const result = await compile({
      'src/Q.gql': 'query Q { species(id: 1) { id ...Sprites @mask_disable } }',
      'src/S.gql': 'fragment Sprites on Species { name }',
    });
    const artifact = artifactOf(result);
    const source = emitArtifact(artifact, result.schema, result.config);
    expect(source).toContain('readonly name: string;');
    expect(result.diagnostics).toEqual([]);
    await result.dispose();
  });

  it('emits the barrel, ambient declarations and the manifest', async () => {
    const result = await compile({
      'src/Info.gql': 'query Info { species(id: 1) { id } }',
      'src/Fav.gql': 'fragment Fav on Species { name }',
    });
    const index = emitIndex(result.artifacts);
    expect(index).toContain("export { default as Info } from './artifacts/Info'");
    expect(index).toContain('export interface DocumentMap');
    expect(index).toContain('export function graphql<T extends keyof DocumentMap>');
    const ambient = emitAmbient(result.artifacts);
    expect(ambient).toContain("declare module '*/Info.gql'");
    // both document extensions are declared by default, so `import Info from './Info.graphql'`
    // resolves to the same artifact the `.gql` spelling does
    expect(ambient).toContain("declare module '*/Info.graphql'");
    expect(ambient).not.toContain('Fav.gql');
    // a narrowed or extended list is exactly what the declarations follow
    const narrowed = emitAmbient(result.artifacts, ['.gql']);
    expect(narrowed).toContain("declare module '*/Info.gql'");
    expect(narrowed).not.toContain('Info.graphql');
    const extended = emitAmbient(result.artifacts, ['.gql', '.graphql', '.graphqls']);
    expect(extended).toContain("declare module '*/Info.graphqls'");
    const manifest: {
      readonly documents: readonly { readonly name: string }[];
      readonly fragments: Readonly<Record<string, string>>;
      readonly compiler: string;
    } = JSON.parse(emitManifest(result.artifacts, result.schema, result.config));
    expect(manifest.documents.map((entry) => entry.name).toSorted()).toEqual(['Fav', 'Info']);
    expect(manifest.fragments['Fav']).toBe('Species');
    expect(manifest.compiler).toMatch(/^\d/);
    await result.dispose();
  });

  it('emits the schema with the compiler directives and reports none twice', async () => {
    const result = await compile(
      { 'src/A.gql': 'query A { species(id: 1) { id } }' },
      {},
      'type Query { species(id: Int!): Thing }\ntype Thing { id: ID! }',
    );
    const schemaFile = (await import('../src/emit.js')).emitSchemaFile(result.schema);
    expect(schemaFile).toContain('directive @key(fields: [String!]!) on OBJECT | INTERFACE');
    expect(schemaFile).not.toContain('repeatable');
    await result.dispose();
  });
});
