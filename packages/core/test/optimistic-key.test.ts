/**
 * `@optimisticKey` on a field (§7.14): the compiler half.
 *
 * The directive marks the field that will hold a created record's server id, so an optimistic
 * insert can be written under a generated id and remapped when the confirmation arrives. The
 * compiler records `FieldSpec.optimisticKey` on the marked field and `IrDocument.optimisticKeys` on
 * the document; the directive is a compiler directive, so it is stripped from `raw`.
 *
 * The document is compiled by the one compiler there is, through the shared harness, so the
 * IR fields and the diagnostics below are the ones a project sees.
 *
 * The runtime half is in `@flamme/runtime`'s `client/optimistic-key.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import type { FieldSpec } from '../src/contract.js';
import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

/** Compiles `documents` (posix path → text) against the PoC schema. */
async function compile(documents: Readonly<Record<string, string>>): Promise<CompiledFixture> {
  return compileFixture(
    { 'schema.graphql': await readFixtureSchema(), ...documents },
    { include: ['src/**/*.{gql,ts,vue}'] },
  );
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

function messages(result: CompiledFixture): readonly string[] {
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
    const artifact = result.document('AddSpecies');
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
    const artifact = result.document('Plain');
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
