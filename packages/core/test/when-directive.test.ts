/**
 * `@when` / `@when_not`: a fragment spread whose fields are in the selection only when the boolean
 * variable its `argument:` names says so. The directive is compiler-only (stripped from `raw`), so
 * the decision is made by the artifact: the spread's conditions are recorded on the `fragments`
 * map entry and on every field the spread contributes, the cache writer skips them when the
 * condition does not hold, and the read returns them absent.
 *
 * The runtime half is in `@flamme/runtime`'s `when.test.ts`; the type-level pin is in
 * `when.test-d.ts`.
 */
import { describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { emitArtifact } from '../src/emit.js';
import { extractProject } from '../src/extract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { prepareProject, RESERVED_DIRECTIVES, SUPPORTED_DIRECTIVES, validateProject } from '../src/validate.js';
import { createFixtureProject, readFixtureSchema } from './fixtures.js';

interface Compiled {
  readonly artifacts: readonly IrDocument[];
  readonly diagnostics: readonly Diagnostic[];
  readonly schema: SchemaIndex;
  readonly config: ResolvedConfig;
  dispose(): Promise<void>;
}

async function compile(documents: Readonly<Record<string, string>>): Promise<Compiled> {
  const fixture = await createFixtureProject({
    'schema.graphql': await readFixtureSchema(),
    ...documents,
  });
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'] },
    fixture.root,
  );
  const schema = await loadSchema(config, {
    scalars: config.scalars,
    types: config.types,
    defaultKeys: config.defaultKeys,
  });
  const extracted = await extractProject(config);
  const diagnostics: Diagnostic[] = [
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
  return {
    artifacts: extracted.documents.map((document) => buildIr(document, index, schema, config)),
    diagnostics,
    schema,
    config,
    dispose: () => fixture.dispose(),
  };
}

function artifactOf(result: Compiled, name = 'Q'): IrDocument {
  const found = result.artifacts.find((artifact) => artifact.name === name);
  if (found === undefined) {
    throw new Error(`no artifact named "${name}"`);
  }
  return found;
}

/** The `edges` selection of the `pokemon` field, or a failure naming the gap. */
function edgesSelection(artifact: IrDocument) {
  const selection = artifact.selection.fields?.['pokemon']?.selection?.fields?.['edges']?.selection;
  if (selection === undefined) {
    throw new Error('the compiled artifact has no pokemon.edges selection');
  }
  return selection;
}

/** The `edges` selection's `fragments` entry for `name`, or a failure naming the gap. */
function spreadSpec(artifact: IrDocument, name: string) {
  const spec = edgesSelection(artifact).fragments?.[name];
  if (spec === undefined) {
    throw new Error(`no "${name}" entry in the edges selection's fragments map`);
  }
  return spec;
}

/** The `edges` selection's field spec for `name`. */
function fieldSpec(artifact: IrDocument, name: string) {
  const spec = edgesSelection(artifact).fields?.[name];
  if (spec === undefined) {
    throw new Error(`no "${name}" field in the edges selection`);
  }
  return spec;
}

/** The `when`/`when_not` directives recorded on a field spec. */
function whenEntries(spec: { readonly directives?: readonly { readonly name: string }[] }): readonly string[] {
  return (spec.directives ?? [])
    .filter((directive) => directive.name === 'when' || directive.name === 'when_not')
    .map((directive) => directive.name);
}

const WHEN_QUERY = `query Q($isLoggedIn: Boolean!, $a: Boolean!, $b: Boolean!) {
	pokemon(first: 1) {
		edges {
			...EdgeCursor @when(argument: "isLoggedIn")
			...EdgeNodeA @mask_disable @when(argument: "a")
			...EdgeNodeB @when_not(argument: "b")
		}
	}
}
`;

/** Two fragments contribute the same field (`node`), so its conditions are a disjunction. */
const WHEN_FRAGMENTS = {
  'src/C.gql': 'fragment EdgeCursor on SpeciesEdge { cursor }\n',
  'src/A.gql': 'fragment EdgeNodeA on SpeciesEdge { node { id } }\n',
  'src/B.gql': 'fragment EdgeNodeB on SpeciesEdge { node { id } }\n',
} as const;

const SPRITE_INFO = 'fragment SpriteInfo on Species { name sprites { front } }\n';

describe('@when / @when_not — compiler', () => {
  it('is accepted, no longer reserved, and stripped from raw', async () => {
    const result = await compile({ 'src/Q.gql': WHEN_QUERY, ...WHEN_FRAGMENTS });
    try {
      expect(SUPPORTED_DIRECTIVES).toContain('when');
      expect(SUPPORTED_DIRECTIVES).toContain('when_not');
      expect(RESERVED_DIRECTIVES).not.toContain('when');
      expect(RESERVED_DIRECTIVES).not.toContain('when_not');
      expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      const raw = artifactOf(result).raw;
      expect(raw).not.toContain('@when');
      expect(raw).not.toContain('argument:');
      // the directive name never reaches the wire, but the variable must still be *used* by the
      // document (GraphQL rejects a declaration the document never mentions), so the compiler
      // prints the equivalent standard condition
      expect(raw).toContain('...EdgeCursor @include(if: $isLoggedIn)');
      expect(raw).toContain('...EdgeNodeB @skip(if: $b)');
    } finally {
      await result.dispose();
    }
  });

  it('records the variable and polarity on the spread and on the fields it contributes', async () => {
    const result = await compile({ 'src/Q.gql': WHEN_QUERY, ...WHEN_FRAGMENTS });
    try {
      const artifact = artifactOf(result);
      expect(spreadSpec(artifact, 'EdgeCursor').when).toEqual([
        { variable: 'isLoggedIn', polarity: true },
      ]);
      expect(spreadSpec(artifact, 'EdgeNodeB').when).toEqual([{ variable: 'b', polarity: false }]);
      // the contributed fields carry the condition, so read and write honour it
      expect(whenEntries(fieldSpec(artifact, 'cursor'))).toEqual(['when']);
      expect(whenEntries(fieldSpec(artifact, 'node'))).toEqual(['when', 'when_not']);
      expect(fieldSpec(artifact, 'cursor').directives?.[0]?.arguments).toEqual({
        argument: { kind: 'StringValue', value: 'isLoggedIn' },
      });
    } finally {
      await result.dispose();
    }
  });

  it('renders a conditional field optional, because it may be absent', async () => {
    const result = await compile({ 'src/Q.gql': WHEN_QUERY, ...WHEN_FRAGMENTS });
    try {
      const source = emitArtifact(artifactOf(result), result.schema, result.config);
      // `@mask_disable` puts the spread's fields in the parent's own result, and they are optional
      expect(source).toMatch(/readonly cursor\?: string \| null;/);
      expect(source).toMatch(/readonly node\?: \{/);
    } finally {
      await result.dispose();
    }
  });

  it('keeps a field unconditional when it is also selected without a condition', async () => {
    const result = await compile({
      'src/Q.gql': `query Q($isLoggedIn: Boolean!) {
	pokemon(first: 1) {
		edges {
			cursor
			...EdgeCursor @when(argument: "isLoggedIn")
		}
	}
}
`,
      'src/C.gql': 'fragment EdgeCursor on SpeciesEdge { cursor }\n',
    });
    try {
      const artifact = artifactOf(result);
      expect(whenEntries(fieldSpec(artifact, 'cursor'))).toEqual([]);
      const source = emitArtifact(artifact, result.schema, result.config);
      expect(source).not.toMatch(/readonly cursor\?:/);
    } finally {
      await result.dispose();
    }
  });
});

describe('@when / @when_not — misuse', () => {
  const cases: readonly {
    readonly name: string;
    readonly documents: Readonly<Record<string, string>>;
    readonly code: string;
    readonly message: string;
  }[] = [
    {
      name: 'a missing argument:',
      documents: {
        'src/Q.gql': 'query Q($id: Int!) { species(id: $id) { id ...SpriteInfo @when } }',
        'src/S.gql': SPRITE_INFO,
      },
      code: 'FLM1011',
      message: 'argument:',
    },
    {
      name: 'a non-string argument:',
      documents: {
        'src/Q.gql': 'query Q($id: Int!, $on: Boolean!) { species(id: $id) { id ...SpriteInfo @when(argument: $on) } }',
        'src/S.gql': SPRITE_INFO,
      },
      code: 'FLM1011',
      message: 'string literal',
    },
    {
      name: 'an undeclared variable:',
      documents: {
        'src/Q.gql': 'query Q($id: Int!) { species(id: $id) { id ...SpriteInfo @when(argument: "nope") } }',
        'src/S.gql': SPRITE_INFO,
      },
      code: 'FLM1011',
      message: 'nope',
    },
    {
      name: 'a non-boolean variable:',
      documents: {
        'src/Q.gql':
          'query Q($id: Int!, $isLoggedIn: String!) { species(id: $id) { id ...SpriteInfo @when(argument: "isLoggedIn") } }',
        'src/S.gql': SPRITE_INFO,
      },
      code: 'FLM1011',
      message: 'String!',
    },
    {
      name: 'both polarities on one spread:',
      documents: {
        'src/Q.gql':
          'query Q($id: Int!, $on: Boolean!) { species(id: $id) { id ...SpriteInfo @when(argument: "on") @when_not(argument: "on") } }',
        'src/S.gql': SPRITE_INFO,
      },
      code: 'FLM1008',
      message: 'Conflicting',
    },
    {
      name: 'a spread inside a fragment definition:',
      documents: {
        'src/F.gql':
          'fragment EdgeInfo on SpeciesEdge { ...EdgeCursor @when(argument: "isLoggedIn") }\n',
        'src/C.gql': 'fragment EdgeCursor on SpeciesEdge { cursor }\n',
        'src/Q.gql':
          'query Q($isLoggedIn: Boolean!) { pokemon(first: 1) { edges { ...EdgeInfo } } }',
      },
      code: 'FLM1008',
      message: 'fragment definition',
    },
    {
      name: 'a generated list-operation spread:',
      documents: {
        'src/L.gql': 'query L { favorites @list(name: "Fav") { id } }',
        'src/Q.gql':
          'query Q($on: Boolean!) { favorites { id ...Fav_insert @when(argument: "on") } }',
      },
      code: 'FLM1008',
      message: 'list operation',
    },
  ];

  for (const entry of cases) {
    it(`rejects ${entry.name}`, async () => {
      const result = await compile(entry.documents);
      try {
        const diagnostics = result.diagnostics.filter((diagnostic) => diagnostic.code === entry.code);
        expect(diagnostics.length, `expected ${entry.code} for ${entry.name}`).toBeGreaterThan(0);
        expect(diagnostics.map((diagnostic) => diagnostic.message).join(' ')).toContain(entry.message);
      } finally {
        await result.dispose();
      }
    });
  }

  it('rejects @when on a field through the schema location rule (FLM1007)', async () => {
    const result = await compile({
      'src/Q.gql':
        'query Q($id: Int!, $on: Boolean!) { species(id: $id) { id name @when(argument: "on") } }',
    });
    try {
      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM1007');
    } finally {
      await result.dispose();
    }
  });
});
