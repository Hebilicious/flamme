/**
 * A `@paginate` connection that selects only `nodes`, end to end (`review-f3`).
 *
 * The runtime shows a locally inserted edge by writing it into the connection's `edges`, so a
 * document that never selects `edges` cannot show an insert at all: the writer skips a payload
 * field the selection does not hold, and the connection has nothing to read back. The reference
 * compiler repairs the selection by injecting `edges`, `node` and `__typename`
 * (`houdini-core/plugin/lists/validate.go:953-1020`), and this suite compiles the document for
 * real, then drives the compiled artifact through the runtime.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { Cache, type Artifact, type RecordId, type Variables } from '@flamme/runtime';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { indexProject, validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';

const SCHEMA = `type Query {
  moves(first: Int, after: String, last: Int, before: String): MoveConnection!
}
type Mutation { renameMove(id: ID!): Move! }
type MoveConnection { edges: [MoveEdge!]! nodes: [Move!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String node: Move! }
type Move { id: ID! name: String! }
type PageInfo { endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String }
`;

/** The document under test: a paginated connection that selects only `nodes`. */
const DOCUMENT = `query Moves($first: Int = 1) {
  moves(first: $first) @paginate(name: "Moves_List") {
    nodes {
      id
      name
    }
  }
}`;

const open: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((entry) => entry.dispose()));
});

/** One compiled document plus the config it was built with. */
interface Compiled {
  readonly document: IrDocument;
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
}

/** Compiles one document against {@link SCHEMA} with the real extractor, indexer and IR builder. */
async function compile(text: string, extra: FlammeConfig = {}): Promise<Compiled> {
  const fixture = await createFixtureProject({ 'schema.graphql': SCHEMA, 'src/Q.gql': text });
  open.push(fixture);
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.gql'], ...extra },
    fixture.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  // the index first: `validateProject` registers every `@list`/`@paginate(name:)` on the index it
  // is given, and the IR builder reads those registrations back
  const index = indexProject(extracted.documents, schema, []);
  const diagnostics: Diagnostic[] = [
    ...extracted.diagnostics,
    ...validateProject({
      config,
      schema,
      documents: extracted.documents,
      imports: extracted.imports,
      importedNames: extracted.importedNames,
      index,
    }),
  ];
  const documents = extracted.documents.map((document) => buildIr(document, index, schema, config));
  const document = documents.find((entry) => entry.name === 'Moves');
  if (document === undefined) {
    throw new Error('fixture: the compiled document is missing');
  }
  return { document, diagnostics, schema };
}

/** The compiled document as the artifact the runtime reads: the IR *is* the artifact's shape. */
function artifactOf(document: IrDocument): Artifact<'query'> {
  if (document.kind !== 'query') {
    throw new Error(`fixture: "${document.name}" is a ${document.kind}, not a query`);
  }
  return {
    name: document.name,
    kind: 'query',
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    stripVariables: [],
    pluginData: {},
    ...(document.input === undefined ? {} : { input: document.input }),
    ...(document.policy === undefined ? {} : { policy: document.policy }),
    ...(document.refetch === undefined ? {} : { refetch: document.refetch }),
  };
}

/** One server page, in the shape the injected `edges`/`nodes` selection writes. */
function page(...names: readonly string[]): Record<string, unknown> {
  return {
    moves: {
      __typename: 'MoveConnection',
      edges: names.map((name, index) => ({
        __typename: 'MoveEdge',
        cursor: `c${index}`,
        node: { __typename: 'Move', id: String(index + 1), name },
      })),
      nodes: names.map((name, index) => ({ __typename: 'Move', id: String(index + 1), name })),
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: 'c0',
        endCursor: `c${names.length - 1}`,
        hasNextPage: true,
        hasPreviousPage: false,
      },
    },
  };
}

interface MovesData {
  readonly moves?: {
    readonly edges?: readonly {
      readonly __typename?: string;
      readonly cursor?: string | null;
      readonly node?: { readonly __typename?: string } | null;
    }[] | null;
    readonly nodes?: readonly { readonly name?: string }[] | null;
  } | null;
}

const VARIABLES: Variables = { first: 1 };
const ROOT: RecordId = '_ROOT_';

describe('a @paginate connection that selects only nodes', () => {
  it('is repaired with the edges tree, and an insert into it is readable', async () => {
    const { document, diagnostics } = await compile(DOCUMENT);
    expect(diagnostics).toEqual([]);

    // the compiler asks the server for the edges the runtime writes an insert into
    expect(document.raw).toContain('edges {');
    expect(document.raw).toContain('nodes {');
    const moves = document.selection.fields?.['moves'];
    const edges = moves?.selection?.fields?.['edges'];
    expect(edges).toBeDefined();
    expect(edges?.visible).toBe(false);
    expect(edges?.selection?.fields?.['node']?.selection?.fields?.['__typename']).toBeDefined();

    // the compiled artifact drives the runtime
    const artifact = artifactOf(document);
    const cache = new Cache({ keys: {}, defaultKeys: ['id'] });
    cache.write({ selection: artifact.selection, parent: ROOT, data: page('tackle', 'growl'), variables: VARIABLES });

    const read = (): MovesData | null =>
      cache.read<MovesData>({ selection: artifact.selection, parent: ROOT, variables: VARIABLES, mask: false }).data;
    // the user's own selection reads the page's data
    expect(read()?.moves?.nodes?.map((move) => move.name)).toEqual(['tackle', 'growl']);
    // the injected edges mirror the page: one edge per server row, each node keyed so the connection
    // can list it
    expect(read()?.moves?.edges).toEqual([
      { __typename: 'MoveEdge', node: { __typename: 'Move', id: '1' } },
      { __typename: 'MoveEdge', node: { __typename: 'Move', id: '2' } },
    ]);
    expect(cache.lists.ids('Moves_List')).toEqual(['Move:1', 'Move:2']);

    // the mutation payload's own record (a real payload selects the created node's keys), then the
    // list operation the spread compiles to
    cache.write({
      selection: {
        fields: {
          __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true },
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
      parent: 'Move:3',
      data: { __typename: 'Move', id: '3', name: 'flamethrower' },
      variables: {},
    });
    cache.lists.apply(
      { action: 'insert', list: 'Moves_List', position: 'last' },
      'Move:3',
      cache.storage.baseLayer(),
    );

    // the injected edges selection is what lets the insert write at all: without it the list
    // manager finds no `edges` to attach the synthesized edge to and the operation is a silent
    // no-op (`connectionEdges` in `cache/index.ts`), so the array would still hold two rows
    expect(read()?.moves?.edges).toEqual([
      { __typename: 'MoveEdge', node: { __typename: 'Move', id: '1' } },
      { __typename: 'MoveEdge', node: { __typename: 'Move', id: '2' } },
      // the synthesized edge: the fresh anonymous object the list manager writes
      { __typename: 'MoveEdge', node: { __typename: 'Move', id: '3' } },
    ]);
    expect(cache.lists.ids('Moves_List')).toEqual(['Move:1', 'Move:2', 'Move:3']);
  });
});
