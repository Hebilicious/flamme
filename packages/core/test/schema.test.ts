import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { introspectionFromSchema, buildSchema } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConfigError, SchemaError } from '../src/diagnostics.js';
import { resolveConfig, type FlammeConfig } from '../src/config.js';
import { generate } from '../src/generate.js';
import { matchesSchemaPath, readSchemaSourceForCompiler, type SchemaIndex } from '../src/schema.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

/**
 * The schema surface a project can observe: the index the compiler built (key
 * fields, possible types, enums, inputs, hash), the diagnostics its SDL produced,
 * and the sourcing rules (SDL file, inline SDL, introspection JSON or object, an
 * HTTP endpoint). The compiler's own index internals (`hasKeyDirective`,
 * `schemaKeyFields`, the graphql-js `GraphQLSchema`) no longer exist in TypeScript
 * and are not asserted here.
 */

let root = '';
let sdl = '';
let server: Server | undefined;
let url = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'flamme-schema-'));
  sdl = await readFixtureSchema();
  await writeFile(join(root, 'schema.graphql'), sdl, 'utf8');
  const introspection = introspectionFromSchema(buildSchema(sdl));
  await writeFile(
    join(root, 'introspection.json'),
    JSON.stringify({ data: introspection }),
    'utf8',
  );
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on('end', () => {
      if (body.length === 0) {
        response.writeHead(500).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: introspection }));
    });
  });
  await new Promise<void>((resolve) => {
    server?.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  url =
    typeof address === 'object' && address !== null
      ? `http://127.0.0.1:${address.port}/graphql`
      : '';
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    if (server === undefined) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
  await rm(root, { recursive: true, force: true });
});

/** The schema surface of a compiled fixture, or a failure when the SDL never indexed. */
function schemaOf(compiled: CompiledFixture): SchemaIndex {
  if (compiled.schema === undefined) {
    throw new Error(
      `the schema did not index: ${compiled.diagnostics.map((entry) => entry.code).join(', ')}`,
    );
  }
  return compiled.schema;
}

/** Compiles one inline SDL through the compiler and returns the fixture it produced. */
async function compileSdl(schemaText: string, extra: FlammeConfig = {}): Promise<CompiledFixture> {
  return compileFixture({ 'schema.graphql': schemaText }, { types: {}, ...extra });
}

describe('schema index', () => {
  it('indexes keys, possible types, enums and input types', async () => {
    const compiled = await compileFixture(
      { 'schema.graphql': sdl },
      { types: { SpeciesMove: { keys: ['name'] } } },
    );
    let hash = '';
    try {
      const index = schemaOf(compiled);
      expect(index.keyFields['Species']).toEqual(['id']);
      expect(index.isEmbedded('SpeciesMove')).toBe(true);
      expect(index.isEmbedded('SpeciesSprites')).toBe(true);
      expect(index.isEmbedded('Species')).toBe(false);
      expect(index.keyFieldsForType('Unknown')).toEqual([]);
      expect(index.possibleTypes['Query']).toEqual(['Query']);
      expect(index.enums['Type']).toContain('Dark');
      expect(index.inputTypes).toEqual({});
      expect(index.hash).toHaveLength(64);
      expect(compiled.diagnostics.map((entry) => entry.code)).toEqual(['FLM1082']);
      hash = index.hash;
    } finally {
      await compiled.dispose();
    }

    const plain = await compileFixture({ 'schema.graphql': sdl });
    try {
      expect(schemaOf(plain).hash).toBe(hash);
    } finally {
      await plain.dispose();
    }
  });

  it('supports both @key spellings and reports misuse with FLM1015', async () => {
    const listed = await compileSdl(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["a", "b"]) { a: ID! b: ID! }',
    );
    try {
      expect(schemaOf(listed).keyFields['Thing']).toEqual(['a', 'b']);
      expect(listed.diagnostics).toEqual([]);
    } finally {
      await listed.dispose();
    }

    const text = await compileSdl(
      'type Query { t: Thing! }\ntype Thing @key(fields: "a b") { a: ID! b: ID! }',
    );
    try {
      expect(schemaOf(text).keyFields['Thing']).toEqual(['a', 'b']);
    } finally {
      await text.dispose();
    }

    const composite = await compileSdl(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["child"]) { child: Thing! }',
    );
    try {
      expect(composite.diagnostics.map((entry) => entry.code)).toEqual(['FLM1015']);
      expect(schemaOf(composite).keyFieldsForType('Thing')).toEqual([]);
      expect(schemaOf(composite).isEmbedded('Thing')).toBe(true);
    } finally {
      await composite.dispose();
    }

    const twice = await compileSdl(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["a"]) @key(fields: ["b"]) { a: ID! b: ID! }',
    );
    try {
      expect(twice.diagnostics.map((entry) => entry.code)).toEqual(['FLM1015']);
    } finally {
      await twice.dispose();
    }

    const malformed = await compileSdl(
      'type Query { t: Thing! }\ntype Thing @key(fields: 3) { a: ID! }',
    );
    try {
      expect(malformed.diagnostics.map((entry) => entry.code)).toEqual(['FLM2002']);
      expect(malformed.diagnostics[0]?.severity).toBe('error');
      expect(malformed.diagnostics[0]?.message).toContain('@key');
      expect(malformed.schema).toBeUndefined();
      expect(malformed.documents).toEqual([]);
    } finally {
      await malformed.dispose();
    }
  });

  it('reports an invalid schema and merges the user directives', async () => {
    const invalid = await compileSdl('type Query { a: Missing }');
    try {
      expect(invalid.diagnostics.map((entry) => entry.code)).toEqual(['FLM2002']);
      expect(invalid.diagnostics[0]?.severity).toBe('error');
      expect(invalid.schema).toBeUndefined();
    } finally {
      await invalid.dispose();
    }

    const merged = await compileFixture({
      'schema.graphql': 'directive @cache(policy: String) on QUERY\ntype Query { a: Int! }\n',
      'src/Q.gql': 'query Q @loading { a }\n',
    });
    try {
      expect(merged.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(merged.documents.map((document) => document.name)).toEqual(['Q']);
    } finally {
      await merged.dispose();
    }
  });

  it('loads SDL from a file, an inline string, an introspection file and an object', async () => {
    const fromFile = await readSchemaSourceForCompiler({
      schemaPath: './schema.graphql',
      projectDir: root,
    });
    expect(fromFile.sdl).toBe(sdl);
    expect(fromFile.file.endsWith('/schema.graphql')).toBe(true);

    const inline = await readSchemaSourceForCompiler({
      schema: 'type Query { a: Int! }',
      projectDir: root,
    });
    expect(inline.sdl).toContain('type Query');
    expect(inline.file).toBe('<inline>');

    const fromJson = await readSchemaSourceForCompiler({
      schema: './introspection.json',
      projectDir: root,
    });
    expect(fromJson.sdl).toContain('type Species');

    const fromObject = await readSchemaSourceForCompiler({
      schema: recordOf(JSON.parse(JSON.stringify({ __schema: introspectionOf(sdl) }))),
      projectDir: root,
    });
    expect(fromObject.sdl).toContain('type Query');

    const executable = buildSchema(
      'type Query { user(slug: String!): User viewer: Viewer }\ntype User { slug: String! name: String! }\ntype Viewer { name: String! }\n',
    );
    const userType = executable.getType('User');
    if (userType !== undefined) {
      userType.extensions = { flamme: { keys: ['slug'] } };
    }
    const viewerType = executable.getType('Viewer');
    if (viewerType !== undefined) {
      viewerType.extensions = { flamme: { keys: ['__typename'] } };
    }
    const fromSchema = await readSchemaSourceForCompiler({
      schema: executable,
      projectDir: root,
    });
    expect(fromSchema.file).toBe('<schema>');
    expect(fromSchema.sdl).toContain('directive @key(fields: [String!]!) on OBJECT | INTERFACE');
    expect(fromSchema.sdl).toContain('type User @key(fields: ["slug"])');
    expect(fromSchema.sdl).not.toContain('__typename');

    const annotatedExecutable = buildSchema(
      'directive @key(fields: [String!]!) on OBJECT | INTERFACE\ntype Query { account: Account }\ntype Account @key(fields: ["handle"]) { handle: String! }\n',
    );
    const fromAnnotated = await readSchemaSourceForCompiler({
      schema: annotatedExecutable,
      projectDir: root,
    });
    expect(fromAnnotated.sdl).toContain('type Account @key(fields: ["handle"])');

    const schemaProjectDir = join(root, 'executable-schema-project');
    await mkdir(join(schemaProjectDir, 'src'), { recursive: true });
    await writeFile(
      join(schemaProjectDir, 'src/UserQuery.gql'),
      'query UserQuery($slug: String!) { user(slug: $slug) { name } viewer { name } }\n',
      'utf8',
    );
    const generatedFromSchema = await generate(
      resolveConfig(
        {
          schema: executable,
          include: ['src/**/*.gql'],
          types: { Viewer: { keys: ['__typename'] } },
        },
        schemaProjectDir,
      ),
      { memory: true },
    );
    expect(generatedFromSchema.diagnostics.filter((entry) => entry.severity === 'error')).toEqual(
      [],
    );
    expect(generatedFromSchema.artifacts.map((doc) => doc.name)).toEqual(['UserQuery']);
    const runtimeIndex = generatedFromSchema.files?.get('runtime/index.ts') ?? '';
    expect(runtimeIndex).toContain('"User": ["slug"]');
    expect(runtimeIndex).toContain('"Viewer": ["__typename"]');
  });

  it('loads SDL by introspection over HTTP and reports failures', async () => {
    const remote = await readSchemaSourceForCompiler({
      url,
      headers: { authorization: 'Bearer test' },
      projectDir: root,
    });
    expect(remote.sdl).toContain('type Query');
    expect(remote.file).toBe(url);
    await expect(
      readSchemaSourceForCompiler({ url: `${url}?bad`, projectDir: root }),
    ).resolves.toBeDefined();
    await expect(
      readSchemaSourceForCompiler({ url: 'http://127.0.0.1:1/graphql', projectDir: root }),
    ).rejects.toThrow(SchemaError);
    await expect(
      readSchemaSourceForCompiler({ schemaPath: './missing.graphql', projectDir: root }),
    ).rejects.toThrow(SchemaError);
    await expect(readSchemaSourceForCompiler({ projectDir: root })).rejects.toThrow(SchemaError);
    await expect(
      readSchemaSourceForCompiler({ schema: { nope: true }, projectDir: root }),
    ).rejects.toThrow(SchemaError);
  });

  it('merges modular SDL files from schemaPath globs and string arrays', async () => {
    await mkdir(join(root, 'modular/sub'), { recursive: true });
    await writeFile(join(root, 'modular/base.graphql'), 'type Query { ping: String! }\n', 'utf8');
    await writeFile(
      join(root, 'modular/sub/user.graphql'),
      'type User { id: ID! name: String! }\nextend type Query { user(id: ID!): User }\n',
      'utf8',
    );
    await writeFile(
      join(root, 'modular/ignored.graphql'),
      'extend type Query { shouldNotExist: String }\n',
      'utf8',
    );

    const fromGlob = await readSchemaSourceForCompiler({
      schemaPath: './modular/sub/*.graphql',
      projectDir: root,
    });
    expect(fromGlob.sdl).toContain('type User');
    expect(fromGlob.files).toHaveLength(1);

    const fromArray = await readSchemaSourceForCompiler({
      schemaPath: [
        './modular/base.graphql',
        './modular/**/*.graphql',
        '!./modular/ignored.graphql',
      ],
      projectDir: root,
    });
    expect(fromArray.sdl).toContain('type Query');
    expect(fromArray.sdl).toContain('type User');
    expect(fromArray.sdl).not.toContain('shouldNotExist');
    expect(fromArray.files).toHaveLength(2);
    const arrayPattern = [
      './modular/base.graphql',
      './modular/**/*.graphql',
      '!./modular/ignored.graphql',
    ];
    expect(matchesSchemaPath(root, arrayPattern, join(root, 'modular/sub/user.graphql'))).toBe(
      true,
    );
    expect(matchesSchemaPath(root, arrayPattern, join(root, 'modular/ignored.graphql'))).toBe(
      false,
    );

    const resolved = resolveConfig({ schemaPath: ['./modular/**/*.graphql'] }, root);
    expect(resolved.schemaPath).toEqual(['./modular/**/*.graphql']);
    expect(() => resolveConfig({ schemaPath: [] }, root)).toThrow(ConfigError);
    await expect(
      readSchemaSourceForCompiler({ schemaPath: './modular/nope/*.graphql', projectDir: root }),
    ).rejects.toThrow(SchemaError);
  });
});

function introspectionOf(source: string): unknown {
  return introspectionFromSchema(buildSchema(source))['__schema'];
}

/** Narrows a JSON-parsed value to the introspection-object shape the compiler accepts. */
function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) {
    throw new Error('expected an introspection object');
  }
  return value;
}

/** True for a plain object, the only shape introspection JSON can carry. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}
