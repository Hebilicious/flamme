/**
 * The artifact modules and the aggregate members of the generated tree, as the
 * Rust compiler emits them. Every case compiles a fixture through the shared
 * harness and asserts on the bytes of the generated file: the emitter is the
 * compiler, so there is no second emitter to compare against.
 */

import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import type { FlammeConfig } from '../src/config.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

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

describe('emitter', () => {
  it('emits a compiling artifact for a plain query, with only the used imports', async () => {
    const compiled = await compile({ 'src/A.gql': 'query A { species(id: 1) { id name } }' });
    const source = compiled.artifact('A');
    expect(source).toContain("import type { Artifact } from '@flamme-graphql/runtime'");
    expect(source).not.toContain('LoadingType');
    expect(source).toContain('query A {');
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
    expect(ambient).toContain("declare module '*/Info.graphql'");
    expect(ambient).not.toContain('Fav.gql');
    const manifest: {
      readonly documents: readonly { readonly name: string }[];
      readonly fragments: Readonly<Record<string, string>>;
      readonly compiler: string;
    } = JSON.parse(compiled.file('manifest.json'));
    expect(manifest.documents.map((entry) => entry.name).toSorted()).toEqual(['Fav', 'Info']);
    expect(manifest.fragments['Fav']).toBe('Species');
    expect(manifest.compiler).toMatch(/^\d/);
    await compiled.dispose();

    const narrowed = await compile(files, { routing: { documentExtensions: ['.gql'] } });
    expect(narrowed.file('ambient.d.ts')).toContain("declare module '*/Info.gql'");
    expect(narrowed.file('ambient.d.ts')).not.toContain('Info.graphql');
    await narrowed.dispose();

    const extended = await compile(files, {
      routing: { documentExtensions: ['.gql', '.graphql', '.graphqls'] },
    });
    expect(extended.file('ambient.d.ts')).toContain("declare module '*/Info.graphqls'");
    await extended.dispose();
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
      const inputs = compiled.file('graphql/inputs.ts');
      expect(inputs).toContain("import type { Kind$options } from './enums'");
      expect(inputs).toContain("import type { DateValue } from './scalars'");
      expect(inputs).toContain("import type DecimalValue from './decimal'");
      expect(inputs).toContain('readonly cursor?: string | null;');
      expect(inputs).toContain('readonly kinds: ReadonlyArray<Kind$options>;');
      expect(inputs).toContain('readonly price: DecimalValue;');
      expect(inputs).toContain('readonly since?: DateValue | null;');

      const checkDir = join(compiled.config.projectDir, '.flamme-inputs-check');
      await mkdir(join(checkDir, 'graphql'), { recursive: true });
      await Promise.all([
        writeFile(join(checkDir, 'graphql/enums.ts'), compiled.file('graphql/enums.ts'), 'utf8'),
        writeFile(join(checkDir, 'graphql/inputs.ts'), inputs, 'utf8'),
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
});
