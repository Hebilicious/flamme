import { symlink } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { FlammeConfig } from '../src/config.js';
import { walkFiles } from '../src/glob.js';
import { createFixtureProject } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const SCHEMA = `type Query { favorites: [Species!]! nested: [[Int!]!]! }
type Species { id: ID! name: String! }
type Subscription { tick: Int! }`;
const open: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

/**
 * A schema with every input kind, three connection shapes (`fwd` is forward
 * only, `back` backward only, `wide` offset based) and a self-referencing type
 * for the deep-nesting and key-injection branches.
 */
const GAP_SCHEMA = `type Query {
  thing(int: Int, float: Float, string: String, nothing: String, bool: Boolean, kind: Kind, list: [Int!], empty: [Int!], object: Filter): Thing!
  fwd(first: Int, after: String): FwdConnection!
  back(last: Int, before: String): BackConnection!
  wide(offset: Int, limit: Int, first: Int): MoveConnection!
  favorites: [Species!]!
}
type Mutation { toggle(id: Int!): Thing! }
type Subscription { tick: Int! }
type Thing { id: ID! name: String! code: String! friend: Thing }
type Species { id: ID! name: String! }
type FwdConnection { edges: MoveEdge! first: Int after: String pageInfo: PageInfo! }
type BackConnection { edges: MoveEdge! last: Int before: String pageInfo: PageInfo! }
type MoveConnection { edges: MoveEdge! offset: Int limit: Int pageInfo: PageInfo! }
type MoveEdge { node: Move! }
type Move { id: ID! }
type PageInfo { hasNextPage: Boolean! }
input Filter { name: String types: [Kind!] }
enum Kind { Grass Fire }
`;

/** One compiled fixture, with the compiler's documents as `artifacts`. */
type Compiled = Omit<CompiledFixture, 'artifacts'> & {
  readonly artifacts: CompiledFixture['documents'];
};

/** Compiles `documents` (path → text) against `GAP_SCHEMA`. */
async function compile(
  documents: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<Compiled> {
  const compiled = await compileFixture(
    { 'schema.graphql': GAP_SCHEMA, ...documents },
    { include: ['src/**/*.gql'], ...extra },
  );
  open.push(compiled);
  return { ...compiled, artifacts: compiled.documents };
}

describe('remaining branches', () => {
  it('skips entries whose stat fails and compiles the document it finds', async () => {
    const fixture = await createFixtureProject({
      'schema.graphql': SCHEMA,
      'src/real.ts': "import { graphql } from '$flamme'\nexport const q = graphql`query Abs { favorites { id } }`\n",
      'src/dangling.ts': '',
    });
    open.push(fixture);
    await symlink(join(fixture.root, 'missing.ts'), join(fixture.root, 'src', 'broken.ts'));
    const files = await walkFiles(fixture.root, ['src/**/*.ts'], []);
    expect(files.map((entry) => entry.relative)).toContain('src/real.ts');
    // the dangling symlink is skipped, not reported
    expect(files.map((entry) => entry.relative)).not.toContain('src/broken.ts');

    // The compiler compiles the file the walk found. The oracle's `files` change set narrowed the
    // extraction to `src/real.ts`; the native run's change set is an incremental hint and compiles
    // the whole project, so the fact left to observe is that `Abs` is the document it produces.
    const compiled = await compileFixture(
      {
        'schema.graphql': SCHEMA,
        'src/real.ts': "import { graphql } from '$flamme'\nexport const q = graphql`query Abs { favorites { id } }`\n",
        'src/dangling.ts': '',
      },
      { include: ['src/**/*.{ts,vue}'] },
    );
    open.push(compiled);
    expect(compiled.documents.map((document) => document.name)).toEqual(['Abs']);
  });

  it('handles subscriptions and nested list types', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SCHEMA,
        'src/S.gql': 'subscription Watch { tick }',
        'src/N.gql': 'query Nested { nested }',
      },
      { include: ['src/**/*.gql'] },
    );
    open.push(compiled);
    expect(compiled.document('Watch').kind).toBe('subscription');
    expect(compiled.document('Nested').raw).toContain('nested');
  });

  it('rejects an anonymous operation instead of naming it ""', async () => {
    // The oracle compiled an anonymous operation under the empty name; the compiler rejects it.
    const compiled = await compileFixture(
      { 'schema.graphql': SCHEMA, 'src/A.gql': 'query { favorites { id } }' },
      { include: ['src/**/*.gql'] },
    );
    open.push(compiled);
    expect(compiled.diagnostics.map((entry) => entry.code)).toEqual(['FLM1003']);
  });

  it('reports a non-template GraphQL type instead of ignoring it', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql': SCHEMA,
        'src/Types.ts': `import { graphql } from '$flamme'
export interface Props { count: number; doc: GraphQL; nested: { deep: string } }
export type Alias = string
export const q = graphql\`query Typed { favorites { id } }\`
`,
      },
      { include: ['src/**/*.ts'] },
    );
    open.push(compiled);
    expect(compiled.documents.map((document) => document.name)).toEqual(['Typed']);
    expect(compiled.diagnostics).toEqual([]);
  });

  it('carries every variable default kind into the artifact input', async () => {
    const result = await compile({
      'src/D.gql': `query Defaults(
  $int: Int = 1
  $float: Float = 1.5
  $string: String = "a"
  $nothing: String = null
  $bool: Boolean = true
  $kind: Kind = Grass
  $list: [Int!] = [1, 2]
  $empty: [Int!] = []
  $object: Filter = { name: "x", types: [Grass, Fire] }
) {
  thing(
    int: $int
    float: $float
    string: $string
    nothing: $nothing
    bool: $bool
    kind: $kind
    list: $list
    empty: $empty
    object: $object
  ) { id }
}`,
    });
    expect(result.diagnostics).toEqual([]);
    const artifact = result.document('Defaults');
    expect(artifact.input.defaults).toEqual({
      int: 1,
      float: 1.5,
      string: 'a',
      nothing: null,
      bool: true,
      kind: 'Grass',
      list: [1, 2],
      empty: [],
      object: { name: 'x', types: ['Grass', 'Fire'] },
    });
    expect(artifact.input.fields['object']).toBe('Filter');
    const source = result.artifact(artifact.name);
    expect(source).toContain('"empty": [],');
    expect(source).toContain('"nothing": null,');
    expect(source).toContain('"int": 1,');
    expect(source).toContain('"kind": "Grass",');
    expect(source).toContain('"float": 1.5,');
    expect(source).toContain('"bool": true,');
    expect(source).toContain('"types": ["Grass", "Fire"],');
    expect(source).toContain('readonly empty?: ReadonlyArray<number> | null;');
  });

  it('reads the method from the value type and the page size from limit', async () => {
    // `wide` returns `MoveConnection`, so its method is `cursor` however its arguments are spelled
    // (§7.3): the arguments only decide which strategy is *legal* and what the page size is.
    const offsets = await compile({
      'src/O.gql':
        'query Offsets { wide(offset: 0, limit: 2) @paginate(mode: Infinite, name: "Wide_Items") { edges { node { id } } } }',
    });
    expect(offsets.diagnostics).toEqual([]);
    const offsetSelection = JSON.stringify(offsets.artifacts[0]?.selection);
    // The `::paginated` marker is part of the field's `keyRaw`, not the printed raw.
    expect(offsetSelection).toContain('wide(offset: 0, limit: 2)::paginated');
    expect(offsetSelection).toContain('"method":"cursor"');
    expect(offsetSelection).toContain('"pageSize":2');
    // `wide` declares `offset`/`limit`, so the offset branch is the legal one, and it is applied.
    expect(offsetSelection).toContain('"direction":"forward"');

    // An offset-based connection needs a `limit`: a bare `@paginate` is `FLM1036` now, so the
    // fixture supplies the one argument the offset strategy requires.
    const bare = await compile({
      'src/B.gql':
        'query Bare { wide(limit: 10) @paginate(mode: SinglePage, name: "Bare_Items") { edges { node { id } } } }',
    });
    expect(bare.diagnostics).toEqual([]);
    // SinglePage keys carry all four cursor arguments, so a paginate with its required literal is
    // bound to the page variables in SinglePage.
    const bareSelection = JSON.stringify(bare.artifacts[0]?.selection);
    expect(bareSelection).toContain(
      'wide(limit: 10, first: $first, after: $after, last: $last, before: $before)',
    );
    expect(bareSelection).toContain('"pageSize":10');

    const noLimit = await compile({
      'src/N.gql':
        'query NoLimit { wide @paginate(mode: SinglePage, name: "Bare_Items") { edges { node { id } } } }',
    });
    expect(noLimit.diagnostics.map((entry) => entry.code)).toContain('FLM1036');
  });

  it('records forward and backward pagination directions from the schema', async () => {
    const backward = await compile({
      'src/Back.gql': 'query Back { back(last: 2) @paginate(mode: Infinite, name: "Back_Items") { edges { node { id } } } }',
    });
    expect(backward.diagnostics).toEqual([]);
    const backwardSelection = JSON.stringify(backward.artifacts[0]?.selection);
    expect(backwardSelection).toContain('"direction":"backward"');
    expect(backwardSelection).toContain('"supportsBackward":true');
    // `MoveEdge` has no `cursor` field, so no `cursorType` is recorded.
    expect(backwardSelection).not.toContain('cursorType');

    const forward = await compile({
      'src/Fwd.gql': 'query Fwd { fwd(first: 2) @paginate(mode: Infinite, name: "Fwd_Items") { edges { node { id } } } }',
    });
    expect(forward.diagnostics).toEqual([]);
    expect(JSON.stringify(forward.artifacts[0]?.selection)).toContain('"direction":"forward"');
  });

  it('injects an id key next to __typename and follows deep same-type nesting', async () => {
    const result = await compile(
      {
        'src/K.gql':
          'query K { thing { __typename ...Keyed friend { friend { friend { friend { friend { friend { name } } } } } } } }',
        'src/Keyed.gql': 'fragment Keyed on Thing { name code }',
      },
      { types: { Thing: { keys: ['id'] } } },
    );
    expect(result.diagnostics).toEqual([]);
    const selection = result.artifacts[0]?.selection;
    const thing = selection?.fields?.['thing']?.selection;
    expect(thing?.fields?.['__typename']).toBeDefined();
    expect(thing?.fields?.['id']).toMatchObject({ type: 'ID', keyRaw: 'id', visible: true });
    // `Thing` is not embedded (it declares a key), so `id` is injected and visible.
    expect(JSON.stringify(selection)).toContain('"id"');
    const query = result.document('K');
    expect(result.artifact(query.name)).toContain('readonly id: string;');
    // A fragment's `$data` type documents the injected key field in a doc comment.
    const fragment = result.document('Keyed');
    expect(result.artifact(fragment.name)).toContain(
      'Injected key field: present and visible because `Thing` has an `id`',
    );
  });

  it('prints inline fragments with and without a type condition', async () => {
    const result = await compile({
      'src/I.gql': 'query Inline { thing { ... on Thing { name } ... { code } } }',
    });
    expect(result.diagnostics).toEqual([]);
    const raw = result.artifacts[0]?.raw ?? '';
    expect(raw).toContain('... on Thing {');
    expect(raw).toContain('... {');
    expect(raw).toContain('code');
  });

  it('collects lists and inline fragments declared inside nested selections', async () => {
    const result = await compile({
      'src/L.gql': `query Lists {
  favorites @list(name: "Fav") {
    id
    ... on Species { name }
  }
  thing { id }
}`,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.artifacts.map((artifact) => artifact.name)).toEqual(['Lists']);
  });

  it('rejects a paginate on a non-connection', async () => {
    const nonConnection = await compile({
      'src/M.gql':
        'mutation M { toggle(id: 1) @paginate(mode: Infinite, name: "No_Connection") { id } }',
    });
    expect(nonConnection.diagnostics.map((entry) => entry.code)).toEqual(['FLM1007']);
    expect(nonConnection.diagnostics[0]?.message).toContain('requires a connection field');
  });

  it('accepts a boolean list argument', async () => {
    const bare = await compile({
      'src/A.gql': 'query A { favorites @list(name: "Fav", connection: false) { id } }',
    });
    expect(bare.diagnostics).toEqual([]);
    expect(JSON.stringify(bare.artifacts[0]?.selection)).toContain('"connection":false');
  });

  it('builds IR and raw text for a subscription', async () => {
    const result = await compile({ 'src/W.gql': 'subscription Watch { tick }' });
    expect(result.diagnostics).toEqual([]);
    expect(result.artifacts[0]?.kind).toBe('subscription');
    expect(result.artifacts[0]?.raw).toContain('subscription Watch {');
  });
});
