import { afterAll, describe, expect, it } from 'vitest';

import { type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { scanCode, unescapeTemplate, walkAst } from '../src/extract.js';
import type { IrDocument } from '../src/ir.js';
import { analyzeVueSfc } from '../src/sfc.js';
import { compileFixture, type CompiledFixture } from './harness.js';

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
  /** The generated `artifacts/<name>.ts` modules, by document name. */
  readonly sources: ReadonlyMap<string, string>;
  /** One generated file's bytes, relative to `runtimeDir`. */
  file(path: string): string;
  dispose(): Promise<void>;
}

const open: CompiledFixture[] = [];
afterAll(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<Compiled> {
  const compiled = await compileFixture(
    { 'schema.graphql': SCHEMA, ...files },
    { include: [...INCLUDE], ...extra },
  );
  open.push(compiled);
  const sources = new Map<string, string>();
  for (const [path, contents] of compiled.tree) {
    if (path.startsWith('artifacts/') && path.endsWith('.ts')) {
      sources.set(path.slice('artifacts/'.length, -'.ts'.length), contents);
    }
  }
  return {
    artifacts: compiled.documents,
    diagnostics: compiled.diagnostics,
    sources,
    file: (path: string): string => compiled.file(path),
    dispose: () => compiled.dispose(),
  };
}

const codes = (diagnostics: readonly Diagnostic[]): readonly string[] =>
  diagnostics.map((entry) => entry.code).toSorted();

describe('extraction branches', () => {
  it('reads a <script src> target inside the project', async () => {
    const result = await compile({
      'src/Block.vue': `<script lang="ts" src="./Block.ts"></script>\n<template><div /></template>\n`,
      // The component's script block comes from `src/Block.ts`: the walk follows the `src`
      // attribute and compiles the fragment it declares. An *operation* in a component script is
      // `FLM1027` now, so the src target carries the fragment and the colocated document the query.
      'src/Block.ts': "import { graphql } from '$flamme'\nexport const q = graphql`fragment FromSrc on Species { name }`\n",
      'src/query.graphql': 'query FromGqlSrc { favorites { id ...FromSrc } }',
    });
    const names = result.artifacts.map((artifact) => artifact.name);
    expect(names).toContain('FromGqlSrc');
    expect(names).toContain('FromSrc');
  });

  it('follows a require() binding for the graphql tag', async () => {
    const result = await compile({
      'src/Types.tsx': `const { graphql } = require('$flamme')

export const doc = graphql\`query FromRequire { favorites { id } }\`
`,
    });
    const names = result.artifacts.map((artifact) => artifact.name);
    expect(names).toContain('FromRequire');
  });

  it('rejects the GraphQL<``> type signature instead of ignoring it', async () => {
    // `GraphQL<\`…\`>` is not a document surface (orchestrator ruling): it is reported instead of
    // being silently ignored, and it never produces a candidate. The scanner reports it, and the
    // compiler fails the project with the same code.
    const source = 'export interface V { q: GraphQL<`query FromType { favorites { id } }`> }';
    const scanned = scanCode(source, '/a.tsx', 'a.tsx', 0, source, 'tsx');
    expect(scanned.candidates).toEqual([]);
    expect(scanned.diagnostics.map((entry) => entry.code)).toEqual(['FLM1022']);
    expect(scanned.diagnostics[0]?.message).toContain('not a supported document surface');

    const result = await compile({
      'src/Types.tsx': `const { graphql } = require('$flamme')

export interface Vars {
  query: GraphQL<\`query FromType { favorites { id } }\`>
  other: GraphQL<\`fragment FromTypeFrag on Species { name }\`>
}

export const doc = graphql\`query FromRequire { favorites { id } }\`
`,
    });
    const found = result.diagnostics.filter((entry) => entry.code === 'FLM1022');
    expect(found).toHaveLength(2);
    expect(found[0]?.message).toContain('not a supported document surface');
    expect(result.artifacts.map((artifact) => artifact.name)).not.toContain('FromType');
  });

  it('reads several colocated fragments from one component', async () => {
    const result = await compile({
      'src/Many.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const one = graphql\`fragment One on Species { name }\`
const two = graphql\`fragment Two on Species { id }\`
</script>

<template><div /></template>
`,
      'src/Use.gql': 'query Use { favorites { id ...One ...Two } }',
    });
    const one = result.artifacts.find((artifact) => artifact.name === 'One');
    const two = result.artifacts.find((artifact) => artifact.name === 'Two');
    expect(one?.document.surface).toBe('script');
    expect(two?.document.surface).toBe('script');
  });

  it('rejects a tag that declares two documents', async () => {
    const result = await compile({
      'src/Many.vue': `<script setup lang="ts">
import { graphql } from '$flamme'

const one = graphql\`fragment One on Species { name }\`
const two = graphql\`fragment Two on Species { id }\`
const three = graphql\`fragment Three on Species { id }
fragment Four on Species { id }\`
</script>

<template><div /></template>
`,
    });
    // Two definitions in one tag is FLM1011, and `Three`/`Four` produce no artifact. An error
    // fails the whole run, so the malformed tag is compiled on its own: the oracle emitted the
    // sibling documents anyway, the compiler emits none.
    expect(codes(result.diagnostics)).toContain('FLM1011');
    expect(result.artifacts.some((artifact) => artifact.name === 'Three')).toBe(false);
  });

  it('reports non-static and malformed script surfaces', async () => {
    const result = await compile({
      'src/Bad.ts': `import { graphql } from '$flamme'
const id = 1
export const a = graphql\`query A { species(id: \${id}) { id } }\`
export const b = graphql('query B { favorites { id } }', 'extra')
export const c = graphql(variable)
`,
      'src/Two.gql': 'query C { favorites { id } }\nquery D { favorites { id } }',
      'src/Empty.vue': '<template><div /></template>\n',
    });
    expect(
      codes(result.diagnostics).filter((code) => code === 'FLM1011').length,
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
      'src/Broken.ts': 'import { graphql } from "$flamme"\nexport const x = graphql`query X {`\n',
      'src/Invalid.vue': '<script setup>\n',
    });
    expect(codes(result.diagnostics).filter((code) => code === 'FLM1011').length).toBeGreaterThan(0);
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
  it('normalizes attrs and langs on script blocks', () => {
    const analysis = analyzeVueSfc(
      `<script lang="tsx">export const b = 2</script>
<script setup generic="T" lang="ts">const a = 1</script>
<art>x</art>
<template><div /></template>
`,
      '/tmp/File.vue',
    );
    expect(analysis.scripts.map((block) => block.kind)).toEqual(['setup', 'script']);
    expect(analysis.scripts.map((block) => block.lang)).toEqual(['ts', 'tsx']);
    expect(analysis.scripts[0]?.attrs).toMatchObject({ generic: 'T', lang: 'ts', setup: true });
  });

  it('reads a src script block', () => {
    const sourced = analyzeVueSfc(
      `<script lang="tsx" src="./a.tsx"></script>
<template><div /></template>
`,
      '/tmp/Src.vue',
    );
    expect(sourced.scripts[0]).toMatchObject({ kind: 'script', lang: 'tsx', src: './a.tsx' });
  });

  it('throws for an SFC that cannot be parsed', () => {
    expect(() => analyzeVueSfc('<script setup>\nconst a = 1\n', '/tmp/Broken.vue')).toThrow(Error);
    expect(() => analyzeVueSfc('<template><div></template>', '/tmp/Bad.vue')).toThrow(Error);
    expect(analyzeVueSfc('<template><div /></template>', '/tmp/Ok.vue').scripts).toEqual([]);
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
    expect(codes(result.diagnostics)).toContain('FLM1007');
    expect(codes(result.diagnostics)).toContain('FLM1011');
  });

  it('reports @cache misuse, reserved directives on spreads and duplicate operations', async () => {
    // The valid pair, so the policy and the kind are observable: an error anywhere fails the run.
    const valid = await compile({
      'src/A.gql': 'query A @cache(policy: CacheOnly) { favorites { id } }',
      'src/B.gql': 'mutation B @cache(policy: CacheOnly) { toggleFavorite(id: 1) { id } }',
    });
    expect(valid.artifacts.find((artifact) => artifact.name === 'A')?.policy).toBe('CacheOnly');
    expect(valid.artifacts.find((artifact) => artifact.name === 'B')?.kind).toBe('mutation');

    const result = await compile({
      'src/A.gql': 'query A @cache(policy: CacheOnly) { favorites { id } }',
      'src/C.gql': 'fragment C on Species @cache(policy: CacheOnly) { id }',
      'src/D.gql': 'query A { favorites { id } }',
      'src/E.gql': 'query E { favorites { id ...C @allLists } }',
    });
    const found = codes(result.diagnostics);
    expect(found).toContain('FLM1004');
    expect(found).toContain('FLM1008');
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
      JSON.parse(result.file('manifest.json'));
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
    expect(found).toContain('FLM1017');
    expect(found.filter((code) => code === 'FLM1006').length).toBeLessThanOrEqual(2);
  });
});

describe('IR and emitter branches', () => {
  it('emits aliases, list filters, cascade loading and a paginated fragment', async () => {
    const result = await compile({
      'src/A.gql': `query A { species(id: 1) { moves(first: 2) @list(name: "Fav") { edges { node { learned_at } } } } }`,
      'src/F.gql': `fragment F on Species { moves(first: 1) @paginate { edges { node { learned_at } } } }`,
      'src/G.gql': `query G { species(id: 1) { ...F } }`,
      'src/C.gql': `query C { species(id: 1) @loading(cascade: true) { id moves(first: 1) { edges { node { learned_at } } } } }`,
    });
    const query = result.artifacts.find((artifact) => artifact.name === 'A');
    expect(JSON.stringify(query?.selection)).toContain('"filters"');
    const cascade = result.artifacts.find((artifact) => artifact.name === 'C');
    expect(cascade?.enableLoadingState).toBe('local');
    expect(result.sources.get('C') ?? '').toContain('LoadingType');
    // `@paginate` inside a fragment definition is compiled into a companion query, so the old
    // `FLM1008` "fragment pagination rejection" assertion is gone: the fragment compiles.
    const fragment = result.artifacts.find((artifact) => artifact.name === 'F');
    expect(fragment?.paginated).toEqual([['moves']]);
    expect(fragment?.paginationCompanion).toBe('F_Pagination_Query');
  });

  it('emits input object types, defaults and scalar fallbacks', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': `type Query { search(filter: Filter, limit: Int = 5): [Thing!]! }
input Filter { name: String nested: Nest }
input Nest { deep: Boolean! }
type Thing { id: ID! when: Date! }
scalar Date`,
        'src/Q.gql': `query Q($filter: Filter, $limit: Int = 5) { search(filter: $filter, limit: $limit) { id when } }`,
      },
      { include: [...INCLUDE] },
    );
    open.push(compiled);
    const artifact = compiled.document('Q');
    const source = compiled.artifact('Q');
    expect(source).toContain('readonly filter?:');
    expect(source).toContain('readonly limit?:');
    expect(source).toContain('readonly when: unknown;');
    expect(JSON.stringify(artifact.input.defaults)).toContain('5');
  });
});
