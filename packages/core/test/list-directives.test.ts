/**
 * The list-operation directives, through the real compiler driver: `@when`/`@when_not`
 * filters, `@allLists`, `@includeListID` and `@listID`.
 *
 * The IR is pinned directly by `crates/flamme-core/tests/list_directives.rs`; this
 * suite proves the diagnostics and the emitted artifact a project actually gets.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { generate } from '../src/generate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/.bin/tsc');

const SCHEMA = `type Query {
  items(status: String, limit: Int): [Item!]!
  nullableItems(status: String): [Item!]
  paged(first: Int, after: String): ItemConnection!
  favorites(offset: Int, limit: Int): [Item!]!
  users: [User!]!
  viewer: User
  node(id: ID!): Node
}
interface Node { id: ID! }
type User implements Node { id: ID! name: String! }
type Item { id: ID! name: String! }
type ItemConnection { edges: [ItemEdge!]! pageInfo: PageInfo! }
type ItemEdge { cursor: String node: Item! }
type PageInfo { endCursor: String hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String }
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

/** Compiles one synthetic project. */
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

describe('list operation directives', () => {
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
    expect(mutation).toContain('"kind": "Variable"');
    expect(mutation).toContain('"name": "status"');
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
        'query Inbox { items(status: "active") @list(name: "All_Items") @includeListID { id } nullableItems @list(name: "Null_Items") @includeListID { id } paged(first: 5) @paginate(name: "Paged_Items", mode: Infinite) @includeListID { edges { node { id } } } }',
    });
    expect(codes(marked)).toEqual([]);
    const emitted = await marked.artifact('Inbox');
    expect(emitted).toContain('"includeListID": true');
    expect(emitted).toContain(`export type Inbox$result = {
\treadonly items: ReadonlyArray<{
\t\treadonly id: string;
\t\treadonly " $loadingFrame"?: undefined;
\t}> & { readonly __id: string };
\treadonly nullableItems: (ReadonlyArray<{
\t\treadonly id: string;
\t\treadonly " $loadingFrame"?: undefined;
\t}> & { readonly __id: string }) | null;
\treadonly paged: {
\t\treadonly __id: string;
\t\treadonly edges: ReadonlyArray<{
\t\t\treadonly node: {
\t\t\t\treadonly id: string;
\t\t\t};
\t\t}>;
\t\treadonly " $loadingFrame"?: undefined;
\t};
};`);
  });

  it('typechecks reading __id from @includeListID fields under vue-tsc', async () => {
    const compiled = await compile({
      'src/Inbox.gql': `
        query Inbox {
          items(status: "active") @list(name: "All_Items") @includeListID { id }
          plain: items(status: "plain") @list(name: "Plain_Items") { id }
          paged(first: 5) @paginate(name: "Paged_Items", mode: Infinite) @includeListID {
            edges { node { id } }
          }
        }
      `,
      'src/ListIdConsumer.vue': `
        <script setup lang="ts">
        import type { Inbox$result } from '$flamme';

        const props = defineProps<{ readonly result: Inbox$result }>();
        const listId: string = props.result.items.__id;
        const connId: string = props.result.paged.__id;
        // @ts-expect-error -- plain list without @includeListID does not declare __id
        const missingId: string = props.result.plain.__id;
        void listId;
        void connId;
        void missingId;
        </script>
        <template>
          <div>{{ props.result.items.__id }} {{ props.result.paged.__id }}</div>
        </template>
      `,
    });
    expect(codes(compiled)).toEqual([]);
    const root = compiled.config.projectDir;
    await mkdir(join(root, 'node_modules/@flamme-graphql'), { recursive: true });
    await symlink(
      join(REPO_ROOT, 'packages/runtime'),
      join(root, 'node_modules/@flamme-graphql/runtime'),
    );
    await symlink(join(REPO_ROOT, 'node_modules/vue'), join(root, 'node_modules/vue'));
    await symlink(join(REPO_ROOT, 'node_modules/@vue'), join(root, 'node_modules/@vue'));
    await symlink(
      join(REPO_ROOT, 'node_modules/typescript'),
      join(root, 'node_modules/typescript'),
    );
    await writeFile(
      join(root, 'tsconfig.json'),
      JSON.stringify(
        {
          extends: './.flamme/tsconfig.json',
          contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }],
        },
        null,
        2,
      ),
      'utf8',
    );
    const { stdout, stderr } = await execFileAsync(
      TSC,
      ['--runExternalCode', '--noEmit', '-p', join(root, 'tsconfig.json')],
      { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 },
    );
    expect(`${stdout}${stderr}`).toBe('');
  }, 30_000);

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
