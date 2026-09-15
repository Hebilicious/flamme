/**
 * The compiler↔cache contract for the ` $fragments` marker (K1/K1b/K1c/K1d).
 *
 * Each case compiles the review's four documents with `@flamme/core`, writes a real payload
 * through the runtime `Cache`, and asserts the runtime value against the type the compiler emitted
 * for the same position. The decisions these tests pin:
 *
 * - an embedded composite is stored inline and has no record id, so neither side may promise a
 *   fragment reference there (`move` on the embedded `SpeciesMove`, `stats` on the embedded `Stats`);
 * - a loading frame keeps its references, so a frame stays assignable to a child's `$key` prop and
 *   the frame branch types them `FragmentRef`, never `LoadingType`;
 * - an unmasked read inlines the spread's fields and carries no marker (`$unmasked` declares none);
 * - the elements of an `@loading(count: n)` list are frames, and the generated element type says so.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Cache, isFragmentRef, isLoaded } from '@flamme/runtime';

import type { IrDocument } from '../src/ir.js';
import { compileFixture, type CompiledFixture } from './harness.js';

/** The review's schema §1.2: every embedded type has no key field, as in the PoC. */
const SCHEMA = `type Query {
  species(id: Int!): Species
}
type Species {
  id: Int!
  name: String!
  favorite: Boolean!
  pokedexNumber: Int!
  stats: Stats!
  sprites: SpeciesSprites!
  moves(first: Int, after: String): SpeciesMoveConnection!
}
type Stats {
  hp: Int!
  attack: Int!
}
type SpeciesSprites {
  front: String!
  back: String!
}
type SpeciesMove {
  learned_at: Int!
  move: Move!
}
type Move {
  name: String!
  power: Int!
}
type SpeciesMoveConnection {
  edges: [SpeciesMoveEdge!]!
  pageInfo: PageInfo!
}
type SpeciesMoveEdge {
  cursor: String
  node: SpeciesMove
}
type PageInfo {
  startCursor: String
  endCursor: String
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
}
`;

const INFO = `query Info($id: Int! = 1) @loading {
	species(id: $id) {
		id
		name
		favorite
		stats {
			hp
			...StatsInfo
		}
		sprites {
			front
		}
		moves(first: 3) @paginate(mode: SinglePage, name: "Paged_fragment_contract_test") {
			edges @loading(count: 2) {
				node {
					learned_at
					move {
						...MoveDisplay
					}
				}
			}
			pageInfo {
				hasNextPage
				hasPreviousPage
			}
		}
		...SpeciesInfo
	}
}
`;
const MOVE_DISPLAY = 'fragment MoveDisplay on Move { name power }\n';
const SPECIES_INFO = 'fragment SpeciesInfo on Species { name pokedexNumber sprites { back } }\n';
const STATS_INFO = 'fragment StatsInfo on Stats { attack }\n';

const VARIABLES = { id: 1 };

/** A payload for the four documents: one edge, one embedded move, one embedded stats object. */
function payload(): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      name: 'Bulbasaur',
      favorite: true,
      pokedexNumber: 1,
      stats: { __typename: 'Stats', hp: 45, attack: 49 },
      sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
      moves: {
        __typename: 'SpeciesMoveConnection',
        edges: [
          {
            __typename: 'SpeciesMoveEdge',
            cursor: '0',
            node: {
              __typename: 'SpeciesMove',
              learned_at: 1,
              move: { __typename: 'Move', name: 'tackle', power: 40 },
            },
          },
        ],
        pageInfo: {
          __typename: 'PageInfo',
          startCursor: '0',
          endCursor: '0',
          hasNextPage: true,
          hasPreviousPage: false,
        },
      },
    },
  };
}

/** The emitted source between one `export type` block and the next. */
function block(source: string, start: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf('export type', from + start.length);
  return source.slice(from, to < 0 ? undefined : to);
}

const open: CompiledFixture[] = [];
let cache: Cache;
let info: IrDocument;
let source: string;

beforeAll(async () => {
  const compiled = await compileFixture(
    {
      'schema.graphql': SCHEMA,
      'src/Info.gql': INFO,
      'src/MoveDisplay.gql': MOVE_DISPLAY,
      'src/SpeciesInfo.gql': SPECIES_INFO,
      'src/StatsInfo.gql': STATS_INFO,
    },
    { include: ['src/**/*.{gql,ts,vue}'] },
  );
  open.push(compiled);
  const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
  if (errors.length > 0) {
    throw new Error(`unexpected compile errors: ${errors.map((entry) => entry.message).join('; ')}`);
  }
  info = compiled.document('Info');
  source = compiled.artifact('Info');

  cache = new Cache({ defaultKeys: ['id'] });
  for (const name of ['MoveDisplay', 'SpeciesInfo', 'StatsInfo']) {
    cache.registerFragment(name, compiled.document(name).selection);
  }
  cache.write({ selection: info.selection, data: payload(), variables: VARIABLES });
});

afterAll(async () => {
  await Promise.all(open.map(async (fixture) => fixture.dispose()));
});

/** A plain-object view; throws when the value is not an object, so a failure names the shape. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  return value;
}

/** The masked read of the whole document, as the Vue layer would receive it. */
function masked(): Record<string, unknown> {
  const result = cache.read<Record<string, unknown>>({
    selection: info.selection,
    variables: VARIABLES,
  });
  return asRecord(result.data);
}

/** `species.moves.edges[0].node.move` of a read result. */
function move(root: Record<string, unknown>): Record<string, unknown> {
  const species = asRecord(root['species']);
  const moves = asRecord(species['moves']);
  const edges = moves['edges'];
  if (!Array.isArray(edges)) {
    throw new Error('expected an edges array');
  }
  const node = asRecord(asRecord(edges[0])['node']);
  return asRecord(node['move']);
}

describe('K1 — fragment references on embedded composites', () => {
  it('K1: the embedded move promises and carries no marker', () => {
    const result = block(source, 'export type Info$result');
    // the addressable spread is still promised...
    expect(result).toContain('SpeciesInfo: FragmentRef;');
    // ...while the embedded `Move`/`Stats` positions promise nothing
    expect(result).not.toContain('MoveDisplay');
    expect(result).not.toContain('StatsInfo');

    const read = masked();
    expect(Object.hasOwn(move(read), ' $fragments')).toBe(false);
  });

  it('K1b: the embedded stats object promises and carries no marker', () => {
    const stats = asRecord(asRecord(masked()['species'])['stats']);
    expect(Object.hasOwn(stats, ' $fragments')).toBe(false);
    // the spread's fields are written into the cache all the same: the unmasked read sees them
    const unmasked = cache.read<Record<string, unknown>>({
      selection: info.selection,
      variables: VARIABLES,
      mask: false,
    });
    const rawStats = asRecord(asRecord(asRecord(unmasked.data)['species'])['stats']);
    expect(rawStats['attack']).toBe(49);
    expect(rawStats['hp']).toBe(45);
  });

  it('the addressable spread on the species record still carries its reference', () => {
    const species = asRecord(masked()['species']);
    const marker = asRecord(species[' $fragments']);
    expect(isFragmentRef(marker['SpeciesInfo'])).toBe(true);
    expect(asRecord(marker['SpeciesInfo'])['parent']).toBe('Species:1');
  });
});

describe('K1c — the frame branch keeps its references', () => {
  it('types and delivers `FragmentRef` for an addressable spread in a frame', () => {
    const result = block(source, 'export type Info$result');
    expect(result).not.toContain('SpeciesInfo: LoadingType');

    const frame = cache.read<Record<string, unknown>>({
      selection: info.selection,
      variables: VARIABLES,
      loading: true,
    });
    const species = asRecord(asRecord(frame.data)['species']);
    const marker = asRecord(species[' $fragments']);
    expect(isFragmentRef(marker['SpeciesInfo'])).toBe(true);
    expect(asRecord(marker['SpeciesInfo'])['parent']).toBe('Species:1');
  });

  it('an embedded composite in a frame carries no marker either', () => {
    const frame = cache.read<Record<string, unknown>>({
      selection: info.selection,
      variables: VARIABLES,
      loading: true,
    });
    const species = asRecord(asRecord(frame.data)['species']);
    const moves = asRecord(species['moves']);
    const list = moves['edges'];
    const element = asRecord(Array.isArray(list) ? list[0] : {});
    const node = asRecord(element['node']);
    // the embedded node is not addressable, so neither it nor the `Move` below it may carry a
    // marker, even though the node's frame object is built (it has placeholders of its own)
    expect(Object.hasOwn(node, ' $fragments')).toBe(false);
    expect(Object.hasOwn(asRecord(node['move']), ' $fragments')).toBe(false);
  });
});

describe('K1d — unmasked reads and `@loading(count: n)` frames', () => {
  it('an unmasked read inlines the spread and carries no marker, as `$unmasked` declares', () => {
    const unmasked = block(source, 'export type Info$unmasked');
    expect(unmasked).not.toContain('$fragments');
    // the embedded spread's fields are inlined into the type at that position
    expect(unmasked).toContain('readonly power: number;');

    const read = cache.read<Record<string, unknown>>({
      selection: info.selection,
      variables: VARIABLES,
      mask: false,
    });
    const rawMove = move(asRecord(read.data));
    expect(rawMove['name']).toBe('tackle');
    expect(rawMove['power']).toBe(40);
    expect(Object.hasOwn(rawMove, ' $fragments')).toBe(false);
    expect(Object.hasOwn(asRecord(asRecord(read.data)['species']), ' $fragments')).toBe(false);
  });

  it('types the `@loading(count: 2)` list elements as frames and delivers frames', () => {
    const frame = block(source, 'export type Info$result');
    // the frame branch types each `edges` element as a frame object, not as a loaded edge (K1d)
    const edges = /readonly edges: ReadonlyArray<\{\s*readonly node: \{[\s\S]*?\} \| null;\s*readonly " \$loadingFrame": true;/;
    expect(edges.test(frame)).toBe(true);

    const read = cache.read<Record<string, unknown>>({
      selection: info.selection,
      variables: VARIABLES,
      loading: true,
    });
    const species = asRecord(asRecord(read.data)['species']);
    const moves = asRecord(species['moves']);
    const list = moves['edges'];
    expect(Array.isArray(list)).toBe(true);
    const elements = Array.isArray(list) ? list : [];
    expect(elements).toHaveLength(2);
    for (const element of elements) {
      expect(isLoaded(element)).toBe(false);
    }
  });
});
