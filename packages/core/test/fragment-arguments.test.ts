/**
 * The compiler↔server↔cache contract for fragment arguments (§7.15) and conditional spreads (§7.6).
 *
 * Each case compiles real documents, executes the printed `raw` with graphql-js against a schema
 * whose resolvers record what they were asked for (the server), writes the response through the
 * runtime client, and reads it back through the references the masked read hands out. That chain
 * is what the issue's acceptance asks for: a binding travels with its reference, two bindings on
 * one record are two independent subscriptions, a false conditional spread is neither fetched nor
 * subscribed, and SSR serializes and hydrates bound references.
 */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { buildSchema, execute, parse, type ExecutionResult } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClient,
  fragmentKey,
  type Artifact,
  type ArtifactKind,
  type FragmentReference,
  type TransportRequest,
} from '@flamme-graphql/runtime';

import type { IrDocument } from '../src/ir.js';
import { compileFixture, type CompiledFixture } from './harness.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const SCHEMA = `type Query {
  species(id: Int!): Species
}
type Species {
  id: Int!
  name(locale: String): String!
  sprite: String!
}
`;

const LOCALIZED_NAME = `fragment LocalizedName($locale: String! = "en") on Species {
  name(locale: $locale)
}
`;
const SPRITE = 'fragment Sprite on Species { sprite }\n';
const NAMES = `query Names($id: Int!, $withSprite: Boolean!) {
  species(id: $id) {
    id
    name
    ...LocalizedName @as(name: "english")
    ...LocalizedName(locale: "ja") @as(name: "japanese")
    ...Sprite @include(if: $withSprite)
  }
}
`;

const NAMES_BY_LOCALE: Readonly<Record<string, string>> = { en: 'Bulbasaur', ja: 'フシギダネ' };

/** What the server was asked for: the `name` locales it resolved and how often `sprite` ran. */
interface ServerLog {
  readonly locales: (string | undefined)[];
  sprites: number;
}

/** The server: graphql-js executing the request's document, with resolvers that log their calls. */
function server(log: ServerLog) {
  const schema = buildSchema(SCHEMA);
  const root = {
    species: ({ id }: { id: number }) => ({
      id,
      name: ({ locale }: { locale?: string }) => {
        log.locales.push(locale);
        return locale === undefined ? 'Bulbasaur' : (NAMES_BY_LOCALE[locale] ?? '?');
      },
      sprite: () => {
        log.sprites += 1;
        return `front-${String(id)}.png`;
      },
    }),
  };
  return async (request: TransportRequest) => {
    const result: ExecutionResult = await execute({
      schema,
      document: parse(request.query),
      rootValue: root,
      variableValues: { ...request.variables },
    });
    return {
      data: result.data ?? null,
      ...(result.errors === undefined
        ? {}
        : { errors: result.errors.map((error) => ({ message: error.message })) }),
    };
  };
}

/** A runtime artifact built from a compiled document of the expected kind. */
function artifactOf<K extends ArtifactKind>(document: IrDocument, kind: K): Artifact<K> {
  if (document.kind !== kind) {
    throw new Error(`"${document.name}" is a ${document.kind}, not a ${kind}`);
  }
  return {
    name: document.name,
    kind,
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    stripVariables: [],
    pluginData: {},
    input: document.input,
  };
}

/** A plain-object view of a value. */
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a cache read is a plain object graph
  return value as Record<string, unknown>;
}

/** The ` $fragments` entry for `name` in a reference-carrying value. */
function reference(value: unknown, name: string): FragmentReference | undefined {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the marker holds references written by the read
  return record(record(value)[fragmentKey])[name] as FragmentReference | undefined;
}

const open: CompiledFixture[] = [];
let names: Artifact<'query'>;
let localizedName: Artifact<'fragment'>;
let sprite: Artifact<'fragment'>;
let raw: string;

beforeAll(async () => {
  const compiled = await compileFixture({
    'schema.graphql': SCHEMA,
    'src/Names.gql': NAMES,
    'src/LocalizedName.gql': LOCALIZED_NAME,
    'src/Sprite.gql': SPRITE,
  });
  open.push(compiled);
  const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
  if (errors.length > 0) {
    throw new Error(
      `unexpected compile errors: ${errors.map((entry) => entry.message).join('; ')}`,
    );
  }
  names = artifactOf(compiled.document('Names'), 'query');
  localizedName = artifactOf(compiled.document('LocalizedName'), 'fragment');
  sprite = artifactOf(compiled.document('Sprite'), 'fragment');
  raw = compiled.document('Names').raw;
});

afterAll(async () => {
  await Promise.all(open.map(async (fixture) => fixture.dispose()));
});

/** A client over the logging server, with the `Names` query already answered. */
async function answered(withSprite: boolean) {
  const log: ServerLog = { locales: [], sprites: 0 };
  const client = createClient({ fetch: server(log), defaultKeys: ['id'] });
  const result = await client.query(names, { variables: { id: 1, withSprite } });
  expect(result.errors).toBeNull();
  return { client, log, species: record(record(result.data)['species']) };
}

describe('the printed document', () => {
  it('sends each binding as its own clone, and keeps the spread condition for the server', () => {
    expect(raw.match(/^fragment LocalizedName_\w{6} on Species/gm)).toHaveLength(2);
    expect(raw).toContain('name(locale: "ja")');
    expect(raw).toContain('name(locale: "en")');
    expect(raw).toContain('...Sprite @include(if: $withSprite)');
    expect(raw).not.toContain('$locale');
    expect(raw).not.toMatch(/@as|LocalizedName\(|\$locale/);
  });
});

describe('two bindings of one fragment on one record', () => {
  it('fetch both values and hand out one reference per binding', async () => {
    const { log, species } = await answered(true);

    expect(log.locales).toHaveLength(3);
    expect(log.locales).toEqual(expect.arrayContaining(['en', 'ja', undefined]));
    expect(species['name']).toBe('Bulbasaur');
    expect(reference(species['english'], 'LocalizedName')).toEqual({
      parent: 'Species:1',
      variables: { locale: 'en' },
    });
    expect(reference(species['japanese'], 'LocalizedName')).toEqual({
      parent: 'Species:1',
      variables: { locale: 'ja' },
    });
  });

  it('are two independent subscriptions: a write under one binding notifies only its reader', async () => {
    const { client, species } = await answered(true);
    const english = reference(species['english'], 'LocalizedName');
    const japanese = reference(species['japanese'], 'LocalizedName');
    if (english === undefined || japanese === undefined) {
      throw new Error('both aliases carry a reference');
    }
    const before = client.cache.subscriptions.size;
    const seen: string[] = [];
    const stops = [
      client.subscribeFragment(localizedName, english, (result) => {
        seen.push(`en:${String(record(result.data)['name'])}`);
      }),
      client.subscribeFragment(localizedName, japanese, (result) => {
        seen.push(`ja:${String(record(result.data)['name'])}`);
      }),
    ];
    expect(client.cache.subscriptions.size).toBe(before + 2);
    expect(seen).toEqual(['en:Bulbasaur', 'ja:フシギダネ']);
    seen.length = 0;

    client.cache.write({
      selection: localizedName.selection,
      parent: japanese.parent,
      data: { __typename: 'Species', id: 1, name: 'Fushigidane' },
      variables: japanese.variables,
    });
    client.flushNow();

    expect(seen).toEqual(['ja:Fushigidane']);
    expect(record(client.readFragment(localizedName, english).data)['name']).toBe('Bulbasaur');
    for (const stop of stops) {
      stop();
    }
    expect(client.cache.subscriptions.size).toBe(before);
  });
});

describe('a false conditional spread', () => {
  it('is not fetched, hands out no reference and leaves nothing to subscribe to', async () => {
    const { client, log, species } = await answered(false);

    expect(log.sprites).toBe(0);
    expect(Object.hasOwn(record(species[fragmentKey]), 'Sprite')).toBe(true);
    expect(reference(species, 'Sprite')).toBeUndefined();
    expect(client.readFragment(sprite, reference(species, 'Sprite')).data).toBeNull();
  });

  it('leaves the reference undefined even when the data is already cached', async () => {
    const { client } = await answered(true);
    const excluded = client.readQuery(names, { id: 1, withSprite: false });
    const species = record(record(excluded.data)['species']);

    expect(reference(species, 'Sprite')).toBeUndefined();
    const included = record(
      record(client.readQuery(names, { id: 1, withSprite: true }).data)['species'],
    );
    expect(reference(included, 'Sprite')).toEqual({ parent: 'Species:1', variables: {} });
  });
});

describe('SSR', () => {
  it('serializes the bound fields and hydrates references that read the same values', async () => {
    const { client } = await answered(true);
    const payload: unknown = JSON.parse(JSON.stringify(client.serialize()));

    const browser = createClient({
      fetch: server({ locales: [], sprites: 0 }),
      defaultKeys: ['id'],
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the payload is the serialized cache above
    browser.hydrate(payload as ReturnType<typeof client.serialize>);
    const species = record(
      record(browser.readQuery(names, { id: 1, withSprite: true }).data)['species'],
    );
    const read = (alias: string): unknown =>
      record(browser.readFragment(localizedName, reference(species[alias], 'LocalizedName')).data)[
        'name'
      ];

    expect(reference(species['japanese'], 'LocalizedName')?.variables).toEqual({ locale: 'ja' });
    expect(read('english')).toBe('Bulbasaur');
    expect(read('japanese')).toBe('フシギダネ');
  });
});

describe('an unbound argument under a parent variable of the same name', () => {
  const LOC_SCHEMA = `type Query { species(id: Int!): Species }
type Species { id: Int! locName(locale: String): String! }
`;

  it('never writes the default-locale value under the parent variable’s key', async () => {
    const compiled = await compileFixture({
      'schema.graphql': LOC_SCHEMA,
      'src/Loc.gql': 'fragment Loc($locale: String) on Species { locName(locale: $locale) }\n',
      'src/Q.gql':
        'query Q($locale: String) { species(id: 1) { id ...Loc } other: species(id: 2) { id locName(locale: $locale) } }\n',
      'src/Q2.gql': 'query Q2 { species(id: 1) { id locName(locale: "fr") } }\n',
    });
    open.push(compiled);
    expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const schema = buildSchema(LOC_SCHEMA);
    const root = {
      species: ({ id }: { id: number }) => ({
        id,
        locName: ({ locale }: { locale?: string }) => `loc-${locale ?? 'none'}`,
      }),
    };
    const client = createClient({
      defaultKeys: ['id'],
      fetch: async (request: TransportRequest) => {
        const result = await execute({
          schema,
          document: parse(request.query),
          rootValue: root,
          variableValues: { ...request.variables },
        });
        return { data: result.data ?? null };
      },
    });
    const loc = artifactOf(compiled.document('Loc'), 'fragment');
    const q = artifactOf(compiled.document('Q'), 'query');
    const first = await client.query(q, { variables: { locale: 'fr' } });
    const ref = reference(record(record(first.data)['species']), 'Loc');
    expect(ref?.variables).toEqual({});
    expect(record(client.readFragment(loc, ref).data)['locName']).toBe('loc-none');

    await client.query(q, { variables: { locale: 'fr' }, policy: 'NetworkOnly' });
    const q2 = client.readQuery(artifactOf(compiled.document('Q2'), 'query'), {});
    expect(q2.partial).toBe(true);
  });
});

/** A resolver that answers with the arguments it was called with. */
function echo(args: unknown): string {
  return JSON.stringify(args);
}

describe('a fragment variable default against graphql-js 17', () => {
  const DEFAULTS_SCHEMA = `enum Fmt { Display Slug }
input Filter { lang: String = "inDefault" depth: Int }
type Query { species(id: Int!): Species }
type Species {
  id: Int!
  fmt(f: Fmt = Display): String
  echo(s: String = "fieldDefault"): String
  inp(i: Filter): String
}
`;
  const FMT = 'fragment Fmt($f: Fmt = Slug) on Species { fmt(f: $f) }\n';
  const INNER = 'fragment Inner($t: String = "innerDefault") on Species { echo(s: $t) }\n';
  const OUTER = 'fragment Outer($s: String) on Species { id ...Inner(t: $s) }\n';
  const INPUT = 'fragment Input($s: String) on Species { inp(i: { lang: $s, depth: 1 }) }\n';
  const FMT_QUERY = 'query FmtQuery($f: Fmt) { species(id: 1) { id ...Fmt(f: $f) } }\n';
  const OUTER_QUERY = 'query OuterQuery { species(id: 1) { id ...Outer } }\n';
  const INPUT_QUERY = 'query InputQuery { species(id: 1) { id ...Input } }\n';

  const schema = buildSchema(DEFAULTS_SCHEMA);
  const root = { species: ({ id }: { id: number }) => ({ id, fmt: echo, echo, inp: echo }) };

  /** What graphql-js 17 answers for the unresolved document, the RFC's reference behaviour. */
  function rfc(source: string, variableValues: Record<string, unknown>) {
    const document = parse(source, { experimentalFragmentArguments: true });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the reference query never defers, so the result is synchronous
    const result = execute({
      schema,
      document,
      rootValue: root,
      variableValues,
    }) as ExecutionResult;
    expect(result.errors).toBeUndefined();
    return record(record(result.data)['species']);
  }

  async function compiled() {
    const fixture = await compileFixture({
      'schema.graphql': DEFAULTS_SCHEMA,
      'src/Fmt.gql': FMT,
      'src/Inner.gql': INNER,
      'src/Outer.gql': OUTER,
      'src/Input.gql': INPUT,
      'src/FmtQuery.gql': FMT_QUERY,
      'src/OuterQuery.gql': OUTER_QUERY,
      'src/InputQuery.gql': INPUT_QUERY,
    });
    open.push(fixture);
    expect(fixture.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const requests: TransportRequest[] = [];
    const client = createClient({
      defaultKeys: ['id'],
      fetch: async (request: TransportRequest) => {
        requests.push(request);
        const result: ExecutionResult = await execute({
          schema,
          document: parse(request.query),
          rootValue: root,
          variableValues: { ...request.variables },
        });
        expect(result.errors).toBeUndefined();
        return { data: result.data ?? null };
      },
    });
    return { fixture, client, requests };
  }

  it.each([
    ['unset', {}],
    ['null', { f: null }],
    ['set', { f: 'Display' }],
  ])(
    'applies when the operation variable is %s, on the wire, in the key and in the reference',
    async (_, variables) => {
      const { fixture, client } = await compiled();
      const expected = rfc(FMT_QUERY + FMT, variables)['fmt'];
      const query = artifactOf(fixture.document('FmtQuery'), 'query');
      const result = await client.query(query, { variables });
      const ref = reference(record(record(result.data)['species']), 'Fmt');
      const read = client.readFragment(artifactOf(fixture.document('Fmt'), 'fragment'), ref);
      expect(read.partial).toBe(false);
      expect(record(read.data)['fmt']).toBe(expected);
    },
  );

  it('applies to an unbound outer variable forwarded to the inner fragment', async () => {
    const { fixture, client } = await compiled();
    const expected = rfc(OUTER_QUERY + OUTER + INNER, {})['echo'];
    expect(expected).toBe('{"s":"innerDefault"}');
    const result = await client.query(artifactOf(fixture.document('OuterQuery'), 'query'), {});
    const outerRef = reference(record(record(result.data)['species']), 'Outer');
    const outer = client.readFragment(artifactOf(fixture.document('Outer'), 'fragment'), outerRef);
    const innerRef = reference(record(outer.data), 'Inner');
    expect(innerRef?.variables).toEqual({ t: 'innerDefault' });
    const inner = client.readFragment(artifactOf(fixture.document('Inner'), 'fragment'), innerRef);
    expect(inner.partial).toBe(false);
    expect(record(inner.data)['echo']).toBe(expected);
  });

  it('leaves an unbound variable inside an input object out, so the input field default applies', async () => {
    const { fixture, client, requests } = await compiled();
    const expected = rfc(INPUT_QUERY + INPUT, {})['inp'];
    expect(expected).toBe('{"i":{"lang":"inDefault","depth":1}}');
    const result = await client.query(artifactOf(fixture.document('InputQuery'), 'query'), {});
    expect(requests.at(-1)?.query).toContain('inp(i: {depth: 1})');
    const ref = reference(record(record(result.data)['species']), 'Input');
    const read = client.readFragment(artifactOf(fixture.document('Input'), 'fragment'), ref);
    expect(read.partial).toBe(false);
    expect(record(read.data)['inp']).toBe(expected);
  });
});

describe('a paginated fragment whose argument shares a companion variable', () => {
  it('is FLM1059 instead of a companion that declares the variable twice', async () => {
    const compiled = await compileFixture({
      'schema.graphql': `type Query { species(id: Int!): Species node(id: ID!): Node }
interface Node { id: ID! }
type Species implements Node { id: ID! label(key: ID, cursor: String): String moves(first: Int, after: String, last: Int, before: String): MoveConnection! }
type MoveConnection { edges: [MoveEdge!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String! node: Move! }
type Move { id: ID! name: String! }
type PageInfo { hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String endCursor: String }
`,
      'src/M.gql':
        'fragment Moves($id: ID, $after: String) on Species { id label(key: $id, cursor: $after) moves(first: 2) @paginate { edges { node { id name } } } }\n',
      'src/Q.gql': 'query Q { species(id: 1) { id ...Moves } }\n',
    });
    open.push(compiled);
    const messages = compiled.diagnostics
      .filter((entry) => entry.code === 'FLM1059')
      .map((entry) => entry.message);
    expect(messages).toEqual([
      'Variable "$id" of fragment "Moves" is also a variable of its pagination companion "Moves_Pagination_Query" (the owner\'s key or a page argument), so a page request could not tell the two apart; rename it.',
      'Variable "$after" of fragment "Moves" is also a variable of its pagination companion "Moves_Pagination_Query" (the owner\'s key or a page argument), so a page request could not tell the two apart; rename it.',
    ]);
  });
});

describe('an unbound argument of a paginated fragment', () => {
  it('is left out of the first request and of every page request alike', async () => {
    const SDL = `type Query { species(id: ID!): Species node(id: ID!): Node }
interface Node { id: ID! }
enum Sort { Asc Desc }
type Species implements Node { id: ID! moves(first: Int, after: String, last: Int, before: String, sort: Sort = Desc): MoveConnection! }
type MoveConnection { edges: [MoveEdge!]! pageInfo: PageInfo! }
type MoveEdge { cursor: String! node: Move! }
type Move { id: ID! name: String! }
type PageInfo { hasNextPage: Boolean! hasPreviousPage: Boolean! startCursor: String endCursor: String }
`;
    const compiled = await compileFixture({
      'schema.graphql': SDL,
      'src/M.gql':
        'fragment Moves($sort: Sort) on Species { id moves(first: 1, sort: $sort) @paginate { edges { node { id name } } } }\n',
      'src/Q.gql': 'query Q { species(id: "1") { id ...Moves } }\n',
    });
    open.push(compiled);
    expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    const seen: unknown[] = [];
    const species = {
      __typename: 'Species',
      id: '1',
      moves: (args: Record<string, unknown>) => {
        seen.push(args['sort']);
        const start = typeof args['after'] === 'string' ? Number(args['after']) : 0;
        const at = String(start + 1);
        return {
          edges: [{ cursor: at, node: { id: `m${at}`, name: `${String(args['sort'])}-${at}` } }],
          pageInfo: { hasNextPage: true, hasPreviousPage: false, startCursor: at, endCursor: at },
        };
      },
    };
    const schema = buildSchema(SDL);
    const client = createClient({
      defaultKeys: ['id'],
      fetch: async (request: TransportRequest) => {
        const result = await execute({
          schema,
          document: parse(request.query),
          rootValue: { species: () => species, node: () => species },
          variableValues: { ...request.variables },
        });
        return { data: result.data ?? null };
      },
    });
    const first = await client.query(artifactOf(compiled.document('Q'), 'query'), {
      variables: {},
    });
    const ref = reference(record(record(first.data)['species']), 'Moves');
    if (ref === undefined) {
      throw new Error('the spread hands out a reference');
    }
    expect(ref.variables).toEqual({});
    const module: unknown = await import(
      /* @vite-ignore */ join(compiled.config.runtimeDir, 'artifacts/Moves_Pagination_Query.ts')
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generated module's default export is the companion artifact
    const companion = (module as { readonly default: Artifact<'query'> }).default;
    await client.fetchFragmentPage(companion, ref, 'forward', { first: 1, after: '1' });

    expect(seen).toEqual(['Desc', 'Desc']);
    const moves = record(
      record(client.readFragment(artifactOf(compiled.document('Moves'), 'fragment'), ref).data)[
        'moves'
      ],
    );
    const edges = moves['edges'];
    const pageNames = Array.isArray(edges)
      ? edges.map((edge: unknown) => record(record(edge)['node'])['name'])
      : [];
    expect(pageNames).toEqual(['Desc-1', 'Desc-2']);
  });
});

describe('the generated $key', () => {
  const CHECK = `import type { Q$result, SpeciesName$key, Sprite$key } from '$flamme'

declare const species: NonNullable<Q$result['species']>

export const conditional: Sprite$key = species
export const display: SpeciesName$key = species.displayName
export const slug: SpeciesName$key = species.slug
// @ts-expect-error a strict key rejects an undefined entry
export const strict: SpeciesName$key = { ' $fragments': { SpeciesName: undefined } }
export const loose: Sprite$key = { ' $fragments': { Sprite: undefined } }
`;

  it('is strict unless the project uses the fragment under a condition, and both handoffs typecheck', async () => {
    const compiled = await compileFixture({
      'schema.graphql': `type Query { species(id: Int!): Species }
enum NameFormat { Display Slug }
type Species { id: Int! name(format: NameFormat = Display): String! sprite: String! }
`,
      'src/SpeciesName.gql':
        'fragment SpeciesName($format: NameFormat! = Display) on Species { name(format: $format) }\n',
      'src/Sprite.gql': 'fragment Sprite on Species { sprite }\n',
      'src/Q.gql':
        'query Q($withSprite: Boolean!) { species(id: 1) { id ...SpeciesName @as(name: "displayName") ...SpeciesName(format: Slug) @as(name: "slug") ...Sprite @include(if: $withSprite) } }\n',
    });
    open.push(compiled);
    expect(compiled.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
    expect(compiled.artifact('SpeciesName')).toContain('\t\treadonly SpeciesName: FragmentRef;\n');
    expect(compiled.artifact('Sprite')).toContain(
      '\t\treadonly Sprite: FragmentRef | undefined;\n',
    );

    const runtimeDir = compiled.config.runtimeDir;
    await writeFile(join(runtimeDir, 'check.ts'), CHECK, 'utf8');
    const modules = join(compiled.config.projectDir, 'node_modules/@flamme-graphql');
    await mkdir(modules, { recursive: true });
    await symlink(join(REPO_ROOT, 'packages/runtime'), join(modules, 'runtime'), 'dir').catch(
      () => undefined,
    );
    await writeFile(
      join(runtimeDir, 'tsconfig.check.json'),
      `${JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { $flamme: ['./index.ts'], '$flamme/*': ['./*'] },
          target: 'ES2023',
          lib: ['ES2023'],
          module: 'ESNext',
          moduleResolution: 'bundler',
          moduleDetection: 'force',
          types: [],
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: [
          'index.ts',
          'runtime/index.ts',
          'artifacts/**/*.ts',
          'graphql/**/*.ts',
          'check.ts',
        ],
      })}\n`,
      'utf8',
    );
    const result = await execFileAsync(process.execPath, [
      join(REPO_ROOT, 'node_modules/typescript/bin/tsc'),
      '-p',
      join(runtimeDir, 'tsconfig.check.json'),
    ]).catch((error: { readonly stdout?: string; readonly stderr?: string }) => ({
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    }));
    expect(`${result.stdout}${result.stderr}`.trim()).toBe('');
  }, 120_000);
});
