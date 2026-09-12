import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { introspectionFromSchema, buildSchema } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildSchemaIndex,
  loadSchema,
  mergeDirectiveDefinitions,
  type SchemaIndex,
} from '../src/schema.js';
import { SchemaError } from '../src/diagnostics.js';
import { readFixtureSchema } from './fixtures.js';

let root = '';
let sdl = '';
let server: Server | undefined;
let url = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'houdini-vue-schema-'));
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

describe('schema index', () => {
  it('indexes keys, possible types, enums and input types', () => {
    const index = buildSchemaIndex(sdl, { types: { SpeciesMove: { keys: ['name'] } } });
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
    expect(index.diagnostics).toEqual([]);
    expect(index.hasKeyDirective).toBe(false);
    expect(buildSchemaIndex(sdl).hash).toBe(index.hash);
  });

  it('supports both @key spellings and reports misuse with HV1015', () => {
    const listed = buildSchemaIndex(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["a", "b"]) { a: ID! b: ID! }',
    );
    expect(listed.keyFields['Thing']).toEqual(['a', 'b']);
    // Using `@key` is not the same as declaring it: the compiler still injects it.
    expect(listed.hasKeyDirective).toBe(false);
    const declared = buildSchemaIndex(
      'directive @key(fields: [String!]!) on OBJECT | INTERFACE\ntype Query { t: Thing! }\ntype Thing @key(fields: ["a"]) { a: ID! }',
    );
    expect(declared.hasKeyDirective).toBe(true);
    const text = buildSchemaIndex(
      'type Query { t: Thing! }\ntype Thing @key(fields: "a b") { a: ID! b: ID! }',
    );
    expect(text.keyFields['Thing']).toEqual(['a', 'b']);
    const composite = buildSchemaIndex(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["child"]) { child: Thing! }',
    );
    expect(composite.diagnostics.map((entry) => entry.code)).toEqual(['HV1015']);
    const twice = buildSchemaIndex(
      'type Query { t: Thing! }\ntype Thing @key(fields: ["a"]) @key(fields: ["b"]) { a: ID! b: ID! }',
    );
    expect(twice.diagnostics.map((entry) => entry.code)).toEqual(['HV1015']);
    expect(() =>
      buildSchemaIndex('type Query { t: Thing! }\ntype Thing @key(fields: 3) { a: ID! }'),
    ).toThrow(SchemaError);
  });

  it('reports an invalid schema and keeps user directives', () => {
    expect(() => buildSchemaIndex('type Query { a: Missing }')).toThrow(SchemaError);
    const merged = mergeDirectiveDefinitions('directive @cache(policy: String) on QUERY');
    expect(merged.match(/directive @cache/g)).toHaveLength(1);
    expect(merged).toContain('directive @loading');
  });

  it('loads SDL from a file, an inline string, an introspection file and an object', async () => {
    const fromFile = await loadSchema({ schemaPath: './schema.graphql', projectDir: root });
    expect(fromFile.keyFields['Species']).toEqual(['id']);
    const inline = await loadSchema({ schema: 'type Query { a: Int! }', projectDir: root });
    expect(inline.sdl).toContain('type Query');
    const fromJson = await loadSchema({ schema: './introspection.json', projectDir: root });
    expect(fromJson.keyFields['Species']).toEqual(['id']);
    const fromObject = await loadSchema({
      schema: recordOf(JSON.parse(JSON.stringify({ __schema: introspectionOf(sdl) }))),
      projectDir: root,
    });
    expect(fromObject.sdl).toContain('type Query');
  });

  it('loads SDL by introspection over HTTP and reports failures', async () => {
    const remote = await loadSchema({
      url,
      headers: { authorization: 'Bearer test' },
      projectDir: root,
    });
    expect(remote.sdl).toContain('type Query');
    await expect(loadSchema({ url: `${url}?bad`, projectDir: root }, {})).resolves.toBeDefined();
    await expect(
      loadSchema({ url: 'http://127.0.0.1:1/graphql', projectDir: root }),
    ).rejects.toThrow(SchemaError);
    await expect(
      loadSchema({ schemaPath: './missing.graphql', projectDir: root }),
    ).rejects.toThrow(SchemaError);
    await expect(loadSchema({ projectDir: root })).rejects.toThrow(SchemaError);
    await expect(
      loadSchema({ schema: { nope: true }, projectDir: root }),
    ).rejects.toThrow(SchemaError);
  });

  it('exposes the index as the plugin hook argument', () => {
    const index: SchemaIndex = buildSchemaIndex('type Query { a: Int! }');
    expect(index.indexSdl).toContain('directive @key');
    expect(index.schema.getQueryType()?.name).toBe('Query');
    expect(index.schemaKeyFields).toEqual({'Query': []});
  });
});

function introspectionOf(source: string): unknown {
  return introspectionFromSchema(buildSchema(source))['__schema'];
}

/** Narrows a JSON-parsed value to the introspection-object shape `loadSchema` accepts. */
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
