/**
 * Item 1: `raw` is the document that goes over the wire, so it carries only real
 * GraphQL directives (spec §7 intro, §7.6). Every compiler-only directive is
 * stripped — on fields, inline fragments **and** spreads, where the printer used to
 * emit the parsed AST verbatim — while the IR still sees it, and `@include`/`@skip`
 * survive so the server applies the same condition the cache does.
 */
import { describe, expect, it } from 'vitest';

import type { IrDocument } from '../src/ir.js';
import { readFixtureSchema } from './fixtures.js';
import { compileFixture, type CompiledFixture } from './harness.js';

/** One compiled fixture, with the compiler's documents as `artifacts`. */
type Compiled = Omit<CompiledFixture, 'artifacts'> & {
  readonly artifacts: readonly IrDocument[];
};

/** Compiles `documents` (posix path → text) against the PoC schema. */
async function compile(documents: Readonly<Record<string, string>>): Promise<Compiled> {
  const compiled = await compileFixture(
    { 'schema.graphql': await readFixtureSchema(), ...documents },
    { include: ['src/**/*.{gql,ts,vue}'] },
  );
  return { ...compiled, artifacts: compiled.documents };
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
        'src/Q.gql':
          'mutation Q @dedupe(cancelFirst: true, match: all) { toggleFavorite(id: 1) { species { id } } }',
      },
      markers: ['@dedupe'],
      ir: (artifact) =>
        expect(artifact.pluginData['dedupe']).toEqual({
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
        const cursor =
          artifact.selection.fields?.['pokemon']?.selection?.fields?.['edges']?.selection?.fields?.[
            'cursor'
          ];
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
        const cursor =
          artifact.selection.fields?.['pokemon']?.selection?.fields?.['edges']?.selection?.fields?.[
            'cursor'
          ];
        expect(cursor?.required).toBe(true);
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

  it('rejects @key in a document instead of emitting a raw document that carries it', async () => {
    // `@key` is schema-only: the compiler fails the document with FLM1008, so there is no artifact
    // and no `raw` for the directive to reach. The old table case checked that `@key` was absent
    // from the raw text of an artifact the run emitted anyway; with the Rust compiler the run
    // emits nothing, which is the stronger form of the same fact.
    const result = await compile({
      'src/Q.gql': 'query Q @key(fields: ["id"]) { species(id: 1) { id } }',
    });
    try {
      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM1008');
      expect(result.artifacts).toEqual([]);
    } finally {
      await result.dispose();
    }
  });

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
