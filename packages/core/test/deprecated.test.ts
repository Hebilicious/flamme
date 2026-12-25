/**
 * `FLM1031`: a document that selects a deprecated field, passes a deprecated enum value or
 * names a deprecated argument is a **warning**, not an error (`research/gql-tada-type-parity.md`
 * §2a, §7.1). The reference language services report the same condition as a warning
 * (`@0no-co/graphqlsp` code `52004`), and a schema that merely declares a deprecated member must
 * never fail `flamme check`.
 *
 * The rule is graphql-js's own `NoDeprecatedCustomRule`, which the compiler runs over the same
 * document it validates, so the message is the rule's message verbatim. A deprecation inside a
 * transitively spread fragment is reported once, in the file that declares it: every document is
 * validated on its own pass, and this pass only reports the errors whose node belongs to the
 * document being validated.
 */
import { createServer, type Server } from 'node:http';

import { buildSchema, graphqlSync } from 'graphql';
import { describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { compileDocuments } from '../src/generate.js';
import { INTROSPECTION_QUERY, readSchemaSourceForCompiler } from '../src/schema.js';
import { createFixtureProject } from './fixtures.js';
import { compileFixture } from './harness.js';

/** A schema whose only interesting property is that three of its members are deprecated. */
const DEPRECATED_SDL = `type Query {
	species(id: Int!): Species
	legacy: String @deprecated(reason: "Use species instead.")
	count(form: Form!): Int!
}

type Species {
	id: ID!
	name: String!
	oldName: String @deprecated(reason: "Use name instead.")
}

enum Form {
	BASE
	MEGA @deprecated(reason: "Mega evolution was removed.")
}
`;

/** Compiles one synthetic project against {@link DEPRECATED_SDL} and returns its diagnostics. */
async function diagnose(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<readonly Diagnostic[]> {
  const compiled = await compileFixture(
    { 'schema.graphql': DEPRECATED_SDL, ...files },
    { include: ['src/**/*.{gql,ts,vue}'], ...extra },
  );
  try {
    return compiled.diagnostics;
  } finally {
    await compiled.dispose();
  }
}

/** Every `FLM1031` of a diagnostic list. */
function deprecations(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return diagnostics.filter((diagnostic) => diagnostic.code === 'FLM1031');
}

/** The document text one case validates, so a column assertion names the token it points at. */
const FIELD_DOC = 'query Q { species(id: 1) { id oldName } }\n';
const ROOT_DOC = 'query Q { legacy }\n';
const ENUM_DOC = 'query Q { count(form: MEGA) }\n';

describe('FLM1031 — deprecated fields and enum values', () => {
  it('warns on a deprecated field, at the field, without failing the document', async () => {
    const diagnostics = await diagnose({ 'src/Q.gql': FIELD_DOC });
    const found = deprecations(diagnostics);
    expect(found).toHaveLength(1);
    const diagnostic = found[0];
    expect(diagnostic?.severity).toBe('warning');
    expect(diagnostic?.message).toBe('The field Species.oldName is deprecated. Use name instead.');
    expect(diagnostic?.location.file).toBe('src/Q.gql');
    expect(diagnostic?.location.line).toBe(1);
    expect(diagnostic?.location.column).toBe(FIELD_DOC.indexOf('oldName') + 1);
    expect(diagnostic?.hint).toBeUndefined();
    expect(diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
  });

  it('warns on a deprecated root field with the parent type in the message', async () => {
    const found = deprecations(await diagnose({ 'src/Q.gql': ROOT_DOC }));
    expect(found.map((entry) => entry.message)).toEqual([
      'The field Query.legacy is deprecated. Use species instead.',
    ]);
    expect(found[0]?.location.column).toBe(ROOT_DOC.indexOf('legacy') + 1);
  });

  it('warns on a deprecated enum value used as an argument', async () => {
    const found = deprecations(await diagnose({ 'src/Q.gql': ENUM_DOC }));
    expect(found.map((entry) => entry.message)).toEqual([
      'The enum value "Form.MEGA" is deprecated. Mega evolution was removed.',
    ]);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.location.column).toBe(ENUM_DOC.indexOf('MEGA') + 1);
  });

  it('stays silent for a document that selects no deprecated member', async () => {
    const diagnostics = await diagnose({
      'src/Q.gql': 'query Q { species(id: 1) { id name } count(form: BASE) }\n',
    });
    expect(deprecations(diagnostics)).toEqual([]);
    expect(diagnostics).toEqual([]);
  });

  it('reports a deprecated field inside a spread fragment once, in the file that declares it', async () => {
    const fragment = 'fragment F on Species { oldName }\n';
    const diagnostics = await diagnose({
      'src/Q.gql': 'query Q { species(id: 1) { id ...F } }\n',
      'src/F.gql': fragment,
    });
    const found = deprecations(diagnostics);
    expect(found).toHaveLength(1);
    expect(found[0]?.location.file).toBe('src/F.gql');
    expect(found[0]?.location.line).toBe(1);
    expect(found[0]?.location.column).toBe(fragment.indexOf('oldName') + 1);
  });

  it('does not warn when the schema declares no deprecation at all', async () => {
    const compiled = await compileFixture(
      {
        'schema.graphql':
          'type Query { species(id: Int!): Species }\ntype Species { id: ID! name: String! }\n',
        'src/Q.gql': 'query Q { species(id: 1) { id name } }\n',
      },
      { include: ['src/**/*.gql'] },
    );
    try {
      expect(compiled.diagnostics).toEqual([]);
    } finally {
      await compiled.dispose();
    }
  });
});

/** Schema covering deprecated object fields (with and without reason), interface fields, and enum values. */
const INTROSPECTION_DEPRECATED_SDL = `interface Named {
	legacyLabel: String @deprecated(reason: "Use name.")
	oldCode: String @deprecated
}

type Query {
	species(id: Int!): Species
	named: Named
	count(form: Form!): Int!
}

type Species implements Named {
	id: ID!
	name: String!
	legacyLabel: String @deprecated(reason: "Use name.")
	oldCode: String @deprecated
	oldName: String @deprecated(reason: "Use name instead.")
	bareOld: String @deprecated
}

enum Form {
	BASE
	MEGA @deprecated(reason: "Mega evolution was removed.")
	LEGACY @deprecated
}
`;

describe('FLM1031 — introspection deprecation parity', () => {
  it('preserves @deprecated metadata over URL introspection and matches SDL FLM1031 diagnostics', async () => {
    const schema = buildSchema(INTROSPECTION_DEPRECATED_SDL);
    let receivedQuery = '';
    const server: Server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        const parsed: unknown = JSON.parse(body);
        const queryValue: unknown =
          typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'query') : undefined;
        const query = typeof queryValue === 'string' ? queryValue : '';
        receivedQuery = query;
        const result = graphqlSync({ schema, source: query });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(result));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const url =
      typeof address === 'object' && address !== null
        ? `http://127.0.0.1:${address.port}/graphql`
        : '';

    try {
      const introspected = await readSchemaSourceForCompiler({ url, projectDir: process.cwd() });
      expect(receivedQuery).toBe(INTROSPECTION_QUERY);
      expect(introspected.sdl).toContain(
        'oldName: String @deprecated(reason: "Use name instead.")',
      );
      expect(introspected.sdl).toContain('bareOld: String @deprecated');
      expect(introspected.sdl).toContain('legacyLabel: String @deprecated(reason: "Use name.")');
      expect(introspected.sdl).toContain('oldCode: String @deprecated');
      expect(introspected.sdl).toContain('MEGA @deprecated(reason: "Mega evolution was removed.")');
      expect(introspected.sdl).toContain('LEGACY @deprecated');

      const docs = {
        'src/Q.gql':
          'query Q { species(id: 1) { id oldName bareOld } named { legacyLabel oldCode } a: count(form: MEGA) b: count(form: LEGACY) }\n',
      };
      const fromSdl = await compileFixture(
        { 'schema.graphql': INTROSPECTION_DEPRECATED_SDL, ...docs },
        { include: ['src/**/*.gql'] },
      );
      const urlProject = await createFixtureProject(docs);
      try {
        const fromUrl = await compileDocuments(
          resolveConfig({ url, include: ['src/**/*.gql'] }, urlProject.root),
        );
        expect(deprecations(fromUrl.diagnostics)).toEqual(deprecations(fromSdl.diagnostics));
        expect(deprecations(fromUrl.diagnostics)).toHaveLength(6);
      } finally {
        await fromSdl.dispose();
        await urlProject.dispose();
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('preserves @deprecated when an introspection payload sets isDeprecated: true with null deprecationReason', async () => {
    const schema = buildSchema(INTROSPECTION_DEPRECATED_SDL);
    const result = graphqlSync({ schema, source: INTROSPECTION_QUERY });
    const raw: unknown = JSON.parse(
      JSON.stringify(result.data, (key, value: unknown) =>
        key === 'deprecationReason' && value === 'No longer supported' ? null : value,
      ),
    );

    const converted = await readSchemaSourceForCompiler({ schema: raw, projectDir: process.cwd() });
    expect(converted.sdl).toContain('bareOld: String @deprecated');
    expect(converted.sdl).toContain('LEGACY @deprecated');
    expect(converted.sdl).toContain('oldName: String @deprecated(reason: "Use name instead.")');
  });
});
