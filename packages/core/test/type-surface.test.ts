/**
 * The type surface of a compiled document and a fragment (`apps/docs/content/types.md`): one fixture
 * that exercises variables and their optionality, custom scalars, `@include`/`@skip` optionality,
 * unions, interfaces and inline fragments, aliases, `@defer` readiness types, `@required`,
 * fragment references and `$unmasked`.
 *
 * The generated types are asserted two ways. The emitted declarations are read as text, so a shape
 * that changes is a failure that names the declaration; and one hand-written TypeScript file is
 * compiled over the generated tree with a single `tsc --noEmit` invocation, so the shapes are also
 * checked where a reader would use them. The file carries `@ts-expect-error` on each read the types
 * must reject: a field contributed only by a masked spread, a deferred field before its patch, a
 * variable of the wrong type, an enum member that does not exist, and a key whose `$fragments`
 * marker is optional where the type requires it (an unused suppression is itself a compile error, so
 * both directions are pinned). The `$key` case is deliberately not a fresh object literal: excess
 * property checking would satisfy the suppression even if the marker were optional.
 */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitTree } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { prepareProject, validateProject } from '../src/validate.js';
import { createFixtureProject, type FixtureProject } from './fixtures.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

/** Two scalars: one mapped in the config, one left unmapped so it stays `unknown`. */
const SDL = `scalar DateTime
scalar Opaque

enum Episode {
	NEWHOPE
	EMPIRE
	JEDI
}

interface Node {
	id: ID!
}

type Human implements Node {
	id: ID!
	name: String!
	homePlanet: String
	friends: [Node!]!
	createdAt: DateTime!
}

type Droid implements Node {
	id: ID!
	name: String!
	primaryFunction: String
	createdAt: DateTime!
}

union SearchResult = Human | Droid

type Query {
	search(text: String!, first: Int, episode: Episode): [SearchResult!]!
	node(id: ID!): Node
	hero: Human
	now: DateTime!
	secret: Opaque!
}
`;

/**
 * One of every variable shape: `String!` (required), `Int` (optional and nullable), `Boolean!`
 * with a default (optional), a nullable enum, and an `ID!` (required, typed `string`).
 */
const SEARCH = `query Search($text: String!, $first: Int, $withDetail: Boolean! = true, $skipName: Boolean!, $id: ID!, $episode: Episode) {
	search(text: $text, first: $first, episode: $episode) {
		... on Human {
			id
			callsign: name
			name @include(if: $withDetail)
			homePlanet @skip(if: $skipName)
			...HumanFriends
			...HumanExtra @defer(label: "humanExtra")
		}
		... on Droid {
			id
			name
			primaryFunction @include(if: $withDetail)
		}
	}
	node(id: $id) {
		__typename
		id
		... on Human {
			homePlanet @required
		}
		... on Droid {
			primaryFunction
		}
	}
	hero {
		id
		...HumanExtra @defer(label: "heroExtra")
	}
	timestamp: now
	secret
}
`;

const HUMAN_FRIENDS = 'fragment HumanFriends on Human { friends { id } }\n';
const HUMAN_EXTRA = 'fragment HumanExtra on Human { createdAt }\n';

/**
 * The hand-written file the corpus compiles over the generated tree. It reads the generated types
 * the way an application would: a child's `$key` from a parent value, a fragment's own `$data`, the
 * unmasked view, the readiness predicates, and the variables object.
 */
const CHECK_FILE = `import type { FragmentRef, QueryResult } from '@flamme/runtime'
import type { HumanFriends$key, HumanFriends$data } from './artifacts/HumanFriends'
import type { Search$result, Search$input, Search$unmasked } from './artifacts/Search'
import { hasHeroExtra, hasHumanExtra, isHeroExtraReady, isHumanExtraReady } from './artifacts/Search'

/** The union member a Human narrows to, and the unmasked view of the same field. */
type HumanHit = Extract<Search$result['search'][number], { readonly __typename: 'Human' }>
type HumanUnmasked = Extract<Search$unmasked['search'][number], { readonly __typename: 'Human' }>

declare const hit: HumanHit
declare const unmaskedHit: HumanUnmasked
declare const hero: NonNullable<Search$unmasked['hero']>
declare const result: QueryResult<Search$result>
declare const friends: HumanFriends$data
declare const unmasked: Search$unmasked

/** A masked parent value satisfies the child's $key: the marker entry is what a read writes. */
export const heroFriendsKey: HumanFriends$key = hit
/** The fragment's own view has the fields the fragment selected. */
export const firstFriend: string = friends.friends[0]!.id
/** A literal __typename in the unmasked view; the interface element stays \`string\`. */
export const heroTypename: 'Human' = hero.__typename
/** The readiness predicates answer from the label alone. */
export const heroReady: boolean = isHeroExtraReady(result)
export const humanExtraReady: boolean = isHumanExtraReady(result)
/** The \`has<Label>\` predicate narrows a deferred selection to its loaded shape. */
export function readHero(): string {
	return hasHeroExtra(hero) ? hero.createdAt.toISOString() : ''
}
export function readHumanExtra(): string {
	return hasHumanExtra(unmaskedHit) ? unmaskedHit.createdAt.toISOString() : ''
}
/** Variables: the required ones are present, the defaulted and nullable ones are optional. */
export const requiredVariables: Search$input = { text: 'r2', id: '1', skipName: false }
export const optionalVariables: Search$input = {
	text: 'r2',
	id: '1',
	skipName: false,
	withDetail: false,
	first: 3,
	episode: 'EMPIRE'
}
/** The configured scalar and the enum variable both reach the generated types. */
export const timestamp: Date = unmasked.timestamp
export const episode: Search$input['episode'] = 'EMPIRE'

/**
 * The abstract selection is total: a schema type the document does not name lands in the "%other"
 * branch. This switch has no default case, so renaming or dropping that branch leaves a case that no
 * longer overlaps the union (TS2678) and a path that returns nothing (TS7030).
 */
export function searchKind(value: Search$result['search'][number]): string {
	switch (value.__typename) {
		case 'Human':
			return value.callsign
		case 'Droid':
			return value.primaryFunction ?? ''
		case '%other':
			return 'other'
	}
}

/* --- the reads the generated types must reject --- */
// @ts-expect-error a field contributed only by a masked spread is not on the parent's $result
export const maskedRead: Date = hit.createdAt
// @ts-expect-error a deferred field is optional until its patch lands
export const unreadyRead: string = hero.createdAt.toISOString()
// @ts-expect-error String! is a string, never a number
export const wrongVariables: Search$input = { text: 1, id: '1', skipName: false }
// @ts-expect-error the enum union has no such member
export const wrongEpisode: Search$input = { text: 'r2', id: '1', skipName: false, episode: 'EMPIRE ' }
/**
 * A key whose marker entry is optional. It shares the property name with the real marker, so
 * weak-type detection cannot decide the assignment: only the marker's requiredness can.
 */
declare const optionalMarker: {
	readonly " $fragments"?: { readonly HumanFriends: FragmentRef }
	readonly friends: readonly { readonly id: string }[]
}
// @ts-expect-error the " $fragments" marker is required, so an optional one is not a fragment $key
export const rawKey: HumanFriends$key = optionalMarker
`;

interface Corpus {
  readonly project: FixtureProject & { config: ResolvedConfig };
  readonly schema: SchemaIndex;
  readonly documents: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly files: ReadonlyMap<string, string>;
}

/** Compiles the fixture project: schema, documents, validation, IR and the emitted tree. */
async function compileCorpus(): Promise<Corpus> {
  const project = await createFixtureProject({
    'schema.graphql': SDL,
    'src/Search.gql': SEARCH,
    'src/HumanFriends.gql': HUMAN_FRIENDS,
    'src/HumanExtra.gql': HUMAN_EXTRA,
  });
  const config = resolveConfig(
    {
      schemaPath: './schema.graphql',
      include: ['src/**/*.gql'],
      scalars: { DateTime: { type: 'Date' } },
    },
    project.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  const diagnostics = [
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
  const documents = extracted.documents.map((document) => buildIr(document, index, schema, config));
  return {
    project: { ...project, config },
    schema,
    documents,
    diagnostics,
    files: emitTree(documents, schema, config),
  };
}

describe('the generated type surface', () => {
  let corpus: Corpus;

  beforeAll(async () => {
    corpus = await compileCorpus();
  }, 60_000);

  afterAll(async () => {
    await corpus.project.dispose();
  });

  /** One generated file's text, with a failure that names the file when it is missing. */
  const emitted = (path: string): string => {
    const text = corpus.files.get(path);
    if (text === undefined) {
      throw new Error(`the generated tree has no ${path}`);
    }
    return text;
  };

  /** The block of one exported type alias, from its `export type` line to the next blank line. */
  const block = (path: string, name: string): string => {
    const text = emitted(path);
    const start = text.indexOf(`export type ${name}`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = text.indexOf('\n\n', start);
    return text.slice(start, end === -1 ? undefined : end);
  };

  it('compiles the corpus without diagnostics', () => {
    expect(corpus.diagnostics).toEqual([]);
    expect([...corpus.files.keys()].toSorted()).toEqual([
      'ambient.d.ts',
      'artifacts/HumanExtra.ts',
      'artifacts/HumanFriends.ts',
      'artifacts/Search.ts',
      'graphql/enums.ts',
      'graphql/inputs.ts',
      'index.ts',
      'manifest.json',
      'props.ts',
      'runtime/index.ts',
      'schema.graphql',
      'tsconfig.json',
    ]);
  });

  it('emits every variable with its optionality and the generated enum union', () => {
    const input = block('artifacts/Search.ts', 'Search$input');
    // A non-null variable with no default is required.
    expect(input).toContain('readonly text: string;');
    expect(input).toContain('readonly id: string;');
    expect(input).toContain('readonly skipName: boolean;');
    // Nullable, or non-null with a default: optional (spec §9.2).
    expect(input).toContain('readonly first?: number | null;');
    expect(input).toContain('readonly withDetail?: boolean;');
    expect(input).toContain('readonly episode?: Episode$options | null;');
    expect(emitted('artifacts/Search.ts')).toContain(
      "import type { Episode$options } from '../graphql/enums'",
    );
    expect(emitted('graphql/enums.ts')).toContain('| "NEWHOPE"');
  });

  it('maps a configured custom scalar and leaves an unmapped one `unknown`', () => {
    const result = block('artifacts/Search.ts', 'Search$result');
    expect(result).toContain('readonly timestamp: Date;');
    expect(result).toContain('readonly secret: unknown;');
    // No `any` ever reaches a generated type (spec §9.1).
    expect(emitted('artifacts/Search.ts')).not.toMatch(/readonly \w+: any;/);
  });

  it('makes an @include/@skip field optional and a @required field non-null', () => {
    const result = block('artifacts/Search.ts', 'Search$result');
    expect(result).toContain('readonly name?: string;');
    expect(result).toContain('readonly primaryFunction?: string | null;');
    expect(result).toContain('readonly homePlanet?: string | null;');
    // `@required` drops the `| null` the schema's `homePlanet: String` would otherwise carry.
    const node = result.slice(
      result.indexOf('readonly node: {'),
      result.indexOf('readonly hero: {'),
    );
    expect(node).toContain('readonly homePlanet: string;');
    expect(node).not.toContain('readonly homePlanet: string | null;');
  });

  it('emits the abstract selection as a total discriminated union, and the alias as its key', () => {
    const result = block('artifacts/Search.ts', 'Search$result');
    expect(result).toContain('readonly __typename: "Human";');
    expect(result).toContain('readonly __typename: "Droid";');
    expect(result).toContain('readonly __typename: "%other";');
    // The interface selection keeps the branch's own field non-null: it carries no directive.
    const node = result.slice(
      result.indexOf('readonly node: {'),
      result.indexOf('readonly hero: {'),
    );
    expect(node).toContain('readonly primaryFunction: string | null;');
    // An alias renames the response key; the Human branch keeps the aliased name non-null.
    expect(result).toContain('readonly callsign: string;');
  });

  it('carries a fragment reference brand in $result and inlines it in $unmasked', () => {
    const search = block('artifacts/Search.ts', 'Search$result');
    expect(search).toContain('readonly " $fragments": {');
    expect(search).toContain('HumanFriends: FragmentRef;');
    expect(search).toContain('HumanExtra: FragmentRef;');
    // A masked spread's composite field is a key with an erased value, and its scalars are absent.
    expect(search).toContain('readonly friends: ReadonlyArray<Record<string, never>>;');
    expect(search.slice(search.indexOf('readonly search:'))).not.toContain('readonly createdAt');

    const unmasked = block('artifacts/Search.ts', 'Search$unmasked');
    expect(unmasked).toContain('readonly friends: ReadonlyArray<{');
    expect(unmasked).toContain('readonly createdAt?: Date;');
    expect(unmasked).toContain('readonly __typename: "Human";');
    // An abstract element keeps the widened `__typename`; only a known concrete type is a literal.
    const friends = unmasked.slice(unmasked.indexOf('readonly friends: ReadonlyArray<{'));
    expect(friends).toContain('readonly __typename: string;');
  });

  it('emits the @defer readiness predicates over the result and the unmasked object', () => {
    const search = emitted('artifacts/Search.ts');
    expect(search).toContain(
      'export function isHumanExtraReady(result: QueryResult<Search$result>): boolean {',
    );
    expect(search).toContain(
      'export function hasHumanExtra(\n\tvalue: Incremental<NonNullable<Search$unmasked["search"]>[number]>,',
    );
    expect(search).toContain(
      'export function hasHeroExtra(\n\tvalue: Incremental<NonNullable<Search$unmasked["hero"]>>,',
    );
    // A `@defer` target inside a union branch reads its key off the branch that has it: the branch
    // type is `Extract`ed (indexing the whole union is not valid TypeScript) and the body checks
    // membership with `in`.
    expect(search).toContain(
      '\treadonly createdAt: NonNullable<Extract<NonNullable<Search$unmasked["search"]>[number], { readonly createdAt?: unknown }>["createdAt"]>;',
    );
    expect(search).toContain('\treturn "createdAt" in value && value["createdAt"] !== undefined;');
    // A concrete path keeps the direct indexed read.
    expect(search).toContain('\treturn value["createdAt"] !== undefined;');
    expect(search).toContain(
      "import type { Artifact, FragmentRef, Incremental, QueryResult } from '@flamme/runtime'",
    );
  });

  it('emits the fragment $key, $data and handle from the fragment module', () => {
    const friends = emitted('artifacts/HumanFriends.ts');
    expect(block('artifacts/HumanFriends.ts', 'HumanFriends$key')).toBe(
      'export type HumanFriends$key = {\n\treadonly " $fragments": {\n\t\treadonly HumanFriends: FragmentRef;\n\t};\n};',
    );
    const data = block('artifacts/HumanFriends.ts', 'HumanFriends$data');
    expect(data).toContain('readonly id: string;');
    expect(data).toContain('readonly friends: ReadonlyArray<{');
    // The fragment's own view is the masked flatten: no injected `__typename` in the element.
    expect(data).not.toContain('__typename');
    expect(friends).toContain(
      "export type HumanFriends = Artifact<'fragment', HumanFriends$data, never, HumanFriends$key>",
    );
  });

  it('re-exports the value and the types from the barrel', () => {
    const barrel = emitted('index.ts');
    expect(barrel).toContain("export { default as Search } from './artifacts/Search'");
    expect(barrel).toContain(
      "export type { Search$result, Search$input, Search$unmasked, Search$artifact } from './artifacts/Search'",
    );
    expect(barrel).toContain(
      "export type { HumanFriends$data, HumanFriends$key, HumanFriends$artifact } from './artifacts/HumanFriends'",
    );
  });

  it('compiles a hand-written check file over the generated tree', async () => {
    const runtimeDir = join(corpus.project.root, '.flamme-types');
    await Promise.all(
      [...corpus.files].map(async ([relative, content]) => {
        const target = join(runtimeDir, relative);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
      }),
    );
    // The check file is loaded from the generated directory, as an application module live in the
    // same program as the tree would be (the generated `tsconfig.json` includes `../src/**`).
    await writeFile(join(runtimeDir, 'check.ts'), CHECK_FILE, 'utf8');
    // Resolve the real runtime package (its built declarations) the way a user's `node_modules`
    // would, instead of reaching into its sources.
    const linkedModules = join(corpus.project.root, 'node_modules/@flamme');
    await mkdir(linkedModules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    // `props.ts` imports `vue`; the corpus does not read a prop descriptor, so it stays out of the
    // program and the check needs no extra install. The golden suite covers `props.ts`.
    await writeFile(
      join(runtimeDir, 'tsconfig.check.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            baseUrl: '.',
            paths: { $flamme: ['./index.ts'], '$flamme/*': ['./*'] },
            target: 'ES2023',
            lib: ['ES2023'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            moduleDetection: 'force',
            resolveJsonModule: true,
            types: [],
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noImplicitReturns: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: [
            'ambient.d.ts',
            'index.ts',
            'runtime/index.ts',
            'artifacts/**/*.ts',
            'graphql/**/*.ts',
            'check.ts',
          ],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const result = await execFileAsync(process.execPath, [
      TSC,
      '-p',
      join(runtimeDir, 'tsconfig.check.json'),
    ]).catch(
      (error: {
        readonly stdout?: string;
        readonly stderr?: string;
        readonly code?: string | number;
      }) => {
        // A non-zero exit is a compiler failure and carries the diagnostics, which the assertion
        // below prints. Anything else (a spawn failure, a killed process) is not a compiler result
        // and must fail the test loudly instead of satisfying `expect('').toBe('')`.
        if (typeof error.code !== 'number') {
          throw new Error(`tsc did not run: ${String(error.code)}`);
        }
        return { stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
      },
    );
    // One invocation: the positives, the five suppressed negatives and their unused-directive
    // errors are all decided by this single `tsc`.
    expect(`${result.stdout}${result.stderr}`.trim()).toBe('');
  }, 120_000);
});
