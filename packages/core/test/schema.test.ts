import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { introspectionFromSchema, buildSchema } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SchemaError } from '../src/diagnostics.js';
import type { FlammeConfig } from '../src/config.js';
import { readSchemaSourceForCompiler, type SchemaIndex } from '../src/schema.js';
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
  await writeFile(join(root, 'introspection.json'), JSON.stringify({ data: introspection }), 'utf8');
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
  url = typeof address === 'object' && address !== null ? `http://127.0.0.1:${address.port}/graphql` : '';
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
      // The example's `SpeciesMove: { keys: ['name'] }` names a field the type does
      // not have, so the type stays embedded and nothing changes.
      expect(index.isEmbedded('SpeciesMove')).toBe(true);
      expect(index.isEmbedded('SpeciesSprites')).toBe(true);
      expect(index.isEmbedded('Species')).toBe(false);
      expect(index.keyFieldsForType('Unknown')).toEqual([]);
      expect(index.possibleTypes['Query']).toEqual(['Query']);
      expect(index.enums['Type']).toContain('Dark');
      expect(index.inputTypes).toEqual({});
      expect(index.hash).toHaveLength(64);
      expect(compiled.diagnostics).toEqual([]);
      hash = index.hash;
    } finally {
      await compiled.dispose();
    }

    // The key configuration is not part of the schema the hash identifies: the same
    // SDL hashes the same with and without `types`.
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
      // the invalid key is dropped: the type has no key fields and stays embedded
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

    // A malformed `@key` argument is a schema the compiler cannot index: the run
    // reports FLM2002 and has no schema surface at all.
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

    // A schema that declares a directive the compiler also knows of is merged, not
    // rejected as a duplicate, and the built-in `@loading` still applies.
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

  // The old "exposes the index as the plugin hook argument" case pinned
  // `indexSdl`, `schemaKeyFields` and the graphql-js `GraphQLSchema` the deleted
  // TypeScript index carried. The plugin `schema` hook is gone and none of those
  // members survive; the observable surface is the test above.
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
