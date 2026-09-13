/**
 * `@append` / `@prepend` and `@listTarget`: the position of a generated list operation and the list
 * it lands in.
 *
 * `@append` used to have no compile-time branch at all, so it silently followed
 * `defaultListPosition`; `@listTarget` was reserved (`FLM1008`). Both are implemented here: the
 * spread's own directive decides the position, `@listTarget(name:)` pins the operation to a named
 * list, and a name that no document declares is `FLM1016`.
 *
 * The runtime half (an insert into a named list at each position) is in `@flamme/runtime`'s
 * `client/list-target.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { resolveConfig, type FlammeConfig, type ResolvedConfig } from '../src/config.js';
import type { Diagnostic } from '../src/diagnostics.js';
import { extractProject } from '../src/extract.js';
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

async function compile(
  documents: Readonly<Record<string, string>>,
  overrides: Partial<FlammeConfig> = {},
): Promise<Compiled> {
  const fixture = await createFixtureProject({
    'schema.graphql': await readFixtureSchema(),
    ...documents,
  });
  const config = resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.{gql,ts,vue}'], ...overrides },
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

interface Operation {
  readonly action: string;
  readonly list: string;
  readonly position?: 'first' | 'last';
  readonly target?: 'all' | 'single';
}

/** The list operations recorded on the `species` field of the `toggleFavorite` payload. */
function operationsOf(result: Compiled, name: string): readonly Operation[] {
  const payload = artifactOf(result, name).selection.fields?.['toggleFavorite'];
  const species = payload?.selection?.fields?.['species'];
  if (species === undefined) {
    throw new Error('the compiled artifact has no toggleFavorite.species field');
  }
  // the artifact's own shape is the contract under test here: a missing `operations` array is a
  // failure rather than a type error
  return species.operations ?? [];
}

function messages(result: Compiled): readonly string[] {
  return result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`);
}

/** A document that declares the `FavoriteSpecies` and `Moves` lists the operations target. */
const LISTS = {
  'src/Lists.gql': `query Lists {
	favorites @list(name: "FavoriteSpecies") {
		id
	}
	species(id: 1) {
		moves(first: 2) @list(name: "Moves", connection: true) {
			edges {
				node {
					learned_at
				}
			}
			pageInfo {
				hasNextPage
			}
		}
	}
}
`,
};

describe('@append and @prepend', () => {
  it('@append inserts at the end even when the configured default is first', async () => {
    const result = await compile(
      {
        ...LISTS,
        'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_insert @append
		}
	}
}
`,
      },
      { defaultListPosition: 'first' },
    );

    expect(messages(result)).toEqual([]);
    expect(operationsOf(result, 'M')).toEqual([
      { action: 'insert', list: 'FavoriteSpecies', position: 'last', target: 'single' },
    ]);
    await result.dispose();
  });

  it('@prepend inserts at the front even when the configured default is last', async () => {
    const result = await compile(
      {
        ...LISTS,
        'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_insert @prepend
		}
	}
}
`,
      },
      { defaultListPosition: 'last' },
    );

    expect(messages(result)).toEqual([]);
    expect(operationsOf(result, 'M')[0]?.position).toBe('first');
    await result.dispose();
  });

  it('a spread without a position directive keeps the configured default', async () => {
    const result = await compile(
      {
        ...LISTS,
        'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_insert
		}
	}
}
`,
      },
      { defaultListPosition: 'first' },
    );

    expect(messages(result)).toEqual([]);
    expect(operationsOf(result, 'M')[0]?.position).toBe('first');
    await result.dispose();
  });
});

describe('@listTarget', () => {
  it('pins the operation to the named list, overriding the configured target', async () => {
    const result = await compile(
      {
        ...LISTS,
        'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_toggle @listTarget(name: "Moves")
		}
	}
}
`,
      },
      { defaultListTarget: 'all' },
    );

    expect(messages(result)).toEqual([]);
    // the operation lands in the list the directive names, and a named list is exactly one list, so
    // the target is `single` whatever `defaultListTarget` says
    expect(operationsOf(result, 'M')).toEqual([
      { action: 'toggle', list: 'Moves', position: 'last', target: 'single' },
    ]);
    await result.dispose();
  });

  it('reports FLM1016 when the name is a list no document declares', async () => {
    const result = await compile({
      ...LISTS,
      'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_insert @listTarget(name: "Nope")
		}
	}
}
`,
    });

    expect(messages(result).some((message) => message.startsWith('FLM1016:'))).toBe(true);
    expect(messages(result).some((message) => message.includes('@listTarget'))).toBe(true);
    await result.dispose();
  });

  it('reports a missing name argument and a misplaced directive', async () => {
    const result = await compile({
      ...LISTS,
      'src/A.gql': `fragment A on Species {
	id
}
`,
      'src/M.gql': `mutation M {
	toggleFavorite(id: 1) {
		species {
			id
			...A @listTarget
		}
	}
}
`,
      'src/N.gql': `mutation N {
	toggleFavorite(id: 1) {
		species {
			id
			...FavoriteSpecies_insert @listTarget
		}
	}
}
`,
    });

    const found = messages(result);
    // on a plain fragment spread the directive has nothing to target
    expect(found.some((message) => message.startsWith('FLM1008:') && message.includes('@listTarget'))).toBe(true);
    // on a list operation spread the name is mandatory
    expect(found.some((message) => message.startsWith('FLM1011:') && message.includes('@listTarget'))).toBe(true);
    await result.dispose();
  });
});
