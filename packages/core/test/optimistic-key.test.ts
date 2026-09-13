/**
 * `@optimisticKey` on a field (§7.14): the compiler half.
 *
 * The directive marks the field that will hold a created record's server id, so an optimistic
 * insert can be written under a generated id and remapped when the confirmation arrives. The
 * compiler records `FieldSpec.optimisticKey` on the marked field and `IrDocument.optimisticKeys` on
 * the document; the directive is a compiler directive, so it is stripped from `raw`.
 *
 * The runtime half is in `@flamme/runtime`'s `client/optimistic-key.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { extractProject } from '../src/extract.js';
import type { FieldSpec } from '../src/contract.js';
import { buildIr, type IrDocument } from '../src/ir.js';
import { loadSchema, type SchemaIndex } from '../src/schema.js';
import { prepareProject, validateProject } from '../src/validate.js';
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

function artifactOf(result: Compiled, name: string): IrDocument {
  const found = result.artifacts.find((artifact) => artifact.name === name);
  if (found === undefined) {
    throw new Error(`no artifact named "${name}"`);
  }
  return found;
}

/** The `species` field spec inside `toggleFavorite`, or a failure naming the gap. */
function speciesField(artifact: IrDocument): FieldSpec {
  const species = artifact.selection.fields?.['toggleFavorite']?.selection?.fields?.['species'];
  if (species === undefined) {
    throw new Error('the compiled artifact has no toggleFavorite.species selection');
  }
  return species;
}

/** The fields of that `species` selection, or a failure naming the gap. */
function speciesFields(artifact: IrDocument): Readonly<Record<string, FieldSpec>> {
  const fields = speciesField(artifact).selection?.fields;
  if (fields === undefined) {
    throw new Error('the compiled artifact has no species sub-selection');
  }
  return fields;
}

function messages(result: Compiled): readonly string[] {
  return result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`);
}

const ADD_SPECIES = `mutation AddSpecies {
	toggleFavorite(id: 1) {
		species {
			id @optimisticKey
			name
		}
	}
}
`;

describe('@optimisticKey', () => {
  it('marks the field and the document, and is stripped from raw', async () => {
    const result = await compile({ 'src/Add.gql': ADD_SPECIES });

    expect(messages(result)).toEqual([]);
    const artifact = artifactOf(result, 'AddSpecies');
    expect(speciesFields(artifact)['id']?.optimisticKey).toBe(true);
    // only the marked field is a key candidate; its sibling is not
    expect(speciesFields(artifact)['name']?.optimisticKey).toBeUndefined();
    expect(artifact.optimisticKeys).toBe(true);
    expect(artifact.raw).not.toContain('optimisticKey');
    await result.dispose();
  });

  it('leaves a document without the directive untouched', async () => {
    const result = await compile({
      'src/Plain.gql': `mutation Plain {
	toggleFavorite(id: 1) {
		species {
			id
			name
		}
	}
}
`,
    });

    expect(messages(result)).toEqual([]);
    const artifact = artifactOf(result, 'Plain');
    expect(artifact.optimisticKeys).toBeUndefined();
    expect(speciesFields(artifact)['id']?.optimisticKey).toBeUndefined();
    await result.dispose();
  });

  it('rejects the directive outside a field', async () => {
    const result = await compile({
      'src/F.gql': `fragment F on Species {
	id
}
`,
      'src/S.gql': `mutation Spread {
	toggleFavorite(id: 1) {
		species {
			id
			...F @optimisticKey
		}
	}
}
`,
      'src/D.gql': `mutation Definition @optimisticKey {
	toggleFavorite(id: 1) {
		species {
			id
		}
	}
}
`,
    });

    const found = messages(result);
    expect(found.filter((message) => message.startsWith('FLM1008:')).length).toBeGreaterThanOrEqual(2);
    expect(found.filter((message) => message.includes('@optimisticKey')).length).toBeGreaterThanOrEqual(2);
    await result.dispose();
  });
});
