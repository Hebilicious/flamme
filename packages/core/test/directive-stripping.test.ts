/**
 * Item 1: `raw` is the document that goes over the wire, so it carries only real
 * GraphQL directives (spec §7 intro, §7.6). Every compiler-only directive is
 * stripped — on fields, inline fragments **and** spreads, where the printer used to
 * emit the parsed AST verbatim — while the IR still sees it, and `@include`/`@skip`
 * survive so the server applies the same condition the cache does.
 */
import { describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedConfig } from '../src/config.js';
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

/** Compiles `documents` (posix path → text) against the PoC schema. */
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

/** The compiled artifact named `name`, or the only one. */
function artifactOf(result: Compiled, name = 'Q'): IrDocument {
  const found = result.artifacts.find((artifact) => artifact.name === name);
  if (found === undefined) {
    throw new Error(`no artifact named "${name}"`);
  }
  return found;
}

const SPRITE_INFO = 'fragment SpriteInfo on Species { name sprites { front } }\n';

const SPECIES_MOVES = `moves(first: 1) @paginate(mode: SinglePage, name: "Paged_directive_stripping_test") {
			edges { node { learned_at } }
		}`;

describe('item 1 — compiler-only directives never reach `raw`', () => {
  const cases: readonly {
    readonly directive: string;
    readonly documents: Readonly<Record<string, string>>;
    /** Every spelling of the directive that must be absent from `raw`. */
    readonly markers: readonly string[];
    /** Evidence that the IR still applied the directive. */
    readonly ir: (artifact: IrDocument, result: Compiled) => void;
  }[] = [
    {
      directive: '@mask_disable on a spread',
      documents: {
        'src/Q.gql': 'query Q { species(id: 1) { id ...SpriteInfo @mask_disable } }',
        'src/F.gql': SPRITE_INFO,
      },
      markers: ['@mask_disable'],
      ir: (artifact) => {
        // unmasked: the fragment's fields are the parent's own and no marker is promised
        expect(JSON.stringify(artifact.selection)).not.toContain('"fragments"');
      },
    },
    {
      directive: '@mask_enable on a spread',
      documents: {
        'src/Q.gql': 'query Q { species(id: 1) { id ...SpriteInfo @mask_enable } }',
        'src/F.gql': SPRITE_INFO,
      },
      markers: ['@mask_enable'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain('"SpriteInfo":{"arguments":{}}');
      },
    },
    {
      directive: '@loading on the operation',
      documents: { 'src/Q.gql': 'query Q @loading { species(id: 1) { id } }' },
      markers: ['@loading'],
      ir: (artifact) => expect(artifact.enableLoadingState).toBe('global'),
    },
    {
      directive: '@loading on a field',
      documents: { 'src/Q.gql': 'query Q { species(id: 1) { id name @loading } }' },
      markers: ['@loading'],
      ir: (artifact) => {
        const name = artifact.selection.fields?.['species']?.selection?.fields?.['name'];
        expect(name?.loading).toEqual({ kind: 'value' });
      },
    },
    {
      directive: '@loading on a spread',
      documents: {
        'src/Q.gql': 'query Q { species(id: 1) { id ...SpriteInfo @loading } }',
        'src/F.gql': SPRITE_INFO,
      },
      markers: ['@loading'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain('"loading":true');
      },
    },
    {
      directive: '@paginate',
      documents: {
        'src/Q.gql': `query Q { species(id: 1) { ${SPECIES_MOVES} } }`,
      },
      markers: ['@paginate'],
      ir: (artifact) => {
        expect(artifact.paginated).toEqual([['species', 'moves']]);
        expect(artifact.refetch?.pageSize).toBe(1);
      },
    },
    {
      directive: '@list',
      documents: { 'src/Q.gql': 'query Q { favorites @list(name: "Fav") { id } }' },
      markers: ['@list'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain('"list":{"name":"Fav"');
      },
    },
    {
      directive: '@cache',
      documents: { 'src/Q.gql': 'query Q @cache(policy: CacheOnly) { species(id: 1) { id } }' },
      markers: ['@cache'],
      ir: (artifact) => expect(artifact.policy).toBe('CacheOnly'),
    },
    {
      directive: '@dedupe',
      documents: {
        'src/Q.gql': 'mutation Q @dedupe(cancelFirst: true, match: all) { toggleFavorite(id: 1) { species { id } } }',
      },
      markers: ['@dedupe'],
      ir: (artifact) => expect(artifact.pluginData['dedupe']).toEqual({
        cancelFirst: true,
        match: 'all',
      }),
    },
    {
      directive: '@prepend',
      documents: {
        'src/L.gql': 'query L { favorites @list(name: "Fav") { id } }',
        'src/Q.gql':
          'mutation Q { toggleFavorite(id: 1) { species { id ...Fav_insert @prepend } } }',
      },
      markers: ['@prepend'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain('"position":"first"');
      },
    },
    {
      directive: '@append',
      documents: {
        'src/L.gql': 'query L { favorites @list(name: "Fav") { id } }',
        'src/Q.gql':
          'mutation Q { toggleFavorite(id: 1) { species { id ...Fav_insert @append } } }',
      },
      markers: ['@append'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain('"position":"last"');
      },
    },
    {
      directive: '@required on a field',
      documents: { 'src/Q.gql': 'query Q { pokemon(first: 1) { edges { cursor @required } } }' },
      markers: ['@required'],
      ir: (artifact) => {
        const cursor = artifact.selection.fields?.['pokemon']?.selection?.fields?.['edges']
          ?.selection?.fields?.['cursor'];
        expect(cursor?.required).toBe(true);
        expect(cursor?.nullable).toBeUndefined();
      },
    },
    {
      directive: '@required on a spread',
      documents: {
        'src/Q.gql': 'query Q { pokemon(first: 1) { edges { ...EdgeFields @required } } }',
        'src/F.gql': 'fragment EdgeFields on SpeciesEdge { cursor }\n',
      },
      markers: ['@required'],
      ir: (artifact) => {
        const cursor = artifact.selection.fields?.['pokemon']?.selection?.fields?.['edges']
          ?.selection?.fields?.['cursor'];
        expect(cursor?.required).toBe(true);
      },
    },
    {
      directive: '@when on a spread',
      documents: {
        'src/Q.gql':
          'query Q($isLoggedIn: Boolean!) { species(id: 1) { id ...SpriteInfo @when(argument: "isLoggedIn") } }',
        'src/F.gql': SPRITE_INFO,
      },
      markers: ['@when'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain(
          '"when":[{"variable":"isLoggedIn","polarity":true}]',
        );
        expect(JSON.stringify(artifact.selection)).toContain('"name":"when"');
      },
    },
    {
      directive: '@when_not on a spread',
      documents: {
        'src/Q.gql':
          'query Q($isLoggedIn: Boolean!) { species(id: 1) { id ...SpriteInfo @when_not(argument: "isLoggedIn") } }',
        'src/F.gql': SPRITE_INFO,
      },
      markers: ['@when_not'],
      ir: (artifact) => {
        expect(JSON.stringify(artifact.selection)).toContain(
          '"when":[{"variable":"isLoggedIn","polarity":false}]',
        );
      },
    },
    {
      directive: '@key in a document (schema-only)',
      documents: { 'src/Q.gql': 'query Q @key(fields: ["id"]) { species(id: 1) { id } }' },
      markers: ['@key'],
      ir: (_artifact, result) => {
        expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM1008');
      },
    },
  ];

  for (const entry of cases) {
    it(`strips ${entry.directive} from raw and keeps it in the IR`, async () => {
      const result = await compile(entry.documents);
      try {
        const artifact = artifactOf(result);
        for (const marker of entry.markers) {
          expect(artifact.raw).not.toContain(marker);
        }
        entry.ir(artifact, result);
      } finally {
        await result.dispose();
      }
    });
  }

  it('keeps @include and @skip in raw, on fields, spreads and inline fragments', async () => {
    const result = await compile({
      'src/Q.gql': `query Q($with: Boolean!, $terse: Boolean!) {
        species(id: 1) {
          id
          name @include(if: $with)
          flavor_text @skip(if: $terse)
          ...SpriteInfo @include(if: $with)
          ... @skip(if: $terse) { pokedexNumber }
        }
      }`,
      'src/F.gql': SPRITE_INFO,
    });
    try {
      const raw = artifactOf(result).raw;
      expect(raw).toContain('name @include(if: $with)');
      expect(raw).toContain('flavor_text @skip(if: $terse)');
      expect(raw).toContain('...SpriteInfo @include(if: $with)');
      expect(raw).toContain('... @skip(if: $terse) {');
      // the pass-through directives are still recorded for the read-time evaluation
      expect(JSON.stringify(artifactOf(result).selection)).toContain('"name":"include"');
      expect(JSON.stringify(artifactOf(result).selection)).toContain('"name":"skip"');
    } finally {
      await result.dispose();
    }
  });
});
