/**
 * `@defer` / `@stream` (§7.13): the directive is recognized instead of rejected, it survives in
 * `raw` for the server, the artifact records one target per directive, and the generated module
 * carries the two predicates a deferred read needs.
 */
import { describe, expect, it } from 'vitest';

import type { FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

/** Compiles `documents` (path → text) and returns the artifacts plus diagnostics. */
async function compile(
  documents: Readonly<Record<string, string>>,
  extra: FlammeConfig = {},
): Promise<Omit<CompiledFixture, 'artifacts'> & { readonly artifacts: readonly IrDocument[] }> {
  const compiled = await compileFixture(
    { 'schema.graphql': await readFixtureSchema(), ...documents },
    { include: ['src/**/*.{gql,ts,vue}'], ...extra },
  );
  return { ...compiled, artifacts: compiled.documents };
}

/** The one artifact a single-document fixture produced. */
function artifactOf(result: { readonly artifacts: readonly IrDocument[] }): IrDocument {
  const found = result.artifacts[0];
  if (found === undefined) {
    throw new Error('no artifact was compiled');
  }
  return found;
}

/** The errors of a compile, formatted for an assertion message. */
function errors(diagnostics: readonly Diagnostic[]): readonly string[] {
  return diagnostics
    .filter((entry) => entry.severity === 'error')
    .map((entry) => `${entry.code} ${entry.message}`);
}

const PREVIEW = `fragment SpeciesPreview on Species {
	name
	id
}
`;

describe('@defer on a fragment spread', () => {
  it('compiles, keeps the directive in raw, and records the target', async () => {
    const result = await compile({
      'src/Preview.gql': PREVIEW,
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		...SpeciesPreview @defer(label: "preview")
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    const artifact = artifactOf(result);
    expect(artifact.raw).toContain('...SpeciesPreview @defer(label: "preview")');
    expect(artifact.deferred).toEqual([
      { label: 'preview', path: ['species'], kind: 'fragment', fragment: 'SpeciesPreview' },
    ]);
    // the marker exists even though the fragment's fields arrive in a later patch, and the fields
    // are kept in the artifact (hidden from the parent's masked read) so the patch has a selection
    const species = artifact.selection.fields?.['species']?.selection;
    expect(species?.fragments?.['SpeciesPreview']?.defer?.label).toBe('preview');
    expect(species?.fields?.['name']?.visible).toBe(false);
    expect(species?.fields?.['name']?.defer?.label).toBe('preview');
    await result.dispose();
  });

  it('keeps the deferred fragment out of the parent type but optional in $unmasked', async () => {
    const result = await compile({
      'src/Preview.gql': PREVIEW,
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		...SpeciesPreview @defer(label: "preview")
	}
}
`,
    });
    const artifact = artifactOf(result);
    const module = result.artifact(artifact.name);
    expect(module).not.toContain('readonly name: string;');
    expect(module).toContain('readonly name?: string;');
    expect(module).toContain('export function isPreviewReady(result: QueryResult<Page$result>): boolean');
    expect(module).toContain('export function hasPreview(');
    expect(module).toContain('return result.deferred["preview"] === \'ready\';');
    await result.dispose();
  });

  it('derives a label from the fragment name when the document declared none', async () => {
    const result = await compile({
      'src/Preview.gql': PREVIEW,
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		...SpeciesPreview @defer
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    expect(artifactOf(result).deferred?.[0]?.label).toBe('SpeciesPreview');
    await result.dispose();
  });
});

describe('@defer on an inline fragment', () => {
  it('records the target, marks the fields deferred, and renders them optional', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species @defer(label: "flavor") {
			flavor_text
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    const artifact = artifactOf(result);
    expect(artifact.raw).toContain('@defer(label: "flavor")');
    expect(artifact.deferred).toEqual([
      { label: 'flavor', path: ['species'], kind: 'fragment' },
    ]);
    expect(artifact.selection.fields?.['species']?.selection?.fields?.['flavor_text']?.defer).toEqual(
      artifact.deferred?.[0],
    );
    const module = result.artifact(artifact.name);
    expect(module).toContain('readonly flavor_text?: string;');
    // The value predicate proves the fields on the object at the defer's path, and narrows the
    // optional view to a present one. This inline fragment carries a type condition, so the object
    // is the `Species | %other` union and the key is read off the branch that has it: `Extract`
    // drops `%other` (which holds only the fields written outside a type condition), and the body
    // checks membership with `in`. Indexing the whole union is not valid TypeScript.
    expect(module).toContain('export function hasFlavor(');
    expect(module).toContain('"flavor_text" in value && value["flavor_text"] !== undefined');
    expect(module).toContain(
      'readonly flavor_text: NonNullable<Extract<NonNullable<Page$unmasked["species"]>, { readonly flavor_text?: unknown }>["flavor_text"]>;',
    );
    await result.dispose();
  });

  it('records the if: argument so the runtime can skip a defer the document switched off', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1, $with: Boolean! = true) {
	species(id: $id) {
		id
		... on Species @defer(if: $with, label: "flavor") {
			flavor_text
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    expect(artifactOf(result).deferred?.[0]?.if).toEqual({ kind: 'Variable', name: 'with' });
    await result.dispose();
  });
});

describe('@stream', () => {
  it('records the list target with its initialCount and keeps the field in raw', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		evolution_chain @stream(initialCount: 1, label: "chain") {
			id
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    const artifact = artifactOf(result);
    expect(artifact.raw).toContain('@stream(initialCount: 1, label: "chain")');
    expect(artifact.deferred).toEqual([
      { label: 'chain', path: ['species', 'evolution_chain'], kind: 'list', initialCount: 1 },
    ]);
    expect(
      artifact.selection.fields?.['species']?.selection?.fields?.['evolution_chain']?.defer?.kind,
    ).toBe('list');
    const module = result.artifact(artifact.name);
    // A streamed list is present from the first payload (with initialCount items), so its own type
    // is not optional; only the length is not final.
    expect(module).toContain('"defer": {');
    expect(module).toContain('export function isChainReady(result: QueryResult<Page$result>): boolean');
    await result.dispose();
  });

  it('defaults initialCount to 0', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		evolution_chain @stream {
			id
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    expect(artifactOf(result).deferred?.[0]).toMatchObject({ kind: 'list', initialCount: 0 });
    await result.dispose();
  });
});

describe('@defer / @stream misuse', () => {
  it('rejects a duplicate label with FLM1026', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		... on Species @defer(label: "same") {
			flavor_text
		}
		... on Species @defer(label: "same") {
			name
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toHaveLength(1);
    expect(errors(result.diagnostics)[0]).toContain('FLM1026');
    expect(errors(result.diagnostics)[0]).toContain('used twice');
    await result.dispose();
  });

  it('rejects @stream on a non-list field with FLM1026', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		name @stream
	}
}
`,
    });
    expect(errors(result.diagnostics)).toHaveLength(1);
    expect(errors(result.diagnostics)[0]).toContain('FLM1026');
    expect(errors(result.diagnostics)[0]).toContain('only supported on list fields');
    await result.dispose();
  });

  it('rejects a non-literal initialCount with FLM1026', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1, $n: Int! = 2) {
	species(id: $id) {
		evolution_chain @stream(initialCount: $n) {
			id
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)[0]).toContain('FLM1026');
    expect(errors(result.diagnostics)[0]).toContain('non-negative integer literal');
    await result.dispose();
  });

  it('rejects @defer inside a fragment definition with FLM1008', async () => {
    const result = await compile({
      'src/Preview.gql': PREVIEW,
      'src/Wrapper.gql': `fragment Wrapper on Species {
	id
	...SpeciesPreview @defer
}
`,
    });
    expect(errors(result.diagnostics)[0]).toContain('FLM1008');
    expect(errors(result.diagnostics)[0]).toContain('not supported inside a fragment definition');
    await result.dispose();
  });

  it('rejects @defer on a field through the schema definition (FLM1007)', async () => {
    const result = await compile({
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		name @defer
	}
}
`,
    });
    const found = errors(result.diagnostics);
    expect(found.some((entry) => entry.includes('FLM1007'))).toBe(true);
    await result.dispose();
  });
});

describe('the generated tree', () => {
  it('emits a deferred document whose module type-checks', async () => {
    const result = await compile({
      'src/Preview.gql': PREVIEW,
      'src/Page.gql': `query Page($id: Int! = 1) {
	species(id: $id) {
		id
		...SpeciesPreview @defer(label: "preview")
		... on Species @defer(label: "flavor") {
			flavor_text
		}
		evolution_chain @stream(initialCount: 1, label: "chain") {
			id
		}
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    const [artifact] = result.artifacts;
    expect(artifact).toBeDefined();
    const page = result.artifact('Page');
    expect(page).toContain('"deferred": [');
    // the status predicate reads the result contract directly: an artifact module stays pure data
    // plus types, with no runtime value import
    expect(page).toContain("return result.deferred[\"flavor\"] === 'ready';");
    expect(page).not.toContain("import { isDeferred }");
    expect(page).toContain('Incremental');
    await result.dispose();
  });
});
