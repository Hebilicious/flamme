import { beforeAll, describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { extractProject } from '../src/extract.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { validateProject } from '../src/validate.js';
import { createFixtureProject, createPocProject, readFixtureSchema } from './fixtures.js';

let schemaSdl = '';
let schema: SchemaIndex;

beforeAll(async () => {
  schemaSdl = await readFixtureSchema();
  const project = await createFixtureProject({ 'schema.graphql': schemaSdl });
  schema = await loadSchema({ schemaPath: './schema.graphql', projectDir: project.root });
  await project.dispose();
});

const INCLUDE = ['src/**/*.{vue,ts,tsx,graphql,gql}'] as const;

/** Extracts and validates one synthetic project, returning its diagnostics. */
async function diagnose(
  files: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
  useSchema?: SchemaIndex,
): Promise<readonly Diagnostic[]> {
  const project = await createFixtureProject({ 'schema.graphql': schemaSdl, ...files });
  try {
    const config = resolveConfig(
      { schemaPath: './schema.graphql', include: [...INCLUDE], ...extra },
      project.root,
    );
    const extracted = await extractProject(config);
    return [
      ...extracted.diagnostics,
      ...validateProject({
        config,
        schema: useSchema ?? schema,
        documents: extracted.documents,
        imports: extracted.imports,
        importedNames: extracted.importedNames,
      }),
    ];
  } finally {
    await project.dispose();
  }
}

/** The single diagnostic with `code`, asserting there is exactly one. */
function only(diagnostics: readonly Diagnostic[], code: string): Diagnostic {
  const matches = diagnostics.filter((diagnostic) => diagnostic.code === code);
  expect(matches.map((diagnostic) => diagnostic.message)).toHaveLength(1);
  const [first] = matches;
  if (first === undefined) {
    throw new Error(`no ${code} diagnostic`);
  }
  return first;
}

describe('validation diagnostics', () => {
  it('FLM1001: a spread with no matching fragment', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query Info { species { id ...Missing } }',
    });
    const diagnostic = only(diagnostics, 'FLM1001');
    expect(diagnostic.severity).toBe('error');
    expect(diagnostic.message).toMatch(
      /^Unknown fragment "Missing" spread by "Info" at src\/a\.gql:\d+:\d+\.$/,
    );
    expect(diagnostic.location.file).toBe('src/a.gql');
  });

  it('FLM1002: a fragment no operation can reach', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query Info { species { id } }',
      'src/Fav.gql': 'fragment FavoritePreview on Species { id }',
    });
    const diagnostic = only(diagnostics, 'FLM1002');
    expect(diagnostic.message).toBe(
      'Fragment "FavoritePreview" (src/Fav.gql:1:1) is never spread by an operation; add it to a query or delete it.',
    );
  });

  it('FLM1002: a project with no operations hints at the include globs', async () => {
    const diagnostics = await diagnose({
      'src/Fav.gql': 'fragment FavoritePreview on Species { id }',
    });
    expect(only(diagnostics, 'FLM1002').hint).toContain('include');
  });

  it('FLM1003: an operation without a name', async () => {
    const diagnostics = await diagnose({ 'src/a.gql': 'query { species { id } }' });
    expect(only(diagnostics, 'FLM1003').message).toBe(
      'Anonymous operations are not supported; name the query at src/a.gql:1:1.',
    );
  });

  it('FLM1004: two fragments with the same name', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'fragment Fav on Species { id }',
      'src/b.gql': 'fragment Fav on Species { name }',
    });
    const diagnostic = only(diagnostics, 'FLM1004');
    expect(diagnostic.message).toBe(
      'Duplicate document name "Fav": first declared at src/a.gql:1:1, redeclared at src/b.gql:1:1.',
    );
    expect(diagnostic.related?.[0]?.message).toBe('first declared here');
  });

  it('FLM1005: a configured key the selection cannot provide', async () => {
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { thing: Thing! }\ntype Thing { id: ID! child: Thing! }',
      'src/a.gql': 'query Q { thing { id } }',
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: [...INCLUDE], types: { Thing: { keys: ['child'] } } },
        project.root,
      );
      const customSchema = await loadSchema(
        { schemaPath: './schema.graphql', projectDir: project.root },
        { types: { Thing: { keys: ['child'] } } },
      );
      const extracted = await extractProject(config);
      const diagnostics = validateProject({ config, schema: customSchema, documents: extracted.documents });
      const diagnostic = only(diagnostics, 'FLM1005');
      expect(diagnostic.message).toContain('Type "Thing" declares key fields [child]');
      expect(diagnostic.message).toContain('flamme.config.ts');
    } finally {
      await project.dispose();
    }
  });

  it('FLM1005: an embedded type is never reported', async () => {
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { leaf: Leaf! }\ntype Leaf { x: Int! }',
      'src/a.gql': 'query Q { leaf { x } }',
    });
    try {
      const config = resolveConfig({ schemaPath: './schema.graphql', include: [...INCLUDE] }, project.root);
      const customSchema = await loadSchema({ schemaPath: './schema.graphql', projectDir: project.root });
      const extracted = await extractProject(config);
      const diagnostics = validateProject({ config, schema: customSchema, documents: extracted.documents });
      expect(diagnostics.filter((entry) => entry.code === 'FLM1005')).toEqual([]);
    } finally {
      await project.dispose();
    }
  });

  it('FLM1006: a fragment spread cycle', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'fragment SpriteInfo on Species { id ...SpeciesPreview }',
      'src/b.gql': 'fragment SpeciesPreview on Species { id ...SpriteInfo }',
    });
    expect(only(diagnostics, 'FLM1006').message).toBe(
      'Fragment cycle detected: SpriteInfo → SpeciesPreview → SpriteInfo.',
    );
  });

  it('FLM1007: a graphql validation failure, prefixed with the source position', async () => {
    const diagnostics = await diagnose({ 'src/a.gql': 'query Q { nope }' });
    const diagnostic = only(diagnostics, 'FLM1007');
    expect(diagnostic.message).toBe('src/a.gql:1:11 Cannot query field "nope" on type "Query".');
    expect(diagnostic.location).toEqual({ file: 'src/a.gql', line: 1, column: 11, length: 1 });
  });

  it('FLM1008: a reserved directive on a field, a spread, an operation and @key in a document', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query Q @endpoint(fields: ["id"]) { species { id ...SpriteInfo @refetchable } }',
      'src/c.gql': 'fragment SpriteInfo on Species { name @plural }',
      'src/b.gql': 'query R @key(fields: ["id"]) { species { id } }',
    });
    const messages = diagnostics
      .filter((entry) => entry.code === 'FLM1008')
      .map((entry) => entry.message);
    expect(messages).toHaveLength(4);
    expect(messages).toHaveLength(4);
    expect(messages.some((message) => message.includes('"@endpoint"'))).toBe(true);
    expect(messages.some((message) => message.includes('"@refetchable"'))).toBe(true);
    expect(messages.some((message) => message.includes('"@plural"'))).toBe(true);
    expect(messages[0]).toContain('is not supported by flamme 0.x');
  });

  it('FLM1009: two @paginate fields in one document', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': `query Info {
  species { id moves(first: 1) @paginate { edges { node { learned_at } } } }
  pokemon(first: 1) @paginate { edges { node { id } } }
}`,
    });
    expect(only(diagnostics, 'FLM1009').message).toBe(
      'Document "Info" paginates two fields ("moves", "pokemon"); only one paginated field per document is supported.',
    );
  });

  it('FLM1010: two standalone documents sharing a basename', async () => {
    const diagnostics = await diagnose({
      'src/routes/Info.gql': 'query Info { species { id } }',
      'src/other/Info.gql': 'query Other { species { id } }',
    });
    expect(only(diagnostics, 'FLM1010').message).toBe(
      'Ambiguous document filename "Info.gql": src/other/Info.gql and src/routes/Info.gql cannot both be imported as \'./Info.gql\'.',
    );
  });

  it('FLM1011: a non-static tag, two definitions and an unresolvable <gql src>', async () => {
    const diagnostics = await diagnose({
      'src/interp.ts': "import { graphql } from '$flamme'\nconst id = 1\nexport const q = graphql`query Q { species(id: ${id}) { id } }`\n",
      'src/two.gql': 'query A { species { id } }\nquery B { species { id } }',
      'src/Block.vue': `<script setup lang="ts">
import { FavoritePreview } from '$flamme'
</script>

<gql src="./nope.gql" />

<template><div /></template>
`,
      'src/Escape.vue': `<script setup lang="ts">
import { FavoritePreview } from '$flamme'
</script>

<gql src="../../outside.gql" />

<template><div /></template>
`,
    });
    const messages = diagnostics
      .filter((entry) => entry.code === 'FLM1011')
      .map((entry) => entry.message);
    expect(messages.some((message) => message.includes('must be a static string'))).toBe(true);
    expect(messages.some((message) => message.includes('exactly one operation or fragment'))).toBe(
      true,
    );
    expect(messages.some((message) => message.includes('cannot be read'))).toBe(true);
    expect(messages.some((message) => message.includes('resolves outside the project'))).toBe(true);
  });

  it('FLM1011: a <gql> block with two definitions', async () => {
    const diagnostics = await diagnose({
      'src/Block.vue': `<script setup lang="ts">
import { FavoritePreview } from '$flamme'
</script>

<gql>
fragment FavoritePreview on Species { id }
fragment Other on Species { id }
</gql>

<template><div /></template>
`,
    });
    const diagnostic = only(diagnostics, 'FLM1011');
    expect(diagnostic.message).toContain('a <gql> block must contain exactly one operation or fragment');
    expect(diagnostic.location.file).toBe('src/Block.vue');
  });

  it('FLM1012: one @list name on two element types', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query A { favorites @list(name: "Fav") { id } }',
      'src/b.gql':
        'query B { species { moves(first: 1) @list(name: "Fav") { edges { node { learned_at } } } } }',
    });
    expect(only(diagnostics, 'FLM1012').message).toContain('List "Fav" is also declared on type "Species"');
  });

  it('FLM1013: @loading(count:) on a non-list field', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query Q { species { name @loading(count: 3) } }',
    });
    expect(only(diagnostics, 'FLM1013').message).toBe(
      '@loading(count: 3) requires a list field; "name" is Species.name.',
    );
  });

  it('FLM1014: both mask directives on one spread', async () => {
    const diagnostics = await diagnose({
      'src/a.gql': 'query Q { species { id ...SpriteInfo @mask_enable @mask_disable } }',
      'src/b.gql': 'fragment SpriteInfo on Species { name }',
    });
    expect(only(diagnostics, 'FLM1014').message).toBe(
      'Conflicting mask directives on the spread of "SpriteInfo".',
    );
  });

  it('FLM1015: @key naming a field that is not a scalar, and two @key directives', async () => {
    const project = await createFixtureProject({
      'schema.graphql': `type Query { thing: Thing! }
type Thing @key(fields: ["child"]) @key(fields: ["id"]) { id: ID! child: Thing! }`,
      'src/a.gql': 'query Q { thing { id } }',
    });
    try {
      const config = resolveConfig({ schemaPath: './schema.graphql', include: [...INCLUDE] }, project.root);
      const customSchema = await loadSchema({ schemaPath: './schema.graphql', projectDir: project.root });
      await extractProject(config);
      expect(customSchema.diagnostics.map((entry) => entry.code)).toEqual(['FLM1015']);
      expect(customSchema.diagnostics[0]?.message).toBe(
        'Type "Thing" has more than one @key directive; declare the key fields once.',
      );
    } finally {
      await project.dispose();
    }
  });

  it('FLM1015: a schema @key on a non-scalar field', async () => {
    const project = await createFixtureProject({
      'schema.graphql': 'type Query { thing: Thing! }\ntype Thing @key(fields: ["child"]) { child: Thing! }',
      'src/a.gql': 'query Q { thing { __typename } }',
    });
    try {
      const customSchema = await loadSchema({ schemaPath: './schema.graphql', projectDir: project.root });
      expect(customSchema.diagnostics.map((entry) => entry.code)).toEqual(['FLM1015']);
      expect(customSchema.diagnostics[0]?.message).toContain('which is not a scalar field');
    } finally {
      await project.dispose();
    }
  });

  it('FLM1016: a spread of an unknown list pseudo-fragment', async () => {
    const diagnostics = await diagnose({
      'src/a.gql':
        'mutation M { toggleFavorite(id: 1) { species { id ...Favorites_toggle } } }',
    });
    expect(only(diagnostics, 'FLM1016').message).toBe(
      'Unknown list fragment "Favorites_toggle"; no @list(name: "Favorites") exists.',
    );
  });

  it('FLM1017: a .gql import outside include', async () => {
    const diagnostics = await diagnose({
      'src/routes/Info.gql': 'query Info { species { id } }',
      'src/other/Query.gql': 'query Outside { species { id } }',
      'src/use.ts': "import Outside from './other/Query.gql'\nexport default Outside\n",
    },
    { exclude: ['src/other/**'] },
    );
    const diagnostic = only(diagnostics, 'FLM1017');
    expect(diagnostic.message).toBe(
      'src/other/Query.gql is imported by src/use.ts but is not matched by include; add it to flamme.config.ts.',
    );
  });

  it('FLM1018: a <gql> block whose name is never imported', async () => {
    const diagnostics = await diagnose({
      'src/Block.vue': `<script setup lang="ts">
</script>

<gql>
fragment FavoritePreview on Species { id }
</gql>

<template><div /></template>
`,
    });
    const diagnostic = only(diagnostics, 'FLM1018');
    expect(diagnostic.severity).toBe('warning');
    expect(diagnostic.message).toBe(
      "src/Block.vue declares <gql> \"FavoritePreview\" but never imports it from '$flamme'; the block compiles, but the component has no typed handle for it.",
    );
  });

  it('FLM1023: not reported for a keyed type or a keyed interface, and reported for an embedded interface', async () => {
    const keyed = await diagnose({
      'src/a.gql': 'query A { species(id: 1) { id ...Preview } }',
      'src/Preview.gql': 'fragment Preview on Species { name }',
    });
    expect(keyed.map((entry) => entry.code)).toEqual([]);

    const interfaceProject = await createFixtureProject({
      'schema.graphql': `type Query { nodes: [Node!]! loose: [Loose!]! }
interface Node { id: ID! }
type Keyed implements Node { id: ID! label: String! }
interface Loose { label: String! }
type LooseImpl implements Loose { label: String! }`,
      'src/I.gql': `query I { nodes { id ...Label } loose { ...Label } }`,
      'src/Label.gql': 'fragment Label on Node { label }',
    });
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: [...INCLUDE] },
        interfaceProject.root,
      );
      const interfaceSchema = await loadSchema(
        { schemaPath: './schema.graphql', projectDir: interfaceProject.root },
        { defaultKeys: ['id'] },
      );
      const extracted = await extractProject(config);
      const diagnostics = validateProject({
        config,
        schema: interfaceSchema,
        documents: extracted.documents,
        imports: extracted.imports,
        importedNames: extracted.importedNames,
      });
      // `Node`'s only implementation is keyed, so its reference is addressable; `Loose`'s
      // only implementation has no key, so the spread there cannot be addressed.
      const warnings = diagnostics.filter((entry) => entry.code === 'FLM1023');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.message).toContain('is spread on "Loose"');
    } finally {
      await interfaceProject.dispose();
    }

    // a spread whose parent is not a composite is FLM1007, never FLM1023
    const scalar = await diagnose({
      'src/a.gql': 'query A { species(id: 1) { name { ...Preview } } }',
      'src/Preview.gql': 'fragment Preview on Species { name }',
    });
    expect(scalar.map((entry) => entry.code)).toEqual(['FLM1007']);
  });

  it('FLM1024: a cursor variable the document declares with another type', async () => {
    const conflict = await diagnose({
      'src/a.gql': `query A($after: Int) { species(id: $after) { moves @paginate { edges { node { learned_at } } } } }`,
    });
    const diagnostic = only(conflict, 'FLM1024');
    expect(diagnostic.severity).toBe('error');
    expect(diagnostic.message).toContain('Cannot bind the cursor variable "$after"');
    expect(diagnostic.message).toContain('declares it as Int');
    expect(diagnostic.message).toContain('@paginate sends String');
    expect(diagnostic.location.file).toBe('src/a.gql');

    // a compatible declaration is reused, not reported
    const compatible = await diagnose({
      'src/a.gql': `query A($first: Int) { species(id: 1) { moves(first: $first) @paginate { edges { node { learned_at } } } } }`,
    });
    expect(compatible.map((entry) => entry.code)).toEqual([]);
  });

  it('accepts the whole PoC project; the embedded MoveDisplay spread is the one FLM1023 warning', async () => {
    const project = await createPocProject();
    try {
      const extracted = await extractProject(project.config);
      const diagnostics = validateProject({
        config: project.config,
        schema,
        documents: extracted.documents,
        imports: extracted.imports,
        importedNames: extracted.importedNames,
      });
      expect(diagnostics.map((entry) => entry.code)).toEqual(['FLM1023']);
      const warning = diagnostics[0];
      expect(warning?.severity).toBe('warning');
      expect(warning?.message).toContain('Fragment "MoveDisplay" is spread on "SpeciesMove"');
      expect(warning?.message).toContain('not addressable');
      expect(warning?.message).toContain('inlined into the parent');
    } finally {
      await project.dispose();
    }
  });
});
