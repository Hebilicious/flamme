/**
 * `@defer` inside fragment definitions (FLM-130 Part 2 / FLM-164):
 *
 * - Keyed fragment definitions may use `@defer` on inline fragments or child fragment spreads.
 * - Conflicting `@defer` labels across distinct fragments in one query are uniquified on the wire
 *   while recording `sourceLabel` so each fragment keeps reading its authored label.
 * - `@stream` inside a fragment and `@defer` on an unkeyed type inside a fragment remain FLM1008.
 * - Under `defer: 'client'`, the compiler traverses transitive fragment spreads to strip deferred
 *   named spreads, validate resolvable entities (FLM1047), and reject inline `@defer` (FLM1008).
 */
import { describe, expect, it } from 'vitest';

import type { FlammeConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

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

function errors(diagnostics: readonly Diagnostic[]): readonly string[] {
  return diagnostics
    .filter((entry) => entry.severity === 'error')
    .map((entry) => `${entry.code} ${entry.message}`);
}

const EVOLUTION_FRAGMENT = `fragment SpeciesEvolution on Species {
	evolution_chain {
		id
		name
	}
}
`;

describe('@defer inside fragment definitions', () => {
  it('compiles inline and named @defer inside a keyed fragment and emits deferred metadata', async () => {
    const result = await compile({
      'src/Evolution.gql': EVOLUTION_FRAGMENT,
      'src/Panel.gql': `fragment SpeciesPanel on Species {
	id
	name
	... @defer(label: "flavor") {
		flavor_text
	}
	...SpeciesEvolution @defer(label: "evo")
}
`,
      'src/Page.gql': `query SpeciesPage($id: Int! = 1) {
	species(id: $id) {
		...SpeciesPanel
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);

    const panel = result.artifacts.find((entry) => entry.name === 'SpeciesPanel');
    const page = result.artifacts.find((entry) => entry.name === 'SpeciesPage');
    expect(panel).toBeDefined();
    expect(page).toBeDefined();
    expect(panel?.deferred).toEqual([
      { label: 'flavor', path: [], kind: 'fragment' },
      { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvolution' },
    ]);
    expect(page?.deferred).toEqual([
      { label: 'flavor', path: ['species'], kind: 'fragment', ownerFragment: 'SpeciesPanel' },
      {
        label: 'evo',
        path: ['species'],
        kind: 'fragment',
        fragment: 'SpeciesEvolution',
        ownerFragment: 'SpeciesPanel',
      },
    ]);

    const panelArtifact = result.artifact('SpeciesPanel');
    expect(panelArtifact).toContain('flavor_text?:');
    expect(panelArtifact).toContain('"label": "flavor"');
    expect(panelArtifact).toContain('"label": "evo"');
    await result.dispose();
  });

  it('attaches refetch companions to server-mode deferred spreads on resolvable types for targeted retry', async () => {
    const result = await compile(
      {
        'src/Evolution.gql': EVOLUTION_FRAGMENT,
        'src/Panel.gql': `fragment SpeciesPanel on Species {
	id
	name
	...SpeciesEvolution @defer(label: "evo")
}
`,
        'src/Page.gql': `query SpeciesPage($id: Int! = 1) {
	species(id: $id) {
		...SpeciesPanel
	}
}
`,
      },
      {
        types: {
          Species: {
            resolveQuery: { field: 'species', arg: 'id', key: 'id' },
          },
        },
      },
    );
    expect(errors(result.diagnostics)).toEqual([]);
    const companionSource = result.artifact('SpeciesEvolution_Refetch_Query');
    expect(companionSource).toContain('"refetchTarget": {');
    expect(companionSource).toContain('"field": "species"');
    const panelSource = result.artifact('SpeciesPanel');
    expect(panelSource).toContain('./SpeciesEvolution_Refetch_Query.js');
    expect(panelSource).toContain('"clientDeferredArtifacts"');
    expect(panelSource).toContain('"SpeciesEvolution"');
    const pageSource = result.artifact('SpeciesPage');
    expect(pageSource).not.toContain('clientDeferredArtifacts');
    await result.dispose();
  });

  it('uniquifies colliding @defer labels across distinct fragments while preserving sourceLabel', async () => {
    const result = await compile({
      'src/PanelA.gql': `fragment PanelA on Species {
	id
	... @defer(label: "details") {
		flavor_text
	}
}
`,
      'src/PanelB.gql': `fragment PanelB on Species {
	id
	... @defer(label: "details") {
		name
	}
}
`,
      'src/Page.gql': `query TwoPanels($id: Int! = 1) {
	species(id: $id) {
		...PanelA
		...PanelB
	}
}
`,
    });
    expect(errors(result.diagnostics)).toEqual([]);
    const page = result.artifacts.find((entry) => entry.name === 'TwoPanels');
    expect(page?.deferred).toHaveLength(2);
    const labels = page?.deferred?.map((spec) => spec.label) ?? [];
    expect(new Set(labels).size).toBe(2);
    expect(page?.deferred?.some((spec) => spec.sourceLabel === 'details')).toBe(true);
    for (const label of labels) {
      expect(page?.raw).toContain(`label: "${label}"`);
    }
    await result.dispose();
  });

  it('rejects @defer inside a fragment on an unkeyed type with FLM1008', async () => {
    const result = await compile({
      'src/Unkeyed.gql': `fragment MoveEdgeMeta on SpeciesMoveEdge {
	level
	... @defer(label: "extra") {
		method
	}
}
`,
      'src/Page.gql': `query EdgePage($id: Int! = 1) {
	species(id: $id) {
		id
		moves(first: 1) {
			edges {
				...MoveEdgeMeta
			}
		}
	}
}
`,
    });
    expect(errors(result.diagnostics).some((entry) => entry.includes('FLM1008'))).toBe(true);
    await result.dispose();
  });

  it('strips transitive fragment @defer spreads and attaches companions under defer: "client"', async () => {
    const result = await compile(
      {
        'src/Evolution.gql': EVOLUTION_FRAGMENT,
        'src/Panel.gql': `fragment SpeciesPanel on Species {
	id
	name
	...SpeciesEvolution @defer(label: "evo")
}
`,
        'src/Page.gql': `query SpeciesPage($id: Int! = 1) {
	species(id: $id) {
		...SpeciesPanel
	}
}
`,
      },
      {
        defer: 'client',
        types: {
          Species: {
            resolveQuery: { field: 'species', arg: 'id', key: 'id' },
          },
        },
      },
    );
    expect(errors(result.diagnostics)).toEqual([]);
    const page = result.artifacts.find((entry) => entry.name === 'SpeciesPage');
    const panel = result.artifacts.find((entry) => entry.name === 'SpeciesPanel');
    expect(page?.raw).not.toContain('@defer');
    expect(page?.raw).not.toContain('SpeciesEvolution');
    expect(page?.deferred).toEqual([
      {
        label: 'evo',
        path: ['species'],
        kind: 'fragment',
        fragment: 'SpeciesEvolution',
        client: true,
        ownerFragment: 'SpeciesPanel',
      },
    ]);
    expect(panel?.deferred).toEqual([
      {
        label: 'evo',
        path: [],
        kind: 'fragment',
        fragment: 'SpeciesEvolution',
        client: true,
      },
    ]);
    const pageSource = result.artifact('SpeciesPage');
    expect(pageSource).not.toContain('clientDeferredArtifacts');
    const panelSource = result.artifact('SpeciesPanel');
    expect(panelSource).toContain('clientDeferredArtifacts');
    expect(panelSource).toContain('SpeciesEvolution');
    await result.dispose();
  });

  it('rejects inline @defer inside a fragment under defer: "client" with FLM1008', async () => {
    const result = await compile(
      {
        'src/Panel.gql': `fragment SpeciesPanel on Species {
	id
	... @defer(label: "flavor") {
		flavor_text
	}
}
`,
        'src/Page.gql': `query SpeciesPage($id: Int! = 1) {
	species(id: $id) {
		...SpeciesPanel
	}
}
`,
      },
      {
        defer: 'client',
        types: {
          Species: {
            resolveQuery: { field: 'species', arg: 'id', key: 'id' },
          },
        },
      },
    );
    expect(errors(result.diagnostics).some((entry) => entry.includes('FLM1008'))).toBe(true);
    await result.dispose();
  });

  it('rejects unresolvable @defer targets inside a fragment under defer: "client" with FLM1047', async () => {
    const result = await compile(
      {
        'src/Evolution.gql': EVOLUTION_FRAGMENT,
        'src/Panel.gql': `fragment SpeciesPanel on Species {
	id
	...SpeciesEvolution @defer(label: "evo")
}
`,
        'src/Page.gql': `query SpeciesPage($id: Int! = 1) {
	species(id: $id) {
		...SpeciesPanel
	}
}
`,
      },
      {
        defer: 'client',
      },
    );
    expect(errors(result.diagnostics).some((entry) => entry.includes('FLM1047'))).toBe(true);
    await result.dispose();
  });
});
