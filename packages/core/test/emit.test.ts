/**
 * The artifact modules and the aggregate members of the generated tree, as the
 * Rust compiler emits them. Every case compiles a fixture through the shared
 * harness and asserts on the bytes of the generated file: the emitter is the
 * compiler, so there is no second emitter to compare against.
 */

import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

import { Cache, type SubscriptionSelection } from '@flamme-graphql/runtime';
import { buildSchema, graphqlSync, parse as parseGraphQL } from 'graphql';
import { describe, expect, it } from 'vitest';

import type { FlammeConfig } from '../src/config.js';
import { hashDocument } from '../src/hash.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

function firstRow(data: Record<string, unknown> | null, key: string): unknown {
  const list = data?.[key];
  return Array.isArray(list) ? list[0] : undefined;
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

/**
 * Compiles `files` (path → text) against the PoC schema, which is the schema the
 * old helper used unless a case named its own.
 */
async function compile(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<CompiledFixture> {
  return compileFixture({ 'schema.graphql': await readFixtureSchema(), ...files }, extra);
}

function stripToJs(source: string): string {
  return stripTypeScriptTypes(source)
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

async function emitEvalTree(compiled: CompiledFixture, dirName: string): Promise<string> {
  const evalDir = join(compiled.config.projectDir, dirName);
  const runtimeDist = pathToFileURL(join(REPO_ROOT, 'packages/runtime/dist/index.js')).href;
  await Promise.all(
    [...compiled.tree]
      .filter(([relative]) => relative.endsWith('.ts'))
      .map(async ([relative, content]) => {
        const target = join(evalDir, relative.replace(/\.ts$/, '.mjs'));
        await mkdir(dirname(target), { recursive: true });
        const js = stripTypeScriptTypes(content)
          .replaceAll('.js', '.mjs')
          .replaceAll("from '@flamme-graphql/runtime'", `from ${JSON.stringify(runtimeDist)}`);
        await writeFile(target, js, 'utf8');
      }),
  );
  return evalDir;
}

async function evaluateSelection(
  compiled: CompiledFixture,
  name: string,
): Promise<SubscriptionSelection> {
  const evalDir = await emitEvalTree(compiled, `.flamme-eval-${name}`);
  const target = join(evalDir, `artifacts/${name}.mjs`);
  const mod: unknown = await import(/* @vite-ignore */ pathToFileURL(target).href);
  if (
    typeof mod === 'object' &&
    mod !== null &&
    'default' in mod &&
    typeof mod.default === 'object' &&
    mod.default !== null &&
    'selection' in mod.default &&
    typeof mod.default.selection === 'object' &&
    mod.default.selection !== null
  ) {
    return mod.default.selection;
  }
  throw new Error(`emitted artifact ${name} did not export a default selection`);
}

describe('emitter', () => {
  it('emits a compiling artifact for a plain query, with only the used imports', async () => {
    const compiled = await compile({ 'src/A.gql': 'query A { species(id: 1) { id name } }' });
    const source = compiled.artifact('A');
    expect(source).toContain("import type { Artifact } from '@flamme-graphql/runtime'");
    expect(source).not.toContain('LoadingType');
    expect(source).toContain('query A{');
    expect(source).toContain('export type A$result = {');
    expect(source).toContain('export type A$unmasked = {');
    expect(source).toContain('export type A$input = Record<string, never>;');
    expect(source).toContain('export default document');
    expect(source.endsWith('\n')).toBe(true);
    expect(compiled.diagnostics).toEqual([]);
    await compiled.dispose();
  });

  it('imports enum unions from the generated graphql/enums module', async () => {
    const compiled = await compile({
      'schema.graphql': SPECIES_SCHEMA,
      'src/T.gql': 'query T { species(id: 1) { id } }',
    });
    const source = compiled.artifact('T');
    expect(source).toContain("import type { Artifact } from '@flamme-graphql/runtime'");
    expect(compiled.file('graphql/enums.ts')).toContain('export type Type$options =');
    expect(compiled.file('graphql/enums.ts')).toContain('| "Grass"');
    expect(compiled.file('graphql/inputs.ts')).toContain('export interface SpeciesFilter');
    expect(compiled.file('graphql/inputs.ts')).toContain(
      'readonly types?: ReadonlyArray<Type$options> | null;',
    );
    await compiled.dispose();
  });

  it('emits custom scalar imports and falls back to unknown', async () => {
    const compiled = await compile(
      {
        'schema.graphql':
          'type Query { species(id: Int!): Thing }\nscalar Map\nscalar Decimal\ntype Thing { id: ID! stats: Map! price: Decimal! }',
        'src/S.gql': 'query S { species(id: 1) { id stats price } }',
      },
      {
        scalars: {
          Map: { type: 'ReadonlyMap<string, unknown>', module: 'immutable' },
          Decimal: { type: 'Decimal', module: 'decimal.js', default: true },
        },
      },
    );
    const source = compiled.artifact('S');
    expect(source).toContain("import type Decimal from 'decimal.js'");
    expect(source).not.toContain("from 'immutable'");
    expect(source).toContain('readonly stats: ReadonlyMap<string, unknown>;');
    expect(source).toContain('readonly price: Decimal;');
    await compiled.dispose();
  });

  it('emits a loading union, a $key without the frame discriminant and $optimistic', async () => {
    const compiled = await compile({
      'src/Info.gql': `query Info($id: Int! = 1) @loading {
  species(id: $id) { id name ...Sprites }
}`,
      'src/Sprites.gql': 'fragment Sprites on Species @loading { sprites { front } }',
      'src/M.gql': 'mutation M($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    });
    const info = compiled.artifact('Info');
    expect(info).toContain('readonly " $loadingFrame"?: undefined;');
    expect(info).toContain('readonly " $loadingFrame": true;');
    expect(info).toContain('readonly id?: number;');
    const fragment = compiled.artifact('Sprites');
    const keyBlock = fragment.slice(
      fragment.indexOf('export type Sprites$key'),
      fragment.indexOf('export type Sprites$data'),
    );
    expect(keyBlock).toContain('readonly Sprites: FragmentRef;');
    expect(keyBlock).not.toContain('$loadingFrame');
    expect(fragment).toContain('readonly id: LoadingType | number;');
    const mutation = compiled.artifact('M');
    expect(mutation).toContain('export type M$optimistic = {');
    await compiled.dispose();
  });

  it('marks @include fields optional and records the directive', async () => {
    const compiled = await compile({
      'src/Q.gql': 'query Q($with: Boolean!) { species(id: 1) { id name @include(if: $with) } }',
    });
    const source = compiled.artifact('Q');
    expect(source).toContain('readonly name?: string;');
    expect(JSON.stringify(compiled.document('Q').selection)).toContain('"include"');
    await compiled.dispose();
  });

  it('emits list metadata and mutation operations', async () => {
    const compiled = await compile({
      'src/F.gql': 'query F { favorites @list(name: "Found", connection: false) { id name } }',
      'src/M.gql':
        'mutation M($id: Int!) { toggleFavorite(id: $id) { species { id ...Found_toggle } } }',
    });
    const favorites = compiled.artifact('F');
    expect(favorites).toContain('"list"');
    expect(favorites).toContain('"name": "Found"');
    expect(JSON.stringify(compiled.document('M').selection)).toContain('"action":"toggle"');
    await compiled.dispose();
  });

  it('emits Infinite pagination metadata', async () => {
    const compiled = await compile({
      'src/P.gql': `query P { species(id: 1) { id moves(first: 2) @paginate(mode: Infinite, name: "Paged_emit_test") { edges { node { learned_at } } pageInfo { hasNextPage } } } }`,
    });
    const selection = JSON.stringify(compiled.document('P').selection);
    expect(selection).toContain('::paginated');
    expect(selection).toContain('"updates"');
    await compiled.dispose();
  });

  it('inlines a @mask_disable spread into the parent result', async () => {
    const compiled = await compile({
      'src/Q.gql': 'query Q { species(id: 1) { id ...Sprites @mask_disable } }',
      'src/S.gql': 'fragment Sprites on Species { name }',
    });
    const source = compiled.artifact('Q');
    expect(source).toContain('readonly name: string;');
    expect(compiled.diagnostics).toEqual([]);
    await compiled.dispose();
  });

  it('emits the barrel, ambient declarations and the manifest', async () => {
    const files = {
      'src/Info.gql': 'query Info { species(id: 1) { id ...Fav } }',
      'src/Fav.gql': 'fragment Fav on Species { name }',
    };
    const compiled = await compile(files);
    const index = compiled.file('index.ts');
    expect(index).toContain("export { default as Info } from './artifacts/Info'");
    expect(index).toContain('export interface DocumentMap');
    expect(index).toContain('export function graphql<T extends keyof DocumentMap>');
    const ambient = compiled.file('ambient.d.ts');
    expect(ambient).toContain("declare module '*/Info.gql'");
    expect(ambient).toContain("declare module '*/Fav.gql'");
    expect(ambient).toContain('export { document as Fav }');
    expect(ambient).not.toContain('Info.graphql');
    const manifest: {
      readonly documents: readonly { readonly name: string }[];
      readonly fragments: Readonly<Record<string, string>>;
      readonly compiler: string;
    } = JSON.parse(compiled.file('manifest.json'));
    expect(manifest.documents.map((entry) => entry.name).toSorted()).toEqual(['Fav', 'Info']);
    expect(manifest.fragments['Fav']).toBe('Species');
    expect(manifest.compiler).toMatch(/^\d/);
    await compiled.dispose();

    const multiExtFiles = {
      ...files,
      'src/Other.graphql': 'query Other { species(id: 2) { id } }',
      'src/Extra.graphqls': 'query Extra { species(id: 3) { id } }',
    };
    const narrowed = await compile(multiExtFiles, { routing: { documentExtensions: ['.gql'] } });
    expect(narrowed.file('ambient.d.ts')).toContain("declare module '*/Info.gql'");
    expect(narrowed.file('ambient.d.ts')).not.toContain('Other.graphql');
    await narrowed.dispose();

    const extended = await compile(multiExtFiles, {
      include: ['src/**/*.{gql,graphql,graphqls}'],
      routing: { documentExtensions: ['.gql', '.graphql', '.graphqls'] },
    });
    expect(extended.file('ambient.d.ts')).toContain("declare module '*/Extra.graphqls'");
    await extended.dispose();
  });

  it('typechecks renamed operation, fragment, and disambiguated shared-basename imports via ambient.d.ts', async () => {
    const compiled = await compile({
      'src/queries/pendingInvites.graphql':
        'query GetPendingInvites { species(id: 1) { id ...UserCard ...TeamDetails ...UserDetails ...HistoryEntry ...HistoryName } }',
      "src/fragments/user'sCard.gql": 'fragment UserCard on Species { name }',
      'src/fragments/history.graphql':
        'fragment HistoryEntry on Species { id }\nfragment HistoryName on Species { name }',
      'src/queries/withHelper.graphql':
        'query GetHelper { species(id: 2) { id ...HelperCard } }\nfragment HelperCard on Species { name }',
      'src/teams/Details.gql': 'fragment TeamDetails on Species { id }',
      'src/users/Details.gql': 'fragment UserDetails on Species { name }',
    });
    try {
      expect(compiled.diagnostics).toEqual([]);
      const checkDir = join(compiled.config.projectDir, '.flamme-ambient-check');
      await mkdir(join(checkDir, 'artifacts'), { recursive: true });
      await mkdir(join(checkDir, 'runtime'), { recursive: true });
      await mkdir(join(checkDir, 'node_modules/@flamme-graphql'), { recursive: true });
      await symlink(
        join(REPO_ROOT, 'packages/runtime'),
        join(checkDir, 'node_modules/@flamme-graphql/runtime'),
        'dir',
      ).catch(() => undefined);
      await Promise.all([
        writeFile(join(checkDir, 'ambient.d.ts'), compiled.file('ambient.d.ts'), 'utf8'),
        writeFile(join(checkDir, 'runtime/index.ts'), compiled.file('runtime/index.ts'), 'utf8'),
        writeFile(
          join(checkDir, 'runtime/selection.ts'),
          compiled.file('runtime/selection.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/GetPendingInvites.ts'),
          compiled.file('artifacts/GetPendingInvites.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/UserCard.ts'),
          compiled.file('artifacts/UserCard.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/HistoryEntry.ts'),
          compiled.file('artifacts/HistoryEntry.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/HistoryName.ts'),
          compiled.file('artifacts/HistoryName.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/GetHelper.ts'),
          compiled.file('artifacts/GetHelper.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/HelperCard.ts'),
          compiled.file('artifacts/HelperCard.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/TeamDetails.ts'),
          compiled.file('artifacts/TeamDetails.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/UserDetails.ts'),
          compiled.file('artifacts/UserDetails.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'check.ts'),
          [
            "import type { GetPendingInvites } from './artifacts/GetPendingInvites'",
            "import type { UserCard } from './artifacts/UserCard'",
            "import type { HistoryEntry } from './artifacts/HistoryEntry'",
            "import type { HistoryName } from './artifacts/HistoryName'",
            "import type { GetHelper } from './artifacts/GetHelper'",
            "import type { HelperCard } from './artifacts/HelperCard'",
            "import type { TeamDetails } from './artifacts/TeamDetails'",
            "import type { UserDetails } from './artifacts/UserDetails'",
            "import DefaultPending, { GetPendingInvites as NamedPending, type GetPendingInvites$result, type GetPendingInvites$input } from '../src/queries/pendingInvites.graphql'",
            'import DefaultCard, { UserCard as NamedCard, type UserCard$data, type UserCard$key } from "../src/fragments/user\'sCard.gql"',
            "import * as HistoryModule from '../src/fragments/history.graphql'",
            "import { HistoryEntry as NamedEntry, HistoryName as NamedName } from '../src/fragments/history.graphql'",
            "import DefaultHelper, { GetHelper as NamedHelper, HelperCard as NamedHelperCard } from '../src/queries/withHelper.graphql'",
            "import TeamDoc, { TeamDetails as NamedTeam } from '../src/teams/Details.gql'",
            "import UserDoc, { UserDetails as NamedUser } from '../src/users/Details.gql'",
            'export const a: GetPendingInvites = DefaultPending',
            'export const b: GetPendingInvites = NamedPending',
            'export const c: UserCard = DefaultCard',
            'export const d: UserCard = NamedCard',
            'export const e: TeamDetails = TeamDoc',
            'export const f: TeamDetails = NamedTeam',
            'export const g: UserDetails = UserDoc',
            'export const h: UserDetails = NamedUser',
            'export const i: HistoryEntry = NamedEntry',
            'export const j: HistoryName = NamedName',
            'export const k: GetHelper = DefaultHelper',
            'export const l: GetHelper = NamedHelper',
            'export const m: HelperCard = NamedHelperCard',
            'export type PendingRes = GetPendingInvites$result',
            'export type PendingIn = GetPendingInvites$input',
            'export type CardData = UserCard$data',
            'export type CardKey = UserCard$key',
            '// @ts-expect-error ambient fragment import is typed, not any',
            'export const wrong: GetPendingInvites = DefaultCard',
            '// @ts-expect-error disambiguated shared-basename modules stay distinct',
            'export const swapped: TeamDetails = UserDoc',
            '// @ts-expect-error multi-fragment modules expose named exports only',
            'export const noDefault = HistoryModule.default',
            '',
          ].join('\n'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2023',
              lib: ['ES2023'],
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              verbatimModuleSyntax: true,
              isolatedModules: true,
              noEmit: true,
              skipLibCheck: true,
            },
            include: ['ambient.d.ts', 'runtime/index.ts', 'artifacts/**/*.ts', 'check.ts'],
          }),
          'utf8',
        ),
      ]);
      await execFileAsync(process.execPath, [TSC, '-p', join(checkDir, 'tsconfig.json')]);
    } finally {
      await compiled.dispose();
    }
  });

  it('typechecks generated graphql/inputs.ts with enum fields and custom scalars via tsc', async () => {
    const compiled = await compile(
      {
        'schema.graphql': `
          scalar DateTime
          scalar Decimal
          scalar Cursor
          enum Kind { Grass Fire }
          input SearchInput {
            kinds: [Kind!]!
            since: DateTime
            price: Decimal!
            cursor: Cursor
          }
          type Query { search(input: SearchInput!): [ID!]! }
        `,
        'src/Search.gql': 'query Search($input: SearchInput!) { search(input: $input) }',
      },
      {
        scalars: {
          DateTime: { type: 'DateValue', module: './scalars' },
          Decimal: { type: 'DecimalValue', module: './decimal', default: true },
          Cursor: { type: 'string' },
        },
      },
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
      const checkDir = join(compiled.config.projectDir, '.flamme-inputs-check');
      await mkdir(join(checkDir, 'graphql'), { recursive: true });
      await Promise.all([
        writeFile(join(checkDir, 'graphql/enums.ts'), compiled.file('graphql/enums.ts'), 'utf8'),
        writeFile(join(checkDir, 'graphql/inputs.ts'), compiled.file('graphql/inputs.ts'), 'utf8'),
        writeFile(
          join(checkDir, 'graphql/scalars.ts'),
          'export interface DateValue { readonly iso: string }\n',
          'utf8',
        ),
        writeFile(
          join(checkDir, 'graphql/decimal.ts'),
          'export default interface DecimalValue { readonly digits: string }\n',
          'utf8',
        ),
        writeFile(
          join(checkDir, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2023',
              lib: ['ES2023'],
              module: 'ESNext',
              moduleResolution: 'bundler',
              strict: true,
              noUnusedLocals: true,
              exactOptionalPropertyTypes: true,
              verbatimModuleSyntax: true,
              noEmit: true,
              skipLibCheck: true,
            },
            include: ['graphql/**/*.ts'],
          }),
          'utf8',
        ),
      ]);
      await execFileAsync(process.execPath, [TSC, '-p', join(checkDir, 'tsconfig.json')]);
    } finally {
      await compiled.dispose();
    }
  });

  it('isolates union and interface inline-fragment branches across emitted artifacts, omissions, and cache', async () => {
    const compiled = await compile({
      'schema.graphql': `
        interface Node { id: ID! }
        type Species implements Node { id: ID! name: String! region: String! }
        type Trainer implements Node { id: ID! name: String! badgeCount: Int! }
        type Gym implements Node { id: ID! title: String! }
        union SearchResult = Species | Trainer | Gym
        type Query {
          search: [SearchResult!]!
          node(id: ID!): Node
        }
      `,
      'src/SearchUnion.gql': `
        query SearchUnion {
          search {
            ... on Species { id name region }
            ... on Trainer { id name badgeCount }
          }
        }
      `,
      'src/SearchCard.gql': `
        fragment SearchCard on SearchResult {
          ... on Species { id name region }
          ... on Trainer { id name badgeCount }
        }
      `,
      'src/SearchCards.gql': `
        query SearchCards {
          search {
            ...SearchCard
          }
        }
      `,
      'src/NodeLookup.gql': `
        query NodeLookup($id: ID!) {
          node(id: $id) { id }
          node(id: $id) {
            ... on Species { region }
            ... on Trainer { badgeCount }
          }
        }
      `,
      'src/NestedAbstract.gql': `
        query NestedAbstract {
          search {
            ... on Node {
              id
              ... on Species { region }
            }
          }
        }
      `,
    });
    try {
      expect(compiled.diagnostics).toEqual([]);
      const [unionSel, cardSel, cardsSel, nodeSel, nestedSel] = await Promise.all([
        evaluateSelection(compiled, 'SearchUnion'),
        evaluateSelection(compiled, 'SearchCard'),
        evaluateSelection(compiled, 'SearchCards'),
        evaluateSelection(compiled, 'NodeLookup'),
        evaluateSelection(compiled, 'NestedAbstract'),
      ]);

      expect(cardSel.abstractFields?.['Species']).toBeDefined();
      expect(cardSel.abstractFields?.['Trainer']).toBeDefined();
      expect(cardSel.scalarKeys).toBeUndefined();

      const cache = new Cache({
        keys: { Species: ['id'], Trainer: ['id'], Gym: ['id'], Node: ['id'] },
        defaultKeys: ['id'],
      });
      cache.registerFragment('SearchCard', cardSel);

      const payload = {
        search: [
          { __typename: 'Species', id: 's1', name: 'Pikachu', region: 'Kanto' },
          { __typename: 'Trainer', id: 't1', name: 'Ash', badgeCount: 8 },
          { __typename: 'Gym', id: 'g1' },
        ],
      };

      expect(cache.detectPayloadOmissions(unionSel, payload, {}, null)).toEqual([]);
      expect(cache.detectPayloadOmissions(cardsSel, payload, {}, null)).toEqual([]);
      expect(
        cache
          .detectPayloadOmissions(
            unionSel,
            { search: [{ __typename: 'Trainer', id: 't1', name: 'Ash' }] },
            {},
            null,
          )
          .map((entry) => entry.path),
      ).toEqual([['search', 0, 'badgeCount']]);

      cache.write({ selection: cardsSel, data: payload, variables: {} });
      expect(
        cache.read<Record<string, unknown>>({
          selection: cardSel,
          parent: 'Trainer:t1',
          variables: {},
        }).data,
      ).toEqual({ __typename: 'Trainer', id: 't1', name: 'Ash', badgeCount: 8 });

      const nodePayload = { node: { __typename: 'Trainer', id: 't1', badgeCount: 8 } };
      expect(cache.detectPayloadOmissions(nodeSel, nodePayload, { id: 't1' }, null)).toEqual([]);
      expect(
        cache
          .detectPayloadOmissions(
            nodeSel,
            { node: { __typename: 'Trainer', badgeCount: 8 } },
            { id: 't1' },
            null,
          )
          .map((entry) => entry.path),
      ).toEqual([['node', 'id']]);
      cache.write({ selection: nodeSel, data: nodePayload, variables: { id: 't1' } });
      expect(
        cache.read<Record<string, unknown>>({
          selection: nodeSel,
          parent: '_ROOT_',
          variables: { id: 't1' },
        }).data,
      ).toEqual({ node: { __typename: 'Trainer', id: 't1', badgeCount: 8 } });

      expect(
        cache.detectPayloadOmissions(
          nestedSel,
          {
            search: [
              { __typename: 'Species', id: 's1', region: 'Kanto' },
              { __typename: 'Trainer', id: 't1' },
            ],
          },
          {},
          null,
        ),
      ).toEqual([]);
      expect(
        cache
          .detectPayloadOmissions(nestedSel, { search: [{ __typename: 'Trainer' }] }, {}, null)
          .map((entry) => entry.path),
      ).toEqual([['search', 0, 'id']]);
      expect(
        cache
          .detectPayloadOmissions(
            nestedSel,
            { search: [{ __typename: 'Species', id: 's1' }] },
            {},
            null,
          )
          .map((entry) => entry.path),
      ).toEqual([['search', 0, 'region']]);
    } finally {
      await compiled.dispose();
    }
  });

  it('preserves __typename visibility when authored, on abstract selections, or with defaultFragmentMasking disabled', async () => {
    const schema = `
      type Species { id: ID! name: String! }
      type Query { species(id: ID!): Species }
    `;

    const explicit = await compile({
      'schema.graphql': schema,
      'src/Explicit.gql': 'query Explicit { species(id: "1") { __typename id } }',
      'src/Implicit.gql': 'query Implicit { species(id: "1") { id } }',
      'src/Card.gql': 'fragment Card on Species { __typename name }',
      'src/ConditionalSpread.gql':
        'query ConditionalSpread($show: Boolean!) { species(id: "1") { id ...Card @mask_disable @include(if: $show) } }',
    });
    try {
      expect(explicit.diagnostics).toEqual([]);
      expect(explicit.artifact('Explicit')).toContain('readonly __typename: "Species";');
      expect(explicit.artifact('ConditionalSpread')).toContain('readonly __typename?: "Species";');
      const [explicitSel, implicitSel, conditionalSel] = await Promise.all([
        evaluateSelection(explicit, 'Explicit'),
        evaluateSelection(explicit, 'Implicit'),
        evaluateSelection(explicit, 'ConditionalSpread'),
      ]);
      const cache = new Cache({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
      const payload = { species: { __typename: 'Species', id: '1', name: 'Pikachu' } };
      expect(cache.detectPayloadOmissions(explicitSel, payload, {}, null)).toEqual([]);
      cache.write({ selection: explicitSel, data: payload, variables: {} });
      cache.write({ selection: conditionalSel, data: payload, variables: { show: true } });
      expect(
        cache.read<Record<string, unknown>>({
          selection: explicitSel,
          parent: '_ROOT_',
          variables: {},
        }).data,
      ).toEqual({ species: { __typename: 'Species', id: '1' } });
      expect(
        cache.read<Record<string, unknown>>({
          selection: implicitSel,
          parent: '_ROOT_',
          variables: {},
        }).data,
      ).toEqual({ species: { id: '1' } });
      expect(
        cache.read<Record<string, unknown>>({
          selection: conditionalSel,
          parent: '_ROOT_',
          variables: { show: true },
        }).data,
      ).toEqual({ species: { __typename: 'Species', id: '1', name: 'Pikachu' } });
      expect(
        cache.read<Record<string, unknown>>({
          selection: conditionalSel,
          parent: '_ROOT_',
          variables: { show: false },
        }).data,
      ).toEqual({ species: { id: '1' } });
    } finally {
      await explicit.dispose();
    }

    const unmasked = await compile(
      {
        'schema.graphql': schema,
        'src/Unmasked.gql': 'query Unmasked { species(id: "1") { id name } }',
      },
      { defaultFragmentMasking: 'disable' },
    );
    try {
      expect(unmasked.diagnostics).toEqual([]);
      expect(unmasked.artifact('Unmasked')).toContain('readonly __typename: "Species";');
      const unmaskedSel = await evaluateSelection(unmasked, 'Unmasked');
      const cache = new Cache({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
      const payload = { species: { __typename: 'Species', id: '1', name: 'Pikachu' } };
      expect(cache.detectPayloadOmissions(unmaskedSel, payload, {}, null)).toEqual([]);
      cache.write({ selection: unmaskedSel, data: payload, variables: {} });
      expect(
        cache.read<Record<string, unknown>>({
          selection: unmaskedSel,
          parent: '_ROOT_',
          variables: {},
        }).data,
      ).toEqual({ species: { __typename: 'Species', id: '1', name: 'Pikachu' } });
    } finally {
      await unmasked.dispose();
    }
  });

  it('emits the schema with the compiler directives and reports none twice', async () => {
    const compiled = await compile({
      'schema.graphql': 'type Query { species(id: Int!): Thing }\ntype Thing { id: ID! }',
      'src/A.gql': 'query A { species(id: 1) { id } }',
    });
    const schemaFile = compiled.file('schema.graphql');
    expect(schemaFile).toContain('directive @key(fields: [String!]!) on OBJECT | INTERFACE');
    expect(schemaFile).not.toContain('repeatable');
    await compiled.dispose();
  });

  it('emits cacheKeys for keys: ["__typename"] singletons and normalizes across root fields', async () => {
    const schema = `
      type Wizard { step: Int! }
      type Query { wizardA: Wizard! wizardB: Wizard! }
    `;
    const compiled = await compile(
      {
        'schema.graphql': schema,
        'src/WizardA.gql': 'query WizardA { wizardA { step } }',
        'src/WizardB.gql': 'query WizardB { wizardB { step } }',
      },
      { types: { Wizard: { keys: ['__typename'] } } },
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
      const runtimeFile = compiled.file('runtime/index.ts');
      expect(runtimeFile).toContain('"Wizard": ["__typename"]');
      const [selA, selB] = await Promise.all([
        evaluateSelection(compiled, 'WizardA'),
        evaluateSelection(compiled, 'WizardB'),
      ]);
      const cache = new Cache({ keys: compiled.schema?.keyFields ?? {}, defaultKeys: ['id'] });
      cache.write({
        selection: selA,
        data: { wizardA: { __typename: 'Wizard', step: 1 } },
        variables: {},
      });
      cache.write({
        selection: selB,
        data: { wizardB: { __typename: 'Wizard', step: 2 } },
        variables: {},
      });
      expect(
        cache.read<Record<string, unknown>>({
          selection: selA,
          parent: '_ROOT_',
          variables: {},
        }).data,
      ).toMatchObject({ wizardA: { step: 2 } });
    } finally {
      await compiled.dispose();
    }
  });

  it('shares compiled fragment selection subtrees across operations with identical runtime selection and smaller gzip bundle', async () => {
    const schema = `
      type Avatar { id: ID! url: String! width: Int! height: Int! alt: String }
      type User { id: ID! name: String! handle: String! bio: String avatar: Avatar! }
      type Project { id: ID! title: String! description: String slug: String! owner: User! }
      type Query {
        p1: [Project!]!
        p2: [Project!]!
        p3: [Project!]!
        p4: [Project!]!
        p5: [Project!]!
        p6: [Project!]!
      }
    `;
    const docs: Record<string, string> = {
      'schema.graphql': schema,
      'src/UserBadge.gql':
        'fragment UserBadge on User { id name handle bio avatar { id url width height alt } }',
      'src/ProjectCard.gql':
        'fragment ProjectCard on Project { id title description slug owner { ...UserBadge } }',
      'src/Op1.gql': 'query Op1 { p1 { id ...ProjectCard } }',
      'src/Op2.gql': 'query Op2 { p2 { id ...ProjectCard } }',
      'src/Op3.gql': 'query Op3 { p3 { id ...ProjectCard } }',
      'src/Op4.gql': 'query Op4 { p4 { id ...ProjectCard } }',
      'src/Op5.gql': 'query Op5 { p5 { id ...ProjectCard } }',
      'src/Op6.gql': 'query Op6 { p6 { id ...ProjectCard @mask_disable } }',
    };
    const compiled = await compileFixture(docs, {
      schemaPath: './schema.graphql',
      include: ['src/**/*.gql'],
      fragmentOwnership: 'off',
    });
    try {
      expect(compiled.diagnostics).toEqual([]);
      const evalDir = join(compiled.config.projectDir, '.flamme-shared-eval');
      const runtimeDist = pathToFileURL(join(REPO_ROOT, 'packages/runtime/dist/index.js')).href;
      await Promise.all(
        [...compiled.tree]
          .filter(([relative]) => relative.endsWith('.ts'))
          .map(async ([relative, content]) => {
            const target = join(evalDir, relative.replace(/\.ts$/, '.mjs'));
            await mkdir(dirname(target), { recursive: true });
            const js = stripTypeScriptTypes(content)
              .replaceAll('.js', '.mjs')
              .replaceAll("from '@flamme-graphql/runtime'", `from ${JSON.stringify(runtimeDist)}`);
            await writeFile(target, js, 'utf8');
          }),
      );

      const loadSelection = async (name: string): Promise<SubscriptionSelection> => {
        const mod: unknown = await import(
          /* @vite-ignore */ pathToFileURL(join(evalDir, `artifacts/${name}.mjs`)).href
        );
        if (typeof mod !== 'object' || mod === null || !('default' in mod)) {
          throw new Error(`${name} module missing default export`);
        }
        const artifact: unknown = mod.default;
        if (typeof artifact !== 'object' || artifact === null || !('selection' in artifact)) {
          throw new Error(`${name} default export missing selection`);
        }
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- dynamically imported generated artifact module
        return artifact.selection as SubscriptionSelection;
      };
      const op1Selection = await loadSelection('Op1');
      const op6Selection = await loadSelection('Op6');

      const cache = new Cache({ defaultKeys: ['id'] });
      const payload = {
        p1: [
          {
            __typename: 'Project',
            id: 'proj-1',
            title: 'Flamme',
            description: 'Fast GraphQL',
            slug: 'flamme',
            owner: {
              __typename: 'User',
              id: 'u-1',
              name: 'Ada',
              handle: 'ada',
              bio: 'Engineer',
              avatar: {
                __typename: 'Avatar',
                id: 'av-1',
                url: 'https://a',
                width: 64,
                height: 64,
                alt: 'Ada',
              },
            },
          },
        ],
      };
      cache.registerFragment('ProjectCard', compiled.document('ProjectCard').selection);
      cache.registerFragment('UserBadge', compiled.document('UserBadge').selection);
      cache.write({ selection: op1Selection, data: payload, variables: {} });
      const maskedRead = cache.read<Record<string, unknown>>({
        selection: op1Selection,
        variables: {},
      });
      const unmaskedRead = cache.read<Record<string, unknown>>({
        selection: op1Selection,
        variables: {},
        mask: false,
      });
      expect(maskedRead.partial).toBe(false);
      expect(firstRow(maskedRead.data, 'p1')).not.toHaveProperty('title');
      expect(firstRow(unmaskedRead.data, 'p1')).toMatchObject({
        id: 'proj-1',
        title: 'Flamme',
        owner: { name: 'Ada', avatar: { width: 64 } },
      });

      const op6Cache = new Cache({ defaultKeys: ['id'] });
      op6Cache.write({
        selection: op6Selection,
        data: { p6: payload.p1 },
        variables: {},
      });
      const op6Read = op6Cache.read<Record<string, unknown>>({
        selection: op6Selection,
        variables: {},
      });
      expect(firstRow(op6Read.data, 'p6')).toMatchObject({
        id: 'proj-1',
        title: 'Flamme',
        owner: { ' $fragments': { UserBadge: { parent: 'User:u-1', variables: {} } } },
      });
      const op6Unmasked = op6Cache.read<Record<string, unknown>>({
        selection: op6Selection,
        variables: {},
        mask: false,
      });
      expect(firstRow(op6Unmasked.data, 'p6')).toMatchObject({
        id: 'proj-1',
        title: 'Flamme',
        owner: { name: 'Ada', avatar: { width: 64 } },
      });

      const sharedSelectionText = ['Op1', 'Op2', 'Op3', 'Op4', 'Op5', 'Op6']
        .map((name) => {
          const text = compiled.artifact(name);
          return text.slice(text.indexOf('"selection":'), text.indexOf('"input":'));
        })
        .join('\n');
      const unsharedSelectionText = ['Op1', 'Op2', 'Op3', 'Op4', 'Op5', 'Op6']
        .map((name) => JSON.stringify(compiled.document(name).selection, null, 4))
        .join('\n');
      expect(Buffer.byteLength(sharedSelectionText)).toBeLessThan(
        Buffer.byteLength(unsharedSelectionText) * 0.5,
      );
      expect(gzipSync(sharedSelectionText).byteLength).toBeLessThan(
        gzipSync(unsharedSelectionText).byteLength,
      );
      expect(compiled.artifact('Op1')).toContain('_sf([[_f0, 1]]');
      expect(compiled.artifact('Op6')).toContain('_sf([[_f0, 0]]');
    } finally {
      await compiled.dispose();
    }
  });

  it('omits redundant default-key entries from cacheKeys so omitted id falls back silently without FLM4001', async () => {
    const schema = `
      type AIAnalyticsUsage { id: ID! totalTokens: Int! }
      type EmbeddedItem { id: ID! label: String! }
      type CustomItem { id: ID! slug: String! label: String! }
      type Query {
        usage: AIAnalyticsUsage!
        embedded: EmbeddedItem!
        custom: CustomItem!
      }
    `;
    const compiled = await compile(
      {
        'schema.graphql': schema,
        'src/Usage.gql':
          'query Usage { usage { totalTokens } embedded { id label } custom { slug label } }',
      },
      {
        types: {
          EmbeddedItem: { keys: [] },
          CustomItem: { keys: ['slug'] },
        },
      },
    );
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    try {
      expect(compiled.diagnostics).toEqual([]);
      const runtimeIndex = compiled.file('runtime/index.ts');
      expect(runtimeIndex).not.toContain('"AIAnalyticsUsage"');
      expect(runtimeIndex).toContain('"EmbeddedItem": []');
      expect(runtimeIndex).toContain('"CustomItem": ["slug"]');

      const evalDir = await emitEvalTree(compiled, '.flamme-cachekeys-eval');
      const runtimeMod: unknown = await import(
        /* @vite-ignore */ pathToFileURL(join(evalDir, 'runtime/index.mjs')).href
      );
      const rawCacheKeys =
        typeof runtimeMod === 'object' && runtimeMod !== null && 'cacheKeys' in runtimeMod
          ? runtimeMod.cacheKeys
          : undefined;
      const cacheKeys =
        typeof rawCacheKeys === 'object' && rawCacheKeys !== null
          ? Object.fromEntries(
              Object.entries(rawCacheKeys).filter(
                (entry): entry is [string, readonly string[]] =>
                  Array.isArray(entry[1]) &&
                  entry[1].every((item): item is string => typeof item === 'string'),
              ),
            )
          : {};
      const cache = new Cache({ keys: cacheKeys, defaultKeys: ['id'] });
      const selection = await evaluateSelection(compiled, 'Usage');

      cache.write({
        selection,
        data: {
          usage: { __typename: 'AIAnalyticsUsage', totalTokens: 42 },
          embedded: { __typename: 'EmbeddedItem', id: 'e-1', label: 'inline' },
          custom: { __typename: 'CustomItem', slug: 'alpha', label: 'custom' },
        },
        variables: {},
      });
      expect(warnings).toEqual([]);
      expect(cache.read<Record<string, unknown>>({ selection, variables: {} }).data).toMatchObject({
        usage: { totalTokens: 42 },
        embedded: { id: 'e-1', label: 'inline' },
        custom: { slug: 'alpha', label: 'custom' },
      });

      cache.write({
        selection,
        data: {
          usage: { __typename: 'AIAnalyticsUsage', totalTokens: 50 },
          embedded: { __typename: 'EmbeddedItem', id: 'e-1', label: 'inline' },
          custom: { __typename: 'CustomItem', label: 'missing-slug' },
        },
        variables: {},
      });
      expect(
        warnings.some((entry) => entry.includes('FLM4001') && entry.includes('CustomItem')),
      ).toBe(true);
      expect(warnings.some((entry) => entry.includes('AIAnalyticsUsage'))).toBe(false);
    } finally {
      console.warn = originalWarn;
      await compiled.dispose();
    }
  });

  it('minifies operation raw SDL, omits fragment raw SDL, shares _r chunks, and recursively merges overlapping _sf subtrees', async () => {
    const schema = `
      type Browser { id: ID! name: String! channel: String! version: String! }
      type Spec { id: ID! relative: String! specType: String! }
      type Project {
        id: ID!
        title: String!
        currentTestingType: String
        browser: Browser
        specs: [Spec!]!
        extra: String
        ${Array.from({ length: 120 }, (_, index) => `projectMetricField${index}: String`).join('\n        ')}
      }
      type Settings { id: ID! editor: String! telemetry: Boolean! }
      type Query {
        currentProject: Project
        localSettings: Settings
      }
    `;
    const compiled = await compileFixture(
      {
        'schema.graphql': schema,
        'src/FragA.gql': `
          fragment FragA on Query {
            currentProject {
              id
              title
              browser { id name channel version }
            }
            localSettings { id editor }
          }
        `,
        'src/FragB.gql': `
          fragment FragB on Query {
            currentProject {
              id
              currentTestingType
              specs { id relative specType }
            }
            localSettings { id telemetry }
          }
        `,
        'src/LaunchpadMain.gql': `
          query LaunchpadMain {
            ...FragA
            ...FragB
            currentProject { id extra }
          }
        `,
        'src/LaunchpadSecondary.gql': `
          query LaunchpadSecondary {
            ...FragA
            ...FragB
          }
        `,
        ...Object.fromEntries(
          Array.from({ length: 20 }, (_, index) => [
            `src/ExtraFrag${index}.gql`,
            `
              fragment ExtraFrag${index} on Project {
                id
                ${Array.from({ length: 6 }, (__, f) => `projectMetricField${index * 6 + f}`).join('\n                ')}
              }
            `,
          ]),
        ),
        ...Object.fromEntries(
          Array.from({ length: 20 }, (_, index) => [
            `src/Screen${index}.gql`,
            `
              query Screen${index} {
                ...FragA
                ...FragB
                currentProject {
                  id
                  ...ExtraFrag${index % 20}
                  ...ExtraFrag${(index + 1) % 20}
                  ...ExtraFrag${(index + 2) % 20}
                  ...ExtraFrag${(index + 3) % 20}
                }
              }
            `,
          ]),
        ),
      },
      {
        schemaPath: './schema.graphql',
        include: ['src/**/*.gql'],
        fragmentOwnership: 'off',
      },
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
      const fragA = compiled.artifact('FragA');
      const fragB = compiled.artifact('FragB');
      const mainOp = compiled.artifact('LaunchpadMain');
      const secondaryOp = compiled.artifact('LaunchpadSecondary');

      expect(fragA).toContain('"raw": ""');
      expect(fragB).toContain('"raw": ""');
      expect(fragA).toContain('export const _r = "fragment FragA on Query{');
      expect(fragB).toContain('export const _r = "fragment FragB on Query{');
      expect(fragA).not.toContain('"scalarKeys"');
      expect(mainOp).not.toContain('"scalarKeys"');
      expect(mainOp).toContain('_sf([[_f0, 3], [_f1, 3]]');
      expect(mainOp).not.toContain('"channel"');
      expect(mainOp).not.toContain('"specType"');
      expect(mainOp).toContain('${_r0}');
      expect(mainOp).toContain('${_r1}');
      expect(secondaryOp).toContain('_sf([[_f0, 3], [_f1, 3]]');

      const evalDir = await emitEvalTree(compiled, '.flamme-compact-eval');
      const loadArtifact = async (
        name: string,
      ): Promise<{
        readonly raw: string;
        readonly hash: string;
        readonly selection: SubscriptionSelection;
      }> => {
        const mod: unknown = await import(
          /* @vite-ignore */ pathToFileURL(join(evalDir, `artifacts/${name}.mjs`)).href
        );
        if (typeof mod !== 'object' || mod === null || !('default' in mod)) {
          throw new Error(`missing default export on ${name}`);
        }
        const art: unknown = mod.default;
        if (
          typeof art !== 'object' ||
          art === null ||
          !('raw' in art) ||
          !('hash' in art) ||
          !('selection' in art) ||
          typeof art.raw !== 'string' ||
          typeof art.hash !== 'string' ||
          typeof art.selection !== 'object' ||
          art.selection === null
        ) {
          throw new Error(`invalid artifact shape on ${name}`);
        }
        return {
          raw: art.raw,
          hash: art.hash,
          selection: art.selection,
        };
      };

      const [evalFragA, evalFragB, evalMain, evalSecondary] = await Promise.all([
        loadArtifact('FragA'),
        loadArtifact('FragB'),
        loadArtifact('LaunchpadMain'),
        loadArtifact('LaunchpadSecondary'),
      ]);

      expect(evalFragA.raw).toBe('');
      expect(evalFragB.raw).toBe('');
      expect(evalFragA.hash).toBe(compiled.document('FragA').hash);
      expect(evalMain.raw).toBe(compiled.document('LaunchpadMain').raw);
      expect(evalSecondary.raw).toBe(compiled.document('LaunchpadSecondary').raw);
      expect(hashDocument(evalMain.raw)).toBe(evalMain.hash);
      expect(hashDocument(evalSecondary.raw)).toBe(evalSecondary.hash);
      expect(evalMain.raw).not.toContain('\n');
      expect(() => parseGraphQL(evalMain.raw)).not.toThrow();
      expect(() => parseGraphQL(evalSecondary.raw)).not.toThrow();

      const browserSelection =
        evalMain.selection.fields?.['currentProject']?.selection?.fields?.['browser']?.selection;
      expect(browserSelection?.scalarKeys).toEqual([
        '__typename',
        'channel',
        'id',
        'name',
        'version',
      ]);

      const cache = new Cache({ defaultKeys: ['id'] });
      cache.registerFragment('FragA', evalFragA.selection);
      cache.registerFragment('FragB', evalFragB.selection);
      const payload = {
        currentProject: {
          __typename: 'Project',
          id: 'p1',
          title: 'Cypress',
          currentTestingType: 'e2e',
          extra: 'direct',
          browser: {
            __typename: 'Browser',
            id: 'b1',
            name: 'Chrome',
            channel: 'stable',
            version: '125',
          },
          specs: [{ __typename: 'Spec', id: 's1', relative: 'a.cy.ts', specType: 'integration' }],
        },
        localSettings: {
          __typename: 'Settings',
          id: 'l1',
          editor: 'code',
          telemetry: true,
        },
      };
      cache.write({ selection: evalMain.selection, data: payload, variables: {} });
      const masked = cache.read<Record<string, unknown>>({
        selection: evalMain.selection,
        variables: {},
      });
      const unmasked = cache.read<Record<string, unknown>>({
        selection: evalMain.selection,
        variables: {},
        mask: false,
      });
      expect(masked.partial).toBe(false);
      expect(masked.data?.['currentProject']).toMatchObject({ id: 'p1', extra: 'direct' });
      expect(masked.data?.['currentProject']).not.toHaveProperty('title');
      expect(masked.data?.['currentProject']).not.toHaveProperty('currentTestingType');
      expect(unmasked.data).toMatchObject({
        currentProject: {
          id: 'p1',
          title: 'Cypress',
          currentTestingType: 'e2e',
          extra: 'direct',
          browser: { name: 'Chrome', channel: 'stable' },
          specs: [{ relative: 'a.cy.ts', specType: 'integration' }],
        },
        localSettings: { id: 'l1', editor: 'code', telemetry: true },
      });

      const artifactNames = [
        'FragA',
        'FragB',
        'LaunchpadMain',
        'LaunchpadSecondary',
        ...Array.from({ length: 20 }, (_, index) => `ExtraFrag${index}`),
        ...Array.from({ length: 20 }, (_, index) => `Screen${index}`),
      ];
      const compactJs = [
        compiled.file('runtime/selection.ts'),
        ...artifactNames.map((name) => compiled.artifact(name)),
      ]
        .map(stripToJs)
        .join('\n');
      const uncompactedJs = artifactNames
        .map((name) => {
          const doc = compiled.document(name);
          return `const artifact = ${JSON.stringify({
            name: doc.name,
            kind: doc.kind,
            hash: doc.hash,
            raw: doc.raw,
            rootType: doc.rootType,
            selection: doc.selection,
            input: doc.input,
          })}; export default artifact;`;
        })
        .join('\n');
      expect(Buffer.byteLength(compactJs)).toBeLessThan(Buffer.byteLength(uncompactedJs) * 0.5);
      expect(gzipSync(compactJs).byteLength).toBeLessThan(gzipSync(uncompactedJs).byteLength);
    } finally {
      await compiled.dispose();
    }
  });

  it('registers .ts-defined graphql(`fragment ...`) definitions in FlammeFragmentRegistry via ambient.d.ts for content-mapper typechecking', async () => {
    const schema = `
      type Avatar { id: ID! url: String! }
      type User { id: ID! name: String! email: String! avatar: Avatar! }
      type Query { user: User }
    `;
    const compiled = await compileFixture(
      {
        'schema.graphql': schema,
        'src/fragments/avatar.ts':
          "import { graphql } from '$flamme'\nexport const AvatarFields = graphql`fragment AvatarFields on Avatar { id url }`\n",
        'src/fragments/user.ts':
          "import { graphql } from '$flamme'\nexport const UserFields = graphql('fragment UserFields on User { id name email avatar { ...AvatarFields } }')\n",
        'src/fragments/GqlOnly.gql': 'fragment GqlOnly on User { id }\n',
        'src/queries/GetUser.gql': 'query GetUser { user { id ...UserFields ...GqlOnly } }\n',
      },
      {
        schemaPath: './schema.graphql',
        include: ['src/**/*.{ts,gql}'],
        defaultFragmentMasking: 'disable',
      },
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
      const ambient = compiled.file('ambient.d.ts');
      expect(ambient).toContain('interface FlammeFragmentRegistry {');
      expect(ambient).toContain('readonly "default:UserFields": {');
      expect(ambient).toContain('readonly "default:AvatarFields": {');
      expect(ambient).not.toContain('"default:GqlOnly"');
      expect(ambient).toContain("import('./artifacts/UserFields').UserFields$unmasked");
      expect(ambient).toContain("import('./artifacts/AvatarFields').AvatarFields$key");

      const checkDir = join(compiled.config.projectDir, '.flamme-registry-check');
      await mkdir(join(checkDir, 'artifacts'), { recursive: true });
      await mkdir(join(checkDir, 'runtime'), { recursive: true });
      await mkdir(join(checkDir, 'node_modules/@flamme-graphql'), { recursive: true });
      await symlink(
        join(REPO_ROOT, 'packages/runtime'),
        join(checkDir, 'node_modules/@flamme-graphql/runtime'),
        'dir',
      ).catch(() => undefined);

      await Promise.all([
        writeFile(join(checkDir, 'ambient.d.ts'), ambient, 'utf8'),
        writeFile(join(checkDir, 'runtime/index.ts'), compiled.file('runtime/index.ts'), 'utf8'),
        writeFile(
          join(checkDir, 'runtime/selection.ts'),
          compiled.file('runtime/selection.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/AvatarFields.ts'),
          compiled.file('artifacts/AvatarFields.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/UserFields.ts'),
          compiled.file('artifacts/UserFields.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/GqlOnly.ts'),
          compiled.file('artifacts/GqlOnly.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'artifacts/GetUser.ts'),
          compiled.file('artifacts/GetUser.ts'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'mapped-query.ts'),
          [
            'export {}',
            'declare global { interface FlammeFragmentRegistry {} }',
            'type __FlammeFragmentUnmasked<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly unmasked: infer U } ? U : {}) : {};',
            'type __FlammeFragmentSpreads<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly spreads: infer S } ? S : {}) : {};',
            'type __FlammeFragmentOwner<C extends string, F extends string> = `${C}:${F}` extends keyof FlammeFragmentRegistry ? (FlammeFragmentRegistry[`${C}:${F}`] extends { readonly owner: infer O } ? O : never) : never;',
            'export type MappedUser = { readonly id: string } & __FlammeFragmentUnmasked<"default", "UserFields">',
            'export type MappedSpreads = __FlammeFragmentSpreads<"default", "UserFields">',
            'export type MappedOwner = __FlammeFragmentOwner<"default", "UserFields">',
            'declare const u: MappedUser',
            'export const userName: string = u.name',
            'export const userEmail: string = u.email',
            'export const avatarUrl: string = u.avatar.url',
            'export const ownerCheck: "User" = null as unknown as MappedOwner',
            'declare const spreads: MappedSpreads',
            'export const hasRef = spreads.UserFields',
            '// @ts-expect-error non-existent field on .ts fragment must still error',
            'export const badField = u.doesNotExist',
            '',
          ].join('\n'),
          'utf8',
        ),
        writeFile(
          join(checkDir, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2023',
              lib: ['ES2023'],
              module: 'ESNext',
              moduleResolution: 'bundler',
              moduleDetection: 'force',
              strict: true,
              verbatimModuleSyntax: true,
              isolatedModules: true,
              noEmit: true,
              skipLibCheck: true,
            },
            include: ['ambient.d.ts', 'runtime/index.ts', 'artifacts/**/*.ts', 'mapped-query.ts'],
          }),
          'utf8',
        ),
      ]);
      await execFileAsync(process.execPath, [TSC, '-p', join(checkDir, 'tsconfig.json')]);
    } finally {
      await compiled.dispose();
    }
  });

  it('injects missing key fields into wire raw SDL so spec-compliant servers normalize without OMITTED_FIELD or null data', async () => {
    const schemaSdl = `
      type Query {
        systemImportState: SystemImportState!
        ticket(id: ID!): Ticket
      }
      type Mutation {
        ticketArticleTranslateMany(ticketId: ID!): TranslatePayload!
      }
      type SystemImportState {
        id: ID!
        active: Boolean!
      }
      type Ticket {
        id: ID!
        title: String!
      }
      type TranslatePayload {
        article: SystemImportState!
      }
    `;
    const compiled = await compile({
      'schema.graphql': schemaSdl,
      'src/ImportState.gql': 'query ImportState { systemImportState { active } }',
      'src/TranslateArticles.gql':
        'mutation TranslateArticles($ticketId: ID!) { ticketArticleTranslateMany(ticketId: $ticketId) { article { active } } }',
      'src/TicketTitle.gql': 'fragment TicketTitle on Ticket { title }',
      'src/TicketPage.gql': 'query TicketPage($id: ID!) { ticket(id: $id) { ...TicketTitle } }',
    });
    try {
      expect(compiled.diagnostics).toEqual([]);
      const importDoc = compiled.document('ImportState');
      const translateDoc = compiled.document('TranslateArticles');
      const ticketPageDoc = compiled.document('TicketPage');
      const ticketFragFile = compiled.file('artifacts/TicketTitle.ts');

      expect(importDoc.raw).toBe('query ImportState{systemImportState{__typename active id}}');
      expect(translateDoc.raw).toBe(
        'mutation TranslateArticles($ticketId: ID!){ticketArticleTranslateMany(ticketId: $ticketId){__typename article{__typename active id}}}',
      );
      expect(ticketFragFile).toContain(
        'export const _r = "fragment TicketTitle on Ticket{__typename id title}"',
      );

      const executableSchema = buildSchema(schemaSdl);
      const rootValue = {
        systemImportState: () => ({ id: 'state-1', active: true }),
        ticket: ({ id }: { readonly id: string }) => ({ id, title: 'Printer offline' }),
        ticketArticleTranslateMany: () => ({
          article: { id: 'art-42', active: false },
        }),
      };

      const cache = new Cache({ keys: {}, defaultKeys: ['id'] });
      const [importSel, translateSel, ticketPageSel] = await Promise.all([
        evaluateSelection(compiled, 'ImportState'),
        evaluateSelection(compiled, 'TranslateArticles'),
        evaluateSelection(compiled, 'TicketPage'),
      ]);

      const queryResponse = graphqlSync({
        schema: executableSchema,
        source: importDoc.raw,
        rootValue,
      });
      expect(queryResponse.errors).toBeUndefined();
      const queryData: Record<string, unknown> = { ...queryResponse.data };
      expect(cache.detectPayloadOmissions(importSel, queryData, {}, null)).toEqual([]);
      cache.write({ selection: importSel, data: queryData, variables: {} });
      const queryRead = cache.read<Record<string, unknown>>({
        selection: importSel,
        parent: '_ROOT_',
        variables: {},
      });
      expect(queryRead.partial).toBe(false);
      expect(queryRead.data).toEqual({
        systemImportState: { id: 'state-1', active: true },
      });

      const mutationResponse = graphqlSync({
        schema: executableSchema,
        source: translateDoc.raw,
        rootValue,
        variableValues: { ticketId: 't-1' },
      });
      expect(mutationResponse.errors).toBeUndefined();
      const mutationData: Record<string, unknown> = { ...mutationResponse.data };
      expect(
        cache.detectPayloadOmissions(translateSel, mutationData, { ticketId: 't-1' }, null),
      ).toEqual([]);
      cache.write({
        selection: translateSel,
        data: mutationData,
        variables: { ticketId: 't-1' },
      });
      const mutationRead = cache.read<Record<string, unknown>>({
        selection: translateSel,
        parent: '_ROOT_',
        variables: { ticketId: 't-1' },
      });
      expect(mutationRead.partial).toBe(false);
      expect(mutationRead.data).toEqual({
        ticketArticleTranslateMany: { article: { id: 'art-42', active: false } },
      });

      const ticketResponse = graphqlSync({
        schema: executableSchema,
        source: ticketPageDoc.raw,
        rootValue,
        variableValues: { id: 't-9' },
      });
      expect(ticketResponse.errors).toBeUndefined();
      const ticketData: Record<string, unknown> = { ...ticketResponse.data };
      expect(cache.detectPayloadOmissions(ticketPageSel, ticketData, { id: 't-9' }, null)).toEqual(
        [],
      );
    } finally {
      await compiled.dispose();
    }
  });
});
