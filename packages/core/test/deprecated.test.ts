/**
 * `FLM1031`: a document that selects a deprecated field, passes a deprecated enum value or
 * names a deprecated argument is a **warning**, not an error (`research/gql-tada-type-parity.md`
 * §2a, §7.1). The reference language services report the same condition as a warning
 * (`@0no-co/graphqlsp` code `52004`), and a schema that merely declares a deprecated member must
 * never fail `flamme check`.
 *
 * The rule is graphql-js's own `NoDeprecatedCustomRule` over the same `validationDocument` the
 * `FLM1007` pass already builds, so the message is the rule's message verbatim. A deprecation
 * inside a transitively spread fragment is reported once, in the file that declares it: every
 * document is validated on its own pass, and this pass only reports the errors whose node belongs
 * to the document being validated.
 */
import { describe, expect, it } from 'vitest';

import { type FlammeConfig, resolveConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { extractProject } from '../src/extract.js';
import { loadSchema } from '../src/schema.js';
import { validateProject } from '../src/validate.js';
import { createFixtureProject } from './fixtures.js';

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

/** Extracts and validates one synthetic project against {@link DEPRECATED_SDL}. */
async function diagnose(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<readonly Diagnostic[]> {
  const project = await createFixtureProject({ 'schema.graphql': DEPRECATED_SDL, ...files });
  try {
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'], ...extra },
      project.root,
    );
    const schema = await loadSchema(config, {
      scalars: config.scalars,
      types: config.types,
      defaultKeys: config.defaultKeys,
    });
    const extracted = await extractProject(config);
    return [
      ...extracted.diagnostics,
      ...validateProject({
        config,
        schema,
        documents: extracted.documents,
        imports: extracted.imports,
        importedNames: extracted.importedNames,
      }),
    ];
  } finally {
    await project.dispose();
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
    // The rule's own message, verbatim; the location is the diagnostic's own field.
    expect(diagnostic?.message).toBe('The field Species.oldName is deprecated. Use name instead.');
    expect(diagnostic?.location.file).toBe('src/Q.gql');
    expect(diagnostic?.location.line).toBe(1);
    expect(diagnostic?.location.column).toBe(FIELD_DOC.indexOf('oldName') + 1);
    expect(diagnostic?.hint).toBeUndefined();
    // A deprecation is a warning: the document itself still compiles.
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
    const project = await createFixtureProject({
      'schema.graphql':
        'type Query { species(id: Int!): Species }\ntype Species { id: ID! name: String! }\n',
      'src/Q.gql': 'query Q { species(id: 1) { id name } }\n',
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*.gql'] },
        project.root,
      );
      const schema = await loadSchema(config, {
        scalars: config.scalars,
        types: config.types,
        defaultKeys: config.defaultKeys,
      });
      const extracted = await extractProject(config);
      const diagnostics = validateProject({
        config,
        schema,
        documents: extracted.documents,
        imports: extracted.imports,
        importedNames: extracted.importedNames,
      });
      expect(diagnostics).toEqual([]);
    } finally {
      await project.dispose();
    }
  });
});
