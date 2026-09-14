/**
 * The list-operation directives, through the real compiler driver: `@when`/`@when_not`
 * filters, `@allLists`, `@includeListID` and `@listID`.
 *
 * **Rust only.** The TypeScript oracle still carries the retired
 * `@when(argument: "x")` boolean gate, so every case here is skipped under
 * `FLAMME_COMPILER=ts` (`moon run core:test-oracle`) and pins `compiler: 'rust'` so the
 * normal run never falls back either. The IR is pinned directly by
 * `crates/flamme-core/tests/list_directives.rs`; this suite proves the diagnostics and
 * the emitted artifact a project actually gets.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

/** `core:test-oracle` runs the TypeScript compiler; this surface is Rust-only. */
const IS_ORACLE = process.env['FLAMME_COMPILER'] === 'ts';

const SCHEMA = `type Query {
  items(status: String, limit: Int): [Item!]!
  favorites(offset: Int, limit: Int): [Item!]!
  users: [User!]!
  viewer: User
  node(id: ID!): Node
}
interface Node { id: ID! }
type User implements Node { id: ID! name: String! }
type Item { id: ID! name: String! }
type Mutation { addItem(status: String): ItemPayload! }
type ItemPayload { item: Item! }
`;

const INCLUDE = ['src/**/*.gql'] as const;
const open: FixtureProject[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((project) => project.dispose()));
});

/** One compiled project: its diagnostics and a reader for its artifacts. */
interface Compiled {
  readonly diagnostics: readonly Diagnostic[];
  readonly config: ResolvedConfig;
  readonly artifact: (name: string) => Promise<string>;
}

/** Compiles one synthetic project with the Rust backend. */
async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<Compiled> {
  const project = await createFixtureProject({ 'server/schema.graphql': SCHEMA, ...files });
  open.push(project);
  const config = resolveConfig(
    {
      schemaPath: './server/schema.graphql',
      include: [...INCLUDE],
      compiler: 'rust',
      ...extra,
    },
    project.root,
  );
  const result = await generate(config, { update: true });
  return {
    diagnostics: result.diagnostics,
    config,
    artifact: (name) => readFile(join(config.runtimeDir, `artifacts/${name}.ts`), 'utf8'),
  };
}

/** The codes one run reports. */
function codes(compiled: Compiled): string[] {
  return compiled.diagnostics.map((entry) => entry.code);
}

/** One diagnostic by code. */
function diagnostic(compiled: Compiled, code: string): Diagnostic {
  const found = compiled.diagnostics.find((entry) => entry.code === code);
  if (found === undefined) {
    throw new Error(`no ${code} in ${JSON.stringify(compiled.diagnostics, null, 2)}`);
  }
  return found;
}

/** The list-declaring document every case uses. */
const INBOX = 'query Inbox { items(status: "active") @list(name: "All_Items") { id } }';

describe.skipIf(IS_ORACLE)('list operation directives (Rust backend)', () => {
  it('records @when/@when_not filters on the operation', async () => {
    const compiled = await compile({
      'src/Inbox.gql': INBOX,
      'src/AddItem.gql':
        'mutation AddItem($status: String) { addItem(status: $status) { ...All_Items_insert @when(status: $status) @when_not(kind: "archived") } }',
    });
    expect(codes(compiled)).toEqual([]);
    const mutation = await compiled.artifact('AddItem');
    expect(mutation).toContain('"when": {');
    expect(mutation).toContain('"must": {');
    expect(mutation).toContain('"mustNot": {');
    // the variable stays a variable: the runtime resolves it against the mutation's own
    expect(mutation).toContain('"kind": "Variable"');
    expect(mutation).toContain('"name": "status"');
    // the list-declaring field carries its own arguments as the filters to compare
    const query = await compiled.artifact('Inbox');
    expect(query).toContain('"filters": {');
    expect(query).toContain('"kind": "StringValue"');
    expect(query).toContain('"value": "active"');
  });

  it('diagnoses the retired @when(argument:) shape and points at @include/@skip', async () => {
    const compiled = await compile({
      'src/UserName.gql': 'fragment UserName on User { id }',
      'src/Q.gql': 'query Q($flag: Boolean!) { viewer { id ...UserName @when(argument: "flag") } }',
    });
    const error = diagnostic(compiled, 'FLM1039');
    expect(error.severity).toBe('error');
    expect(error.message).toContain('@include(if: $flag)');
    expect(error.message).toContain('@skip(if: $flag)');
    expect(error.hint).toContain('@include(if: $flag)');
  });

  it('diagnoses a filter outside a list operation spread', async () => {
    const compiled = await compile({
      'src/UserName.gql': 'fragment UserName on User { id }',
      'src/Q.gql': 'query Q { viewer { id ...UserName @when(status: "active") } }',
    });
    const error = diagnostic(compiled, 'FLM1040');
    expect(error.message).toContain('only supported on a list operation spread');
    expect(error.hint).toContain('@include(if: $x)');
  });

  it('marks a spread with @allLists and rejects it beside @listTarget', async () => {
    const compiled = await compile({
      'src/Inbox.gql': INBOX,
      'src/AddItem.gql':
        'mutation AddItem { addItem(status: "active") { ...All_Items_insert @allLists } }',
    });
    expect(codes(compiled)).toEqual([]);
    const all = await compiled.artifact('AddItem');
    console.log(
      'ALL>>>' +
        all
          .split('\n')
          .filter((line) => /target|operations|action|position/.test(line))
          .join('\n') +
        '<<<',
    );
    expect(all).toContain('"target": "all"');

    const conflict = await compile({
      'src/Inbox.gql': INBOX,
      'src/AddItem.gql':
        'mutation AddItem { addItem(status: "active") { ...All_Items_insert @allLists @listTarget(name: "All_Items") } }',
    });
    expect(codes(conflict)).toEqual(['FLM1042']);
  });

  it('exposes the opaque list id and requires a list to expose it on', async () => {
    const missing = await compile({
      'src/Q.gql': 'query Q { items @includeListID { id } }',
    });
    expect(codes(missing)).toEqual(['FLM1043']);
    expect(diagnostic(missing, 'FLM1043').message).toBe(
      '@includeListID can only be used on fields that also have @list or @paginate in document "Q".',
    );

    const marked = await compile({
      'src/Inbox.gql':
        'query Inbox { items(status: "active") @list(name: "All_Items") @includeListID { id } }',
    });
    expect(codes(marked)).toEqual([]);
    expect(await marked.artifact('Inbox')).toContain('"includeListID": true');
  });

  it('carries @listID(value:) into the operation', async () => {
    const compiled = await compile({
      'src/Inbox.gql': INBOX,
      'src/AddItem.gql':
        'mutation AddItem($listId: ID!) { addItem(status: "active") { ...All_Items_insert @listID(value: $listId) } }',
    });
    expect(codes(compiled)).toEqual([]);
    const mutation = await compiled.artifact('AddItem');
    expect(mutation).toContain('"listID": {');
    expect(mutation).toContain('"name": "listId"');
  });

  it('rejects a paginated field inside a list, directly and through a fragment', async () => {
    const direct = await compile({
      'src/Q.gql':
        'query Q { users { items(limit: 1) @paginate(mode: Infinite, name: "Nested") { name } } }',
    });
    expect(codes(direct)).toContain('FLM1046');
    expect(diagnostic(direct, 'FLM1046').message).toContain(
      'Paginated fields cannot be inside of lists',
    );

    const spread = await compile({
      'src/Paged.gql':
        'fragment Paged on User { items(limit: 1) @paginate(mode: Infinite, name: "F") { name } }',
      'src/Q.gql': 'query Q { users { ...Paged } }',
    });
    expect(codes(spread)).toContain('FLM1046');
    expect(diagnostic(spread, 'FLM1046').message).toContain('Paged');
  });
});
