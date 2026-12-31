/**
 * The compiler↔cache contract for the ` $fragments` marker (K1/K1b/K1c/K1d).
 *
 * Each case compiles the review's four documents with `@flamme-graphql/core`, writes a real payload
 * through the runtime `Cache`, and asserts the runtime value against the type the compiler emitted
 * for the same position. The decisions these tests pin:
 *
 * - an embedded composite is stored inline and has no record id, so neither side may promise a
 *   fragment reference there (`move` on the embedded `SpeciesMove`, `stats` on the embedded `Stats`);
 * - a keyed composite **under** an embedded ancestor is still a record, so the reference is promised
 *   and delivered there (`K2`);
 * - a loading frame keeps its references, so a frame stays assignable to a child's `$key` prop and
 *   the frame branch types them `FragmentRef`, never `LoadingType`;
 * - an unmasked read inlines the spread's fields and carries no marker (`$unmasked` declares none);
 * - the elements of an `@loading(count: n)` list are frames, and the generated element type says so.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Cache, isFragmentRef, isLoaded } from '@flamme-graphql/runtime';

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
    throw new Error(
      `unexpected compile errors: ${errors.map((entry) => entry.message).join('; ')}`,
    );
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

/** `moves.edges[0]` of a read result. */
function connectionEdge(root: Record<string, unknown>): Record<string, unknown> {
  const moves = asRecord(root['moves']);
  const edges = moves['edges'];
  if (!Array.isArray(edges)) {
    throw new Error('expected an edges array');
  }
  return asRecord(edges[0]);
}

/** The record id a `{ parent, variables }` reference names; throws when the shape is not one. */
function parentOf(reference: Record<string, unknown>): string {
  const parent = reference['parent'];
  if (typeof parent !== 'string') {
    throw new Error(`expected a record id, received ${typeof parent}`);
  }
  return parent;
}

describe('K1 — fragment references on embedded composites', () => {
  it('K1: the embedded move promises and carries no marker', () => {
    const result = block(source, 'export type Info$result');
    expect(result).toContain('SpeciesInfo: FragmentRef;');
    expect(result).not.toContain('MoveDisplay');
    expect(result).not.toContain('StatsInfo');

    const read = masked();
    expect(Object.hasOwn(move(read), ' $fragments')).toBe(false);
  });

  it('K1b: the embedded stats object promises and carries no marker', () => {
    const stats = asRecord(asRecord(masked()['species'])['stats']);
    expect(Object.hasOwn(stats, ' $fragments')).toBe(false);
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
    expect(Object.hasOwn(node, ' $fragments')).toBe(false);
    expect(Object.hasOwn(asRecord(node['move']), ' $fragments')).toBe(false);
  });
});

describe('K1d — unmasked reads and `@loading(count: n)` frames', () => {
  it('an unmasked read inlines the spread and carries no marker, as `$unmasked` declares', () => {
    const unmasked = block(source, 'export type Info$unmasked');
    expect(unmasked).not.toContain('$fragments');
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
    const edges =
      /readonly edges: ReadonlyArray<\{\s*readonly node: \{[\s\S]*?\} \| null;\s*readonly " \$loadingFrame": true;/;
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

/**
 * K2: a **keyed** `node` on an embedded edge. The edge has no record of its own, so a spread on
 * `node` is only usable if the compiler promises the reference and the cache delivers it, with the
 * node's own record as `parent`.
 */
const CONNECTION_SCHEMA = `type Query {
  moves(first: Int, after: String): MoveConnection!
}
type MoveConnection {
  edges: [MoveEdge!]!
  pageInfo: PageInfo!
}
type MoveEdge {
  cursor: String
  node: Move!
}
type Move {
  id: ID!
  name: String!
  power: Int!
}
type PageInfo {
  startCursor: String
  endCursor: String
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
}
`;

const CONNECTION = `query Conn {
  moves {
    edges {
      cursor
      node {
        ...MoveDisplay
      }
    }
  }
}
`;

const CONNECTION_INFO = 'fragment ConnectionInfo on MoveConnection { pageInfo { hasNextPage } }\n';

/** The same connection under a loading cascade, so the node is read as a frame (§7.1). */
const LOADING = `query Loading @loading {
  moves {
    edges @loading(count: 2) {
      node {
        ...MoveDisplay
      }
    }
  }
}
`;

/** The connection itself is a record here: `@paginate` forces one whatever its type is (§6.3). */
const PAGED = `query Paged @loading {
  moves(first: 1) @paginate(mode: SinglePage, name: "Paged") {
    ...ConnectionInfo
    edges {
      node {
        id
      }
    }
  }
}
`;

const CONNECTION_PAYLOAD = {
  moves: {
    __typename: 'MoveConnection',
    edges: [
      {
        __typename: 'MoveEdge',
        cursor: '0',
        node: { __typename: 'Move', id: '1', name: 'tackle', power: 40 },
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
};

describe('K2 — a keyed composite under an embedded ancestor', () => {
  let compiled: CompiledFixture;
  let connCache: Cache;
  let document: IrDocument;
  let artifact: string;

  beforeAll(async () => {
    compiled = await compileFixture(
      {
        'schema.graphql': CONNECTION_SCHEMA,
        'src/Conn.gql': CONNECTION,
        'src/Paged.gql': PAGED,
        'src/Loading.gql': LOADING,
        'src/MoveDisplay.gql': MOVE_DISPLAY,
        'src/ConnectionInfo.gql': CONNECTION_INFO,
      },
      { include: ['src/**/*.{gql,ts,vue}'] },
    );
    const errors = compiled.diagnostics.filter((entry) => entry.severity === 'error');
    if (errors.length > 0) {
      throw new Error(
        `unexpected compile errors: ${errors.map((entry) => entry.message).join('; ')}`,
      );
    }
    document = compiled.document('Conn');
    artifact = compiled.artifact('Conn');
    connCache = new Cache({ keys: { Move: ['id'] }, defaultKeys: ['id'] });
    connCache.registerFragment('MoveDisplay', compiled.document('MoveDisplay').selection);
    connCache.write({ selection: document.selection, data: CONNECTION_PAYLOAD, variables: {} });
  });

  afterAll(async () => {
    await compiled.dispose();
  });

  it('types the node as a record with its spread reference', () => {
    const result = block(artifact, 'export type Conn$result');
    expect(result).toContain('MoveDisplay: FragmentRef;');
    expect(result).toMatch(
      /readonly node: \{\s*readonly id: string;\s*readonly " \$fragments": \{\s*MoveDisplay: FragmentRef;/,
    );
    expect(result).not.toMatch(/readonly cursor: string \| null;\s*readonly " \$fragments"/);
  });

  it('delivers the reference and the fragment fields through a real cache write', () => {
    const read = connCache.read<Record<string, unknown>>({
      selection: document.selection,
      variables: {},
    });
    const edge = connectionEdge(asRecord(read.data));
    expect(Object.hasOwn(edge, ' $fragments')).toBe(false);
    const node = asRecord(edge['node']);
    expect(node['id']).toBe('1');
    expect(node['name']).toBeUndefined();

    const marker = asRecord(node[' $fragments']);
    expect(isFragmentRef(marker['MoveDisplay'])).toBe(true);
    const reference = asRecord(marker['MoveDisplay']);
    expect(reference['parent']).toBe('Move:1');

    const child = connCache.read<Record<string, unknown>>({
      selection: compiled.document('MoveDisplay').selection,
      parent: parentOf(reference),
      variables: {},
    });
    expect(child.data?.['name']).toBe('tackle');
    expect(child.data?.['power']).toBe(40);
  });

  it('keeps the inlined link across a serialize/hydrate round trip', () => {
    const restored = new Cache({ keys: { Move: ['id'] }, defaultKeys: ['id'] });
    restored.hydrate(connCache.serialize());
    const read = restored.read<Record<string, unknown>>({
      selection: document.selection,
      variables: {},
    });
    const node = asRecord(connectionEdge(asRecord(read.data))['node']);
    const marker = asRecord(node[' $fragments']);
    expect(asRecord(marker['MoveDisplay'])['parent']).toBe('Move:1');
    expect(restored.storage.get('Move:1', 'power')).toBe(40);
  });

  it('an unmasked read still inlines the spread at the node', () => {
    const read = connCache.read<Record<string, unknown>>({
      selection: document.selection,
      variables: {},
      mask: false,
    });
    const node = asRecord(connectionEdge(asRecord(read.data))['node']);
    expect(node['name']).toBe('tackle');
    expect(node['power']).toBe(40);
    expect(Object.hasOwn(node, ' $fragments')).toBe(false);
  });

  it('promises and delivers the reference in a loading frame too', () => {
    const loading = compiled.document('Loading');
    expect(block(compiled.artifact('Loading'), 'export type Loading$result')).toContain(
      'MoveDisplay: FragmentRef;',
    );

    const frame = connCache.read<Record<string, unknown>>({
      selection: loading.selection,
      variables: {},
      loading: true,
    });
    const node = asRecord(connectionEdge(asRecord(frame.data))['node']);
    const marker = asRecord(node[' $fragments']);
    expect(isFragmentRef(marker['MoveDisplay'])).toBe(true);
  });

  it('a spread on a `@paginate` connection is promised and delivered', () => {
    const paged = compiled.document('Paged');
    expect(block(compiled.artifact('Paged'), 'export type Paged$result')).toContain(
      'ConnectionInfo: FragmentRef;',
    );

    const pagedCache = new Cache({ defaultKeys: ['id'] });
    pagedCache.registerFragment('ConnectionInfo', compiled.document('ConnectionInfo').selection);
    pagedCache.write({ selection: paged.selection, data: CONNECTION_PAYLOAD, variables: {} });
    const read = pagedCache.read<Record<string, unknown>>({
      selection: paged.selection,
      variables: {},
    });
    const marker = asRecord(asRecord(read.data?.['moves'])[' $fragments']);
    const parent = parentOf(asRecord(marker['ConnectionInfo']));
    expect(parent).toMatch(/^MoveConnection:_ROOT_:moves\(/);
    expect(pagedCache.storage.hasRecord(parent)).toBe(true);

    const cold = new Cache({ defaultKeys: ['id'] });
    const frame = cold.read<Record<string, unknown>>({
      selection: paged.selection,
      variables: {},
      loading: true,
    });
    const frameMarker = asRecord(asRecord(frame.data?.['moves'])[' $fragments']);
    expect(isFragmentRef(frameMarker['ConnectionInfo'])).toBe(true);
  });
});

describe('FLM-287 — concrete-subtype fragment spreads directly under interfaces', () => {
  const INTERFACE_SCHEMA = `interface ProjectLike {
  name: String!
}
type GlobalProject implements ProjectLike {
  id: ID!
  name: String!
  projectRoot: String!
}
type LocalProject implements ProjectLike {
  id: ID!
  name: String!
  localPath: String!
}
interface KeyedNode {
  id: ID!
}
type Article implements KeyedNode {
  id: ID!
  title: String!
}
type Video implements KeyedNode {
  id: ID!
  duration: Int!
}
type Query {
  projects: [ProjectLike!]!
  nodes: [KeyedNode!]!
}
`;

  let compiled: CompiledFixture;

  beforeAll(async () => {
    compiled = await compileFixture(
      {
        'schema.graphql': INTERFACE_SCHEMA,
        'src/GlobalProjectCard.gql':
          'fragment GlobalProjectCard on GlobalProject { id projectRoot }\n',
        'src/ArticleCard.gql': 'fragment ArticleCard on Article { title }\n',
        'src/Dashboard.gql': `query Dashboard {
  projects {
    __typename
    ...GlobalProjectCard
  }
  nodes {
    __typename
    ...ArticleCard
  }
}
`,
      },
      { schemaPath: './schema.graphql', include: ['src/**/*.gql'], fragmentOwnership: 'off' },
    );
  });

  afterAll(async () => {
    await compiled.dispose();
  });

  it('attaches fragment refs only to matching concrete implementors on unkeyed and keyed interfaces', () => {
    const dashboard = compiled.document('Dashboard');
    const localCache = new Cache({ defaultKeys: ['id'] });
    localCache.registerFragment(
      'GlobalProjectCard',
      compiled.document('GlobalProjectCard').selection,
    );
    localCache.registerFragment('ArticleCard', compiled.document('ArticleCard').selection);

    localCache.write({
      selection: dashboard.selection,
      variables: {},
      data: {
        projects: [
          { __typename: 'GlobalProject', id: 'gp-1', projectRoot: '/global' },
          { __typename: 'LocalProject', id: 'lp-1' },
        ],
        nodes: [
          { __typename: 'Article', id: 'a-1', title: 'Hello' },
          { __typename: 'Video', id: 'v-1' },
        ],
      },
    });

    const read = localCache.read<Record<string, unknown>>({
      selection: dashboard.selection,
      variables: {},
    });
    const rawProjects = read.data?.['projects'];
    expect(Array.isArray(rawProjects)).toBe(true);
    const projects = Array.isArray(rawProjects) ? rawProjects.map(asRecord) : [];
    expect(projects).toHaveLength(2);
    expect(projects[0]?.['__typename']).toBe('GlobalProject');
    const gpFragments = asRecord(projects[0]?.[' $fragments']);
    expect(isFragmentRef(gpFragments['GlobalProjectCard'])).toBe(true);
    expect(Object.hasOwn(projects[1] ?? {}, ' $fragments')).toBe(false);

    const cardRead = localCache.read<Record<string, unknown>>({
      selection: compiled.document('GlobalProjectCard').selection,
      parent: parentOf(asRecord(gpFragments['GlobalProjectCard'])),
      variables: {},
    });
    expect(cardRead.data?.['projectRoot']).toBe('/global');

    const rawNodes = read.data?.['nodes'];
    expect(Array.isArray(rawNodes)).toBe(true);
    const nodes = Array.isArray(rawNodes) ? rawNodes.map(asRecord) : [];
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.['__typename']).toBe('Article');
    const articleFragments = asRecord(nodes[0]?.[' $fragments']);
    expect(isFragmentRef(articleFragments['ArticleCard'])).toBe(true);
    expect(Object.hasOwn(nodes[1] ?? {}, ' $fragments')).toBe(false);

    const resultType = block(compiled.artifact('Dashboard'), 'export type Dashboard$result');
    expect(resultType).toContain('readonly __typename: "GlobalProject";');
    expect(resultType).toContain('GlobalProjectCard: FragmentRef;');
    expect(resultType).toContain('readonly __typename: "Article";');
    expect(resultType).toContain('ArticleCard: FragmentRef;');
  });
});
