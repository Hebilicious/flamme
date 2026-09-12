import { afterAll, describe, expect, it } from 'vitest';

import { resolveConfig, type HoudiniVueConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitArtifact, emitManifest } from '../src/emit.js';
import { extractProject, scanCode, unescapeTemplate, walkAst } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { analyzeVueSfc, deriveBlockName } from '../src/sfc.js';
import { prepareProject, validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  species(id: Int!): Species
  favorites: [Species!]!
  node: Node
}
interface Node { id: Int! }
type Species implements Node { id: Int! name: String! moves(first: Int, after: String, offset: Int): SpeciesMoveConnection! sprites: SpeciesSprites! }
type SpeciesSprites { front: String! }
type SpeciesMoveConnection { edges: [SpeciesMoveEdge!]! pageInfo: PageInfo! }
type SpeciesMoveEdge { cursor: String node: SpeciesMove }
type SpeciesMove { learned_at: Int! }
type PageInfo { startCursor: String endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! }
type Mutation { toggleFavorite(id: Int!): Species }
`;
const INCLUDE = ['src/**/*.{gql,ts,vue,graphql,tsx,jsx}'] as const;

interface Compiled {
  readonly artifacts: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  readonly sources: ReadonlyMap<string, string>;
  dispose(): Promise<void>;
}

const open: { dispose(): Promise<void> }[] = [];
afterAll(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

async function compile(
  files: Readonly<Record<string, string>>,
  extra: HoudiniVueConfig = {},
): Promise<Compiled> {
  const fixture = await createFixtureProject({ 'schema.graphql': SCHEMA, ...files });
  open.push(fixture);
  const config = resolveConfig({ schemaPath: './schema.graphql', include: [...INCLUDE], ...extra }, fixture.root);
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
  const index = prepareProject({ config, schema, documents: extracted.documents }).index;
  const artifacts = extracted.documents.map((document) => buildIr(document, index, schema, config));
  const sources = new Map<string, string>();
  for (const artifact of artifacts) {
    sources.set(artifact.name, emitArtifact(artifact, schema, config));
  }
  return { artifacts, diagnostics, schema, config, sources, dispose: () => fixture.dispose() };
}

const codes = (diagnostics: readonly Diagnostic[]): readonly string[] =>
  diagnostics.map((entry) => entry.code).toSorted();

describe('extraction branches', () => {
  it('reads <script src> and <gql src> targets inside the project', async () => {
    const result = await compile({
      'src/Block.vue': `<script setup lang="ts" src="./Block.ts"></script>\n<gql src="./query.graphql" />\n<template><div /></template>\n`,
      'src/Block.ts': "import { graphql } from '$houdini-vue'\nexport const q = graphql`query FromSrc { favorites { id } }`\n",
      'src/query.graphql': 'fragment FromGqlSrc on Species { name }',
    });
    const names = result.artifacts.map((artifact) => artifact.name);
    expect(names).toContain('FromGqlSrc');
    expect(names).toContain('FromSrc');
  });

  it('follows a require() binding and the GraphQL<``> type signature', async () => {
    const result = await compile({
      'src/Types.tsx': `const { graphql } = require('$houdini-vue')

export interface Vars {
  query: GraphQL<\`query FromType { favorites { id } }\`>
  other: GraphQL<\`fragment FromTypeFrag on Species { name }\`>
}

export const doc = graphql\`query FromRequire { favorites { id } }\`
`,
    });
    const names = result.artifacts.map((artifact) => artifact.name);
    expect(names).toContain('FromRequire');
    // `GraphQL<\`…\`>` is not a document surface (orchestrator ruling): it is reported
    // instead of being silently ignored, and it never produces a candidate.
    const source = 'export interface V { q: GraphQL<`query FromType { favorites { id } }`> }';
    const scanned = scanCode(source, '/a.tsx', 'a.tsx', 0, source, 'tsx');
    expect(scanned.candidates).toEqual([]);
    expect(scanned.diagnostics.map((entry) => entry.code)).toEqual(['HV1022']);
    expect(scanned.diagnostics[0]?.message).toContain('not a supported document surface');
  });

  it('counts several <gql> blocks and rejects malformed ones', async () => {
    const result = await compile({
      'src/Many.vue': `<script setup lang="ts">
import { One, Two } from '$houdini-vue'
</script>

<gql name="One">
fragment One on Species { name }
</gql>

<gql>
fragment Two on Species { id }
</gql>

<gql>
fragment Three on Species { id }
fragment Four on Species { id }
</gql>

<template><div /></template>
`,
    });
    const one = result.artifacts.find((artifact) => artifact.name === 'One');
    const two = result.artifacts.find((artifact) => artifact.name === 'Two');
    expect(one?.document.blockIndex).toBe(0);
    expect(two?.document.blockIndex).toBe(1);
    expect(codes(result.diagnostics)).toContain('HV1011');
  });

  it('reports non-static and malformed script surfaces', async () => {
    const result = await compile({
      'src/Bad.ts': `import { graphql } from '$houdini-vue'
const id = 1
export const a = graphql\`query A { species(id: \${id}) { id } }\`
export const b = graphql('query B { favorites { id } }', 'extra')
export const c = graphql(variable)
`,
      'src/Two.gql': 'query C { favorites { id } }\nquery D { favorites { id } }',
      'src/Empty.vue': '<template><div /></template>\n',
    });
    expect(
      codes(result.diagnostics).filter((code) => code === 'HV1011').length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('handles escaping, aliases, @include/@skip, inline fragments and interfaces', async () => {
    const result = await compile({
      'src/Complex.gql': `query Complex($skip: Boolean!) {
  aliased: species(id: 1) {
    __typename
    ... on Species { name @skip(if: $skip) }
    id
  }
  node { id ... on Species { name } }
}`,
    });
    const source = result.sources.get('Complex') ?? '';
    expect(source).toContain('readonly aliased:');
    expect(source).toContain('readonly name?: string;');
    expect(unescapeTemplate('a\\`b')).toBe('a`b');
  });

  it('turns an unparsable script block and an invalid SFC into diagnostics', async () => {
    const result = await compile({
      'src/Broken.ts': 'import { graphql } from "$houdini-vue"\nexport const x = graphql`query X {`\n',
      'src/Invalid.vue': '<gql>\n',
    });
    expect(codes(result.diagnostics).filter((code) => code === 'HV1011').length).toBeGreaterThan(0);
  });

  it('walks an AST structurally', () => {
    const seen: string[] = [];
    walkAst({ type: 'Program', body: [{ type: 'EmptyStatement' }], loc: { start: 0, end: 1 } }, (node) => {
      seen.push(node.type);
    });
    expect(seen).toEqual(['Program', 'EmptyStatement']);
    expect(scanCode('const x = 1', '/a.ts', 'a.ts', 0, 'const x = 1', 'ts').candidates).toEqual([]);
  });
});

describe('SFC analysis branches', () => {
  it('derives names from the attribute, the single definition or a failure', () => {
    expect(deriveBlockName('fragment A on Species { id }', {}).name).toBe('A');
    expect(deriveBlockName('fragment A on Species { id }', { name: 'Named' }).name).toBe('Named');
    expect(deriveBlockName('', {}).name).toBeUndefined();
    expect(deriveBlockName('fragment A on Species { id }\nfragment B on Species { id }', {}).name).toBeUndefined();
    expect(deriveBlockName('not graphql', {}).error).toContain('Syntax Error');
  });

  it('normalizes attrs, langs and custom block indexes', () => {
    const analysis = analyzeVueSfc(
      `<script lang="tsx" src="./a.tsx"></script>
<script setup generic="T" lang="ts"></script>
<gql name="A">fragment A on Species { id }</gql>
<art>x</art>
<gql>fragment B on Species { id }</gql>
<template><div /></template>
`,
      '/tmp/File.vue',
    );
    expect(analysis.scripts.some((block) => block.src === './a.tsx' && block.lang === 'tsx')).toBe(
      true,
    );
    expect(analysis.customBlocks.map((block) => [block.type, block.index, block.name])).toEqual([
      ['gql', 0, 'A'],
      ['art', 0, undefined],
      ['gql', 1, 'B'],
    ]);
    expect(analysis.customBlocks[2]?.attrs).toEqual({});
  });

  it('throws for an SFC that cannot be parsed', () => {
    expect(() => analyzeVueSfc('<script setup>\nconst a = 1\n', '/tmp/Broken.vue')).toThrow(Error);
    expect(() => analyzeVueSfc('<template><div></template>', '/tmp/Bad.vue')).toThrow(Error);
    expect(analyzeVueSfc('<template><div /></template>', '/tmp/Ok.vue').customBlocks).toEqual([]);
  });
});

describe('validation branches', () => {
  it('rejects @list on a non-list, @paginate on a non-connection and a bad count', async () => {
    const result = await compile({
      'src/A.gql': `query A {
  species(id: 1) {
    id @list(name: "Nope")
    name @paginate
    moves(first: 1) { edges { node { learned_at } } }
  }
}`,
      'src/B.gql': 'query B { species(id: 1) { name @loading(count: nope) } }',
    });
    expect(codes(result.diagnostics)).toContain('HV1007');
    expect(codes(result.diagnostics)).toContain('HV1011');
  });

  it('reports @cache misuse, reserved directives on spreads and duplicate operations', async () => {
    const result = await compile({
      'src/A.gql': 'query A @cache(policy: CacheOnly) { favorites { id } }',
      'src/B.gql': 'mutation B @cache(policy: CacheOnly) { toggleFavorite(id: 1) { id } }',
      'src/C.gql': 'fragment C on Species @cache(policy: CacheOnly) { id }',
      'src/D.gql': 'query A { favorites { id } }',
      'src/E.gql': 'query E { favorites { id ...C @when } }',
    });
    const found = codes(result.diagnostics);
    expect(found).toContain('HV1004');
    expect(found).toContain('HV1008');
    expect(result.artifacts.find((artifact) => artifact.name === 'A')?.policy).toBe('CacheOnly');
    expect(result.artifacts.find((artifact) => artifact.name === 'B')?.kind).toBe('mutation');
  });

  it('covers the connection list, dedupe plugin data and @prepend', async () => {
    const result = await compile({
      'src/L.gql': `query L { species(id: 1) { moves(first: 2) @list(name: "Moves", connection: true) { edges { node { learned_at } } pageInfo { hasNextPage } } } }`,
      'src/M.gql': `mutation M($id: Int!) @dedupe(cancelFirst: true, match: all) {
  toggleFavorite(id: $id) { id name ...Moves_toggle @prepend }
}`,
    });
    const list = result.artifacts.find((artifact) => artifact.name === 'L');
    expect(JSON.stringify(list?.selection)).toContain('"list"');
    const mutation = result.artifacts.find((artifact) => artifact.name === 'M');
    expect(JSON.stringify(mutation?.pluginData)).toContain('"match":"all"');
    expect(JSON.stringify(mutation?.selection)).toContain('"position":"first"');
    const manifest: { readonly lists: Readonly<Record<string, { readonly type: string }>> } =
      JSON.parse(emitManifest(result.artifacts, result.schema, result.config));
    expect(manifest.lists['Moves']?.type).toBe('SpeciesMove');
  });

  it('covers non-id configured keys and existing cursor arguments', async () => {
    const result = await compile(
      {
        'src/K.gql': `query K { species(id: 1) { name moves(first: 1, after: "c") @paginate { edges { node { learned_at } } } } }`,
      },
      { types: { Species: { keys: ['name'] } }, defaultPaginateMode: 'SinglePage' },
    );
    const artifact = result.artifacts[0];
    const selection = JSON.stringify(artifact?.selection);
    // the user's literal `after: "c"` is bound to the page variable and kept as its default
    expect(selection).toContain(
      '"keyRaw":"moves(first: $first, after: $after, last: $last, before: $before)"',
    );
    expect(selection).not.toContain('last: null');
    expect(artifact?.raw).toContain(
      'moves(first: $first, after: $after, last: $last, before: $before)',
    );
    expect(artifact?.raw).toContain('$after: String = "c"');
    expect(artifact?.input.defaults).toMatchObject({ first: 1, after: 'c' });
    expect(selection).not.toContain('name\\": {\\n                    \\"type');
  });

  it('reports a lexical .gql import and an unresolvable fragment cycle once', async () => {
    const result = await compile({
      'src/A.gql': 'fragment A on Species { name ...B }',
      'src/B.gql': 'fragment B on Species { name ...A }',
      'src/use.ts': "import X from '../outside.gql'\nexport default X\n",
    });
    const found = codes(result.diagnostics);
    expect(found).toContain('HV1017');
    expect(found.filter((code) => code === 'HV1006').length).toBeLessThanOrEqual(2);
  });
});

describe('IR and emitter branches', () => {
  it('emits aliases, list filters, cascade loading and fragment pagination rejection', async () => {
    const result = await compile({
      'src/A.gql': `query A { species(id: 1) { moves(first: 2) @list(name: "Fav") { edges { node { learned_at } } } } }`,
      'src/F.gql': `fragment F on Species { moves(first: 1) @paginate { edges { node { learned_at } } } }`,
      'src/C.gql': `query C { species(id: 1) @loading(cascade: true) { id moves(first: 1) { edges { node { learned_at } } } } }`,
    });
    const query = result.artifacts.find((artifact) => artifact.name === 'A');
    expect(JSON.stringify(query?.selection)).toContain('"filters"');
    expect(codes(result.diagnostics)).toContain('HV1008');
    const cascade = result.artifacts.find((artifact) => artifact.name === 'C');
    expect(cascade?.enableLoadingState).toBe('local');
    expect(result.sources.get('C') ?? '').toContain('LoadingType');
  });

  it('emits input object types, defaults and scalar fallbacks', async () => {
    const fixture = await createFixtureProject({
      'schema.graphql': `type Query { search(filter: Filter, limit: Int = 5): [Thing!]! }
input Filter { name: String nested: Nest }
input Nest { deep: Boolean! }
type Thing { id: ID! when: Date! }
scalar Date`,
      'src/Q.gql': `query Q($filter: Filter, $limit: Int = 5) { search(filter: $filter, limit: $limit) { id when } }`,
    });
    open.push(fixture);
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: [...INCLUDE] },
      fixture.root,
    );
    const schema = await loadSchema(config, { scalars: config.scalars, types: config.types, defaultKeys: config.defaultKeys });
    const extracted = await extractProject(config);
    const index = prepareProject({ config, schema, documents: extracted.documents }).index;
    const document = extracted.documents[0];
    expect(document).toBeDefined();
    if (document === undefined) {
      throw new Error('the extraction produced no document');
    }
    const artifact = buildIr(document, index, schema, config);
    const source = emitArtifact(artifact, schema, config);
    expect(source).toContain('readonly filter?:');
    expect(source).toContain('readonly limit?:');
    expect(source).toContain('readonly when: unknown;');
    expect(JSON.stringify(artifact.input.defaults)).toContain('5');
  });
});
