/**
 * TDD spec for the vendored Pokédex fixture API (Houdini `intro`, branch
 * `react-final`). Every expectation below is copied from the example's own
 * resolvers/schema, not invented: see `research/pokedex-example-spec.md`
 * sections C and D.
 */
import {
  buildSchema,
  graphql,
  isEnumType,
  isObjectType,
  parse,
  subscribe,
  validate,
  validateSchema,
  visit,
  type DocumentNode,
  type GraphQLObjectType,
  type GraphQLSchema,
} from 'graphql';
import { describe, expect, it } from 'vitest';

import { newestGeneration } from '../../shared/learnset.js';
import { createContext } from '../context.js';
import { dataset } from '../dataset.js';
import * as fixtureApi from '../index.js';
import { createSchema, loadTypeDefs } from '../schema.js';

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** Reads a nested path out of a GraphQL JSON response, failing loudly. */
function at(value: unknown, ...keys: (string | number)[]): unknown {
  let current = value;
  const path: (string | number)[] = [];
  for (const key of keys) {
    path.push(key);
    if (!isJsonObject(current)) {
      throw new Error(`Expected an object at ${path.join('.')}`);
    }
    current = current[String(key)];
  }
  return current;
}

function object(value: unknown, path: string): JsonObject {
  if (!isJsonObject(value)) {
    throw new Error(`Expected an object at ${path}`);
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected a string at ${path}`);
  }
  return value;
}

function count(value: unknown, path: string): number {
  if (typeof value !== 'number') {
    throw new Error(`Expected a number at ${path}`);
  }
  return value;
}

function rows(value: unknown, path: string): unknown[] {
  if (!isUnknownArray(value)) {
    throw new Error(`Expected an array at ${path}`);
  }
  return value;
}

const BASE_STAT_KEYS = [
  'hp',
  'attack',
  'defense',
  'special-attack',
  'special-defense',
  'speed',
];

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

function speciesRecord(id: number) {
  const record = dataset.species[id - 1];
  if (record === undefined) {
    throw new Error(`Species ${id} is missing from the dataset`);
  }
  return record;
}

/**
 * The learnset the API serves when no generation is asked for: the newest generation the species
 * appears in (`shared/learnset.ts`), which is the same rule the app applies to the learnset it holds.
 */
function defaultMoves(id: number) {
  const record = speciesRecord(id);
  const generation = newestGeneration(record.moves);
  return record.moves.filter((move) => move.generation === generation);
}

function moveReference(id: number, index: number) {
  const move = defaultMoves(id)[index];
  if (move === undefined) {
    throw new Error(`Species ${id} has no move at index ${index} in its newest generation`);
  }
  return move;
}

function moveDefinition(key: string) {
  const move = dataset.moves[key];
  if (move === undefined) {
    throw new Error(`Move ${key} is missing from the dataset`);
  }
  return move;
}

const SPECIES_QUERY = /* GraphQL */ `
  query Species($id: Int!, $delay: Int) {
    species(id: $id, delay: $delay) {
      id
      pokedexNumber
      name
      flavor_text
      favorite
      types
      base_stats
      sprites {
        front
        back
      }
      evolution_chain {
        id
        name
        pokedexNumber
      }
      moves(first: 1) {
        edges {
          cursor
          node {
            learned_at
            method
            move {
              name
              power
              accuracy
              pp
              type
            }
          }
        }
        pageInfo {
          hasNextPage
          hasPreviousPage
          startCursor
          endCursor
        }
        totalCount
      }
    }
  }
`;

const MOVES_QUERY = /* GraphQL */ `
  query Moves($id: Int!, $first: Int, $after: String, $generation: Int) {
    species(id: $id) {
      moves(first: $first, after: $after, generation: $generation) {
        edges {
          cursor
          node {
            learned_at
            method
            generation
            move {
              name
            }
          }
        }
        pageInfo {
          hasNextPage
          hasPreviousPage
          startCursor
          endCursor
        }
        totalCount
      }
    }
  }
`;

const POKEMON_QUERY = /* GraphQL */ `
  query Pokemon($first: Int, $after: String) {
    pokemon(first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          name
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      totalCount
    }
  }
`;

const TOGGLE_FAVORITE_MUTATION = /* GraphQL */ `
  mutation ToggleFavorite($id: Int!) {
    toggleFavorite(id: $id) {
      species {
        id
        favorite
      }
    }
  }
`;

/** Executes and fails loudly on errors, so the happy-path assertions stay readable. */
async function executeOk(
  schema: GraphQLSchema,
  source: string,
  variableValues?: Record<string, unknown>,
): Promise<JsonObject> {
  const result = await graphql({ schema, source, variableValues });
  const errors = result.errors ?? [];
  if (errors.length > 0) {
    throw new Error(`Unexpected GraphQL errors: ${errors.map((error) => error.message).join('; ')}`);
  }
  const data = result.data;
  if (data === undefined || data === null) {
    throw new Error('GraphQL response contained no data');
  }
  return object(data, 'data');
}

function objectType(schema: GraphQLSchema, name: string): GraphQLObjectType {
  const type = schema.getType(name);
  if (!isObjectType(type)) {
    throw new Error(`Expected object type ${name} in the schema`);
  }
  return type;
}

/** `Type!` style rendering of one field, failing when the field is absent. */
function fieldType(type: GraphQLObjectType, fieldName: string): string {
  const field = type.getFields()[fieldName];
  if (field === undefined) {
    throw new Error(`Missing field ${type.name}.${fieldName}`);
  }
  return String(field.type);
}

function fieldArgs(type: GraphQLObjectType, fieldName: string): string[] {
  const field = type.getFields()[fieldName];
  if (field === undefined) {
    throw new Error(`Missing field ${type.name}.${fieldName}`);
  }
  return field.args.map((arg) => `${arg.name}: ${String(arg.type)}`);
}

/** Houdini strips its client-only directives before sending; do the same to validate. */
const CLIENT_DIRECTIVES = new Set(['loading', 'paginate', 'list']);

function stripClientDirectives(document: DocumentNode): DocumentNode {
  return visit(document, {
    Directive(node) {
      return CLIENT_DIRECTIVES.has(node.name.value) ? null : undefined;
    },
  });
}

const EXAMPLE_DOCUMENTS = /* GraphQL */ `
  fragment SpriteInfo on Species @loading {
    name
    sprites {
      front
    }
  }

  fragment SpeciesPreview on Species @loading {
    name
    id
    pokedexNumber
    ...SpriteInfo
  }

  fragment MoveDisplay on SpeciesMove @loading {
    learned_at
    method
    move {
      name
      accuracy
      power
      pp
      type
    }
  }

  fragment FavoritePreview on Species @loading {
    id
    pokedexNumber
    name
    sprites {
      front
    }
  }

  fragment FavoriteSpecies_toggle on Species @loading {
    id
    favorite
    pokedexNumber
    name
    sprites {
      front
    }
  }

  query Info($id: Int! = 1) @loading {
    species(id: $id, delay: 500) {
      id
      pokedexNumber
      name
      flavor_text
      favorite
      ...SpriteInfo
      evolution_chain @loading(count: 3) {
        id
        ...SpeciesPreview
      }
      moves(first: 1) @paginate(mode: SinglePage) {
        edges @loading(count: 1) {
          node @loading {
            ...MoveDisplay
          }
        }
        pageInfo {
          hasNextPage
          hasPreviousPage
          startCursor
          endCursor
        }
      }
    }
  }

  query Favorites @loading {
    favorites @list(name: "FavoriteSpecies") {
      id
      ...FavoritePreview
    }
  }

  mutation ToggleFavorite($id: Int!) {
    toggleFavorite(id: $id) {
      species {
        id
        favorite
        ...FavoriteSpecies_toggle
      }
    }
  }
`;

describe('schema document', () => {
  it('is a valid GraphQL schema', () => {
    const schema = buildSchema(loadTypeDefs());
    expect(validateSchema(schema)).toEqual([]);
  });

  it('declares the example types with exact nullability and arguments', () => {
    const schema = createSchema(createContext());
    const query = objectType(schema, 'Query');
    const species = objectType(schema, 'Species');
    const sprites = objectType(schema, 'SpeciesSprites');
    const speciesMove = objectType(schema, 'SpeciesMove');
    const move = objectType(schema, 'Move');
    const speciesConnection = objectType(schema, 'SpeciesConnection');
    const speciesEdge = objectType(schema, 'SpeciesEdge');
    const moveConnection = objectType(schema, 'SpeciesMoveConnection');
    const moveEdge = objectType(schema, 'SpeciesMoveEdge');
    const pageInfo = objectType(schema, 'PageInfo');
    const mutation = objectType(schema, 'Mutation');
    const subscription = objectType(schema, 'Subscription');

    expect(fieldType(query, 'species')).toBe('Species');
    expect(fieldType(query, 'pokemon')).toBe('SpeciesConnection!');
    expect(fieldType(query, 'favorites')).toBe('[Species!]!');
    expect(fieldType(query, 'speciesList')).toBe('[Species!]!');
    expect(fieldType(query, 'speciesListCount')).toBe('Int!');
    expect(fieldType(query, 'types')).toBe('[Type!]!');
    expect(fieldType(query, 'speciesCount')).toBe('Int!');
    expect(fieldType(mutation, 'toggleFavorite')).toBe('ToggleFavoriteOutput');
    expect(fieldType(subscription, 'speciesFavoriteToggled')).toBe('SpeciesFavoriteToggledOutput!');

    expect(fieldType(species, 'id')).toBe('Int!');
    expect(fieldType(species, 'pokedexNumber')).toBe('Int!');
    expect(fieldType(species, 'name')).toBe('String!');
    expect(fieldType(species, 'flavor_text')).toBe('String!');
    expect(fieldType(species, 'base_stats')).toBe('Map!');
    expect(fieldType(species, 'favorite')).toBe('Boolean!');
    expect(fieldType(species, 'evolution_chain')).toBe('[Species!]!');
    expect(fieldType(species, 'moves')).toBe('SpeciesMoveConnection!');
    expect(fieldType(species, 'types')).toBe('[Type!]!');
    expect(fieldType(species, 'sprites')).toBe('SpeciesSprites!');
    expect(fieldType(species, 'height')).toBe('Int!');
    expect(fieldType(species, 'weight')).toBe('Int!');
    expect(fieldType(species, 'generation')).toBe('Int!');

    expect(fieldType(sprites, 'front')).toBe('String!');
    expect(fieldType(sprites, 'back')).toBe('String!');
    expect(fieldType(speciesMove, 'learned_at')).toBe('Int!');
    expect(fieldType(speciesMove, 'method')).toBe('String!');
    expect(fieldType(speciesMove, 'generation')).toBe('Int!');
    expect(fieldType(speciesMove, 'move')).toBe('Move!');
    expect(fieldType(move, 'name')).toBe('String!');
    expect(fieldType(move, 'power')).toBe('Int');
    expect(fieldType(move, 'accuracy')).toBe('Int');
    expect(fieldType(move, 'pp')).toBe('Int!');
    expect(fieldType(move, 'type')).toBe('Type');
    expect(fieldType(speciesConnection, 'edges')).toBe('[SpeciesEdge!]!');
    expect(fieldType(speciesConnection, 'pageInfo')).toBe('PageInfo!');
    expect(fieldType(speciesConnection, 'totalCount')).toBe('Int!');
    expect(fieldType(speciesEdge, 'cursor')).toBe('String');
    expect(fieldType(speciesEdge, 'node')).toBe('Species');
    expect(fieldType(moveConnection, 'edges')).toBe('[SpeciesMoveEdge!]!');
    expect(fieldType(moveConnection, 'pageInfo')).toBe('PageInfo!');
    expect(fieldType(moveConnection, 'totalCount')).toBe('Int!');
    expect(fieldType(moveEdge, 'cursor')).toBe('String');
    expect(fieldType(moveEdge, 'node')).toBe('SpeciesMove');
    expect(fieldType(pageInfo, 'endCursor')).toBe('String');
    expect(fieldType(pageInfo, 'hasNextPage')).toBe('Boolean!');
    expect(fieldType(pageInfo, 'hasPreviousPage')).toBe('Boolean!');
    expect(fieldType(pageInfo, 'startCursor')).toBe('String');

    expect(fieldArgs(query, 'species')).toEqual(['id: Int!', 'delay: Int']);
    expect(fieldArgs(query, 'pokemon')).toEqual(['first: Int', 'after: String']);
    expect(fieldArgs(query, 'favorites')).toEqual([]);
    expect(fieldArgs(query, 'speciesList')).toEqual([
      'search: String',
      'type: Type',
      'generation: Int',
      'limit: Int',
      'offset: Int',
    ]);
    expect(fieldArgs(query, 'speciesListCount')).toEqual([
      'search: String',
      'type: Type',
      'generation: Int',
    ]);
    expect(fieldArgs(query, 'types')).toEqual([]);
    expect(fieldArgs(query, 'speciesCount')).toEqual([]);
    expect(fieldArgs(species, 'moves')).toEqual([
      'first: Int',
      'after: String',
      'last: Int',
      'before: String',
      'generation: Int',
    ]);
    expect(fieldArgs(mutation, 'toggleFavorite')).toEqual(['id: Int!']);

    const typeEnum = schema.getType('Type');
    if (!isEnumType(typeEnum)) {
      throw new Error('Expected enum type Type in the schema');
    }
    expect(typeEnum.getValues().map((value) => value.name)).toEqual([
      'Grass',
      'Poison',
      'Fire',
      'Flying',
      'Water',
      'Bug',
      'Normal',
      'Electric',
      'Ground',
      'Fairy',
      'Fighting',
      'Psychic',
      'Rock',
      'Steel',
      'Ice',
      'Ghost',
      'Dragon',
      'Dark',
    ]);
  });

  it('validates every document the example ships', () => {
    const schema = createSchema(createContext());
    const errors = validate(schema, stripClientDirectives(parse(EXAMPLE_DOCUMENTS)));
    expect(errors.map((error) => error.message)).toEqual([]);
  });
});

describe('pokemon dataset', () => {
  it('serves all 1025 generated species through the connection', async () => {
    const schema = createSchema(createContext());
    const data = await executeOk(schema, POKEMON_QUERY, { first: 1025 });
    const edges = rows(at(data, 'pokemon', 'edges'), 'pokemon.edges');

    expect(count(at(data, 'pokemon', 'totalCount'), 'pokemon.totalCount')).toBe(1025);
    expect(edges).toHaveLength(1025);
    expect(at(edges[150], 'node')).toMatchObject({ id: 151, name: 'Mew' });
    // Gen 9's last species is the end of the dex, not Mew.
    expect(at(edges[1024], 'node')).toMatchObject({ id: 1025, name: 'Pecharunt' });
    expect(at(data, 'pokemon', 'pageInfo', 'hasNextPage')).toBe(false);
  });
});

describe('species query', () => {
  it('returns bulbasaur with sprites, evolution chain and a move page', async () => {
    const schema = createSchema(createContext());
    const record = speciesRecord(1);
    const data = await executeOk(schema, SPECIES_QUERY, { id: 1 });
    const species = at(data, 'species');

    expect(species).toMatchObject({
      id: 1,
      pokedexNumber: 1,
      // The resolver capitalises the stored dataset value (`bulbasaur`).
      name: 'Bulbasaur',
      favorite: false,
      types: record.types.map(capitalize),
    });
    expect(text(at(species, 'name'), 'species.name').toLowerCase()).toBe('bulbasaur');
    expect(text(at(species, 'flavor_text'), 'species.flavor_text')).toBe(record.flavor_text);
    expect(text(at(species, 'sprites', 'front'), 'species.sprites.front')).toBe(
      record.sprites.front,
    );
    expect(text(at(species, 'sprites', 'back'), 'species.sprites.back')).toBe(record.sprites.back);
    expect(Object.keys(object(at(species, 'base_stats'), 'species.base_stats'))).toEqual(
      BASE_STAT_KEYS,
    );

    const chain = rows(at(species, 'evolution_chain'), 'species.evolution_chain');
    expect(chain.map((entry) => at(entry, 'id'))).toEqual(record.evo_chain);
    expect(chain.map((entry) => at(entry, 'name'))).toEqual(
      record.evo_chain.map((id) => speciesRecord(id).display_name),
    );

    const moves = at(species, 'moves');
    const edges = rows(at(moves, 'edges'), 'species.moves.edges');
    expect(edges).toHaveLength(1);
    expect(count(at(moves, 'totalCount'), 'species.moves.totalCount')).toBe(
      defaultMoves(1).length,
    );
    const firstReference = moveReference(1, 0);
    const firstDefinition = moveDefinition(firstReference.name);
    const node = at(edges[0], 'node');
    expect(at(node, 'learned_at')).toBe(firstReference.learned_at);
    expect(at(node, 'method')).toBe(firstReference.method);
    expect(at(node, 'move')).toEqual({
      name: firstDefinition.name,
      power: firstDefinition.power,
      accuracy: firstDefinition.accuracy,
      pp: firstDefinition.pp,
      type: capitalize(firstDefinition.type),
    });
    expect(at(moves, 'pageInfo', 'hasNextPage')).toBe(true);
    expect(at(moves, 'pageInfo', 'hasPreviousPage')).toBe(false);
  });

  it('reports the example error message for an out-of-range id', async () => {
    const schema = createSchema(createContext());
    const result = await graphql({
      schema,
      source: 'query { species(id: 1026) { id } }',
    });

    expect(result.data?.['species'] ?? null).toBeNull();
    expect(result.errors?.map((error) => error.message)).toEqual(['No Pokémon found with id 1026']);
  });

  it('defaults favorite to false', async () => {
    const schema = createSchema(createContext());
    const data = await executeOk(schema, 'query { species(id: 1) { favorite } }');
    expect(at(data, 'species', 'favorite')).toBe(false);
  });

  it('delays the response by the delay argument in milliseconds', async () => {
    const schema = createSchema(createContext());
    const started = performance.now();
    await executeOk(schema, 'query { species(id: 1, delay: 50) { id } }');
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(2000);
  });
});

describe('moves connection', () => {
  it('paginates with graphql-relay cursor semantics', async () => {
    const schema = createSchema(createContext());

    const first = await executeOk(schema, MOVES_QUERY, { id: 1, first: 1 });
    const firstMoves = at(first, 'species', 'moves');
    const firstEdges = rows(at(firstMoves, 'edges'), 'moves.edges');
    expect(firstEdges).toHaveLength(1);
    expect(at(firstEdges[0], 'node', 'move', 'name')).toBe(
      moveDefinition(moveReference(1, 0).name).name,
    );
    expect(at(firstMoves, 'pageInfo', 'hasNextPage')).toBe(true);
    expect(at(firstMoves, 'pageInfo', 'hasPreviousPage')).toBe(false);
    expect(at(firstMoves, 'pageInfo', 'startCursor')).toBe(
      at(firstMoves, 'pageInfo', 'endCursor'),
    );
    const cursor = text(at(firstMoves, 'pageInfo', 'endCursor'), 'moves.pageInfo.endCursor');

    const second = await executeOk(schema, MOVES_QUERY, { id: 1, first: 1, after: cursor });
    const secondMoves = at(second, 'species', 'moves');
    const secondEdges = rows(at(secondMoves, 'edges'), 'moves.edges');
    expect(secondEdges).toHaveLength(1);
    expect(at(secondEdges[0], 'node', 'move', 'name')).toBe(
      moveDefinition(moveReference(1, 1).name).name,
    );
    expect(at(secondEdges[0], 'cursor')).not.toBe(cursor);
    expect(at(secondMoves, 'pageInfo', 'hasPreviousPage')).toBe(true);
    expect(at(secondMoves, 'pageInfo', 'hasNextPage')).toBe(true);

    const last = await executeOk(schema, MOVES_QUERY, { id: 1, first: 100 });
    const lastMoves = at(last, 'species', 'moves');
    expect(rows(at(lastMoves, 'edges'), 'moves.edges')).toHaveLength(defaultMoves(1).length);
    expect(at(lastMoves, 'pageInfo', 'hasNextPage')).toBe(false);
    expect(at(lastMoves, 'pageInfo', 'hasPreviousPage')).toBe(false);
  });
});

/**
 * The learnset is **partitioned by generation**, not unioned: `moves(generation:)` serves one game's
 * list, and the default is the newest generation the species appears in.
 */
describe('learnset generations', () => {
  it('defaults to the newest generation the species appears in', async () => {
    const schema = createSchema(createContext());

    const bulbasaur = await executeOk(schema, MOVES_QUERY, { id: 1, first: 500 });
    const bulbasaurMoves = at(bulbasaur, 'species', 'moves');
    const bulbasaurEdges = rows(at(bulbasaurMoves, 'edges'), 'moves.edges');
    // 48 moves in Scarlet/Violet, not the 86 the nine generations union to.
    expect(bulbasaurEdges).toHaveLength(48);
    expect(bulbasaurEdges.every((edge) => at(edge, 'node', 'generation') === 9)).toBe(true);
    expect(bulbasaurEdges.map((edge) => at(edge, 'node', 'move', 'name'))).toEqual(
      defaultMoves(1).map((move) => moveDefinition(move.name).name),
    );

    // 248 of the 1025 species have no Gen 9 learnset: Caterpie's newest is Gen 8 (4 moves), and an
    // empty move panel would be the wrong answer for them.
    const caterpie = await executeOk(schema, MOVES_QUERY, { id: 10, first: 500 });
    const caterpieEdges = rows(at(caterpie, 'species', 'moves', 'edges'), 'moves.edges');
    expect(caterpieEdges).toHaveLength(4);
    expect(caterpieEdges.every((edge) => at(edge, 'node', 'generation') === 8)).toBe(true);
  });

  it('serves one generation at a time, and the union is not one of them', async () => {
    const schema = createSchema(createContext());

    const first = await executeOk(schema, MOVES_QUERY, { id: 1, first: 500, generation: 1 });
    const firstEdges = rows(at(first, 'species', 'moves', 'edges'), 'moves.edges');
    const ninth = await executeOk(schema, MOVES_QUERY, { id: 1, first: 500, generation: 9 });
    const ninthEdges = rows(at(ninth, 'species', 'moves', 'edges'), 'moves.edges');

    expect(firstEdges).toHaveLength(23);
    expect(ninthEdges).toHaveLength(48);
    expect(firstEdges.every((edge) => at(edge, 'node', 'generation') === 1)).toBe(true);
    expect(ninthEdges.every((edge) => at(edge, 'node', 'generation') === 9)).toBe(true);

    const firstNames = firstEdges.map((edge) => at(edge, 'node', 'move', 'name'));
    const ninthNames = ninthEdges.map((edge) => at(edge, 'node', 'move', 'name'));
    expect(firstNames).not.toEqual(ninthNames);
    // The union of all nine generations is 86 moves: bigger than either list, and exactly what the
    // fixture used to answer with for every request.
    expect(new Set([...firstNames, ...ninthNames]).size).toBeLessThan(86);
    expect(speciesRecord(1).moves.length).toBe(463);
    expect(new Set(speciesRecord(1).moves.map((move) => move.name)).size).toBe(86);
  });

  it('serves every generation at once for the "all generations" value', async () => {
    const schema = createSchema(createContext());

    // `generation: 0` is what the app's own document sends: one read of every partition, which the
    // species screen then filters with the generation chips, so a chip press costs no request.
    const result = await executeOk(schema, MOVES_QUERY, { id: 1, first: 500, generation: 0 });
    const moves = at(result, 'species', 'moves');
    const edges = rows(at(moves, 'edges'), 'moves.edges');

    expect(edges).toHaveLength(speciesRecord(1).moves.length);
    expect(edges).toHaveLength(463);
    expect(count(at(moves, 'totalCount'), 'moves.totalCount')).toBe(463);
    // Oldest generation first, the order the fixture stores the references in.
    expect(at(edges[0], 'node', 'generation')).toBe(1);
    expect(at(edges.at(-1), 'node', 'generation')).toBe(9);
  });

  it('answers an empty connection for a generation the species is not in', async () => {
    const schema = createSchema(createContext());

    // Mewtwo is in every generation; a Gen 9 species has no Red/Blue learnset.
    const result = await executeOk(schema, MOVES_QUERY, { id: 906, first: 500, generation: 1 });
    const moves = at(result, 'species', 'moves');

    expect(rows(at(moves, 'edges'), 'moves.edges')).toHaveLength(0);
    expect(count(at(moves, 'totalCount'), 'moves.totalCount')).toBe(0);
    expect(at(moves, 'pageInfo', 'hasNextPage')).toBe(false);
    expect(at(moves, 'pageInfo', 'hasPreviousPage')).toBe(false);
  });
});

describe('pokemon connection', () => {
  it('pages even though no document uses it', async () => {
    const schema = createSchema(createContext());

    const first = await executeOk(schema, POKEMON_QUERY, { first: 2 });
    const firstEdges = rows(at(first, 'pokemon', 'edges'), 'pokemon.edges');
    expect(firstEdges.map((edge) => at(edge, 'node', 'id'))).toEqual([1, 2]);
    expect(at(first, 'pokemon', 'totalCount')).toBe(1025);
    expect(at(first, 'pokemon', 'pageInfo', 'hasNextPage')).toBe(true);
    expect(at(first, 'pokemon', 'pageInfo', 'hasPreviousPage')).toBe(false);
    const cursor = text(at(first, 'pokemon', 'pageInfo', 'endCursor'), 'pokemon.pageInfo.endCursor');

    const second = await executeOk(schema, POKEMON_QUERY, { first: 2, after: cursor });
    const secondEdges = rows(at(second, 'pokemon', 'edges'), 'pokemon.edges');
    expect(secondEdges.map((edge) => at(edge, 'node', 'id'))).toEqual([3, 4]);
    expect(at(second, 'pokemon', 'pageInfo', 'hasPreviousPage')).toBe(true);
  });
});

const SPECIES_LIST_QUERY = /* GraphQL */ `
  query SpeciesList(
    $search: String
    $type: Type
    $generation: Int
    $limit: Int
    $offset: Int
  ) {
    speciesCount
    types
    speciesListCount(search: $search, type: $type, generation: $generation)
    speciesList(search: $search, type: $type, generation: $generation, limit: $limit, offset: $offset) {
      id
      pokedexNumber
      name
      types
      generation
      height
      weight
      sprites {
        front
        back
      }
    }
  }
`;

/** The `speciesList` array of one response, failing loudly when it is not an array. */
function listed(data: JsonObject): unknown[] {
  return rows(at(data, 'speciesList'), 'speciesList');
}

/** The ids of one response's rows. */
function listedIds(data: JsonObject): unknown[] {
  return listed(data).map((node) => at(node, 'id'));
}

describe('species list query', () => {
  it('answers the count and the whole type list', async () => {
    const schema = createSchema(createContext());
    const data = await executeOk(schema, SPECIES_LIST_QUERY, { limit: 1 });

    expect(count(at(data, 'speciesCount'), 'speciesCount')).toBe(1025);
    expect(count(at(data, 'speciesListCount'), 'speciesListCount')).toBe(1025);
    expect(rows(at(data, 'types'), 'types')).toEqual([
      'Grass',
      'Poison',
      'Fire',
      'Flying',
      'Water',
      'Bug',
      'Normal',
      'Electric',
      'Ground',
      'Fairy',
      'Fighting',
      'Psychic',
      'Rock',
      'Steel',
      'Ice',
      'Ghost',
      'Dragon',
      'Dark',
    ]);
  });

  it('returns the whole dex when nothing filters it, in dex order', async () => {
    const schema = createSchema(createContext());
    const data = await executeOk(schema, SPECIES_LIST_QUERY);
    const list = listed(data);

    expect(list).toHaveLength(1025);
    expect(list[0]).toMatchObject({
      id: 1,
      pokedexNumber: 1,
      name: 'Bulbasaur',
      types: ['Grass', 'Poison'],
      generation: 1,
    });
    // A row carries the local sprite path and the physical data the detail page renders.
    expect(at(list[0], 'sprites', 'front')).toBe('/sprites/1.png');
    expect(at(list[0], 'sprites', 'back')).toBe('/sprites/back/1.png');
    expect(count(at(list[0], 'height'), 'height')).toBe(7);
    expect(count(at(list[0], 'weight'), 'weight')).toBe(69);
    expect(list[1024]).toMatchObject({ id: 1025, name: 'Pecharunt', generation: 9 });
    expect(listedIds(data)).toEqual(
      Array.from({ length: 1025 }, (_unused, index) => index + 1),
    );
  });

  it('windows the list with limit and offset, leaving the counts alone', async () => {
    const schema = createSchema(createContext());
    const first = await executeOk(schema, SPECIES_LIST_QUERY, { limit: 3 });

    expect(listedIds(first)).toEqual([1, 2, 3]);
    expect(count(at(first, 'speciesListCount'), 'speciesListCount')).toBe(1025);

    const second = await executeOk(schema, SPECIES_LIST_QUERY, { limit: 3, offset: 3 });
    expect(listedIds(second)).toEqual([4, 5, 6]);

    // Past the end: an empty window, not an error.
    const past = await executeOk(schema, SPECIES_LIST_QUERY, { limit: 3, offset: 2000 });
    expect(listed(past)).toEqual([]);
  });

  it('searches by name, by slug and by dex number', async () => {
    const schema = createSchema(createContext());

    const byName = await executeOk(schema, SPECIES_LIST_QUERY, { search: 'pika' });
    expect(listedIds(byName)).toEqual([25]);

    // Accent-folded and punctuation-folded: the search rules are shared with the app.
    const accented = await executeOk(schema, SPECIES_LIST_QUERY, { search: 'flabebe' });
    expect(listed(accented)[0]).toMatchObject({ id: 669, name: 'Flabébé' });

    const byNumber = await executeOk(schema, SPECIES_LIST_QUERY, { search: '#1025' });
    expect(listed(byNumber)[0]).toMatchObject({ id: 1025, name: 'Pecharunt' });

    const bySlug = await executeOk(schema, SPECIES_LIST_QUERY, { search: 'mr-mime' });
    expect(listed(bySlug).map((node) => at(node, 'name'))).toEqual(['Mr. Mime']);

    const none = await executeOk(schema, SPECIES_LIST_QUERY, { search: 'zzzzzz' });
    expect(listed(none)).toEqual([]);
    expect(count(at(none, 'speciesListCount'), 'speciesListCount')).toBe(0);
  });

  it('filters by type and by generation, together with the search', async () => {
    const schema = createSchema(createContext());

    const electric = await executeOk(schema, SPECIES_LIST_QUERY, { type: 'Electric' });
    const electricNodes = listed(electric);
    expect(electricNodes.length).toBeGreaterThan(50);
    expect(electricNodes.every((node) => rows(at(node, 'types'), 'types').includes('Electric'))).toBe(
      true,
    );
    expect(count(at(electric, 'speciesListCount'), 'speciesListCount')).toBe(electricNodes.length);

    const gen9 = await executeOk(schema, SPECIES_LIST_QUERY, { generation: 9, limit: 1 });
    expect(count(at(gen9, 'speciesListCount'), 'speciesListCount')).toBe(120);
    expect(listed(gen9)[0]).toMatchObject({ id: 906, name: 'Sprigatito' });

    const gen9Fire = await executeOk(schema, SPECIES_LIST_QUERY, {
      generation: 9,
      type: 'Fire',
      search: 'croc',
    });
    expect(listed(gen9Fire).map((node) => at(node, 'name'))).toEqual(['Crocalor']);
  });

  it('rejects a negative window instead of guessing', async () => {
    const schema = createSchema(createContext());
    const result = await graphql({
      schema,
      source: SPECIES_LIST_QUERY,
      variableValues: { limit: -1 },
    });
    expect((result.errors ?? []).map((error) => error.message)).toEqual([
      'Argument "limit" must be a non-negative integer',
    ]);
  });
});

describe('favorites', () => {
  it('toggles server-side state that later queries observe', async () => {
    const schema = createSchema(createContext());

    const toggledOn = await executeOk(schema, TOGGLE_FAVORITE_MUTATION, { id: 4 });
    expect(at(toggledOn, 'toggleFavorite', 'species')).toEqual({ id: 4, favorite: true });

    const afterToggle = await executeOk(schema, 'query { species(id: 4) { favorite } }');
    expect(at(afterToggle, 'species', 'favorite')).toBe(true);

    const favorites = await executeOk(schema, 'query { favorites { id name } }');
    expect(at(favorites, 'favorites')).toEqual([
      { id: 4, name: speciesRecord(4).display_name },
    ]);

    const toggledOff = await executeOk(schema, TOGGLE_FAVORITE_MUTATION, { id: 4 });
    expect(at(toggledOff, 'toggleFavorite', 'species', 'favorite')).toBe(false);

    const favoritesAfter = await executeOk(schema, 'query { favorites { id } }');
    expect(at(favoritesAfter, 'favorites')).toEqual([]);
  });

  it('keeps favourites per schema instance', async () => {
    const first = createSchema(createContext());
    const second = createSchema(createContext());

    await executeOk(first, 'mutation { toggleFavorite(id: 7) { species { id favorite } } }');

    const secondFavorites = await executeOk(second, 'query { favorites { id } }');
    expect(at(secondFavorites, 'favorites')).toEqual([]);
  });

  it('publishes speciesFavoriteToggled to subscribers', async () => {
    const schema = createSchema(createContext());
    const stream = await subscribe({
      schema,
      document: parse('subscription { speciesFavoriteToggled { species { id favorite } } }'),
    });
    if (!(Symbol.asyncIterator in stream)) {
      throw new Error('Expected the subscription to resolve to an async iterable');
    }

    const iterator = stream[Symbol.asyncIterator]();
    const pending = iterator.next();
    await executeOk(schema, 'mutation { toggleFavorite(id: 25) { species { id favorite } } }');
    const event = await pending;

    expect(event.done).toBe(false);
    expect(event.value).toEqual({
      data: { speciesFavoriteToggled: { species: { id: 25, favorite: true } } },
    });
    await iterator.return?.();
  });
});

describe('schema factory', () => {
  it('refuses an SDL without the Subscription type', () => {
    const sdl = /* GraphQL */ `
      type Query {
        species(id: Int!): Species
      }
      type Species {
        id: Int!
      }
    `;
    expect(() => createSchema(createContext(), sdl)).toThrow(
      'Schema is missing object type Subscription',
    );
  });

  it('refuses an SDL without the speciesFavoriteToggled field', () => {
    const sdl = /* GraphQL */ `
      type Query {
        species(id: Int!): Species
      }
      type Species {
        id: Int!
      }
      type Subscription {
        somethingElse: String
      }
    `;
    expect(() => createSchema(createContext(), sdl)).toThrow(
      'Schema is missing field Subscription.speciesFavoriteToggled',
    );
  });

  it('refuses an SDL that is missing a resolver field', () => {
    const sdl = /* GraphQL */ `
      type Query {
        favorites: [String!]!
      }
      type Subscription {
        speciesFavoriteToggled: SpeciesFavoriteToggledOutput!
      }
      type SpeciesFavoriteToggledOutput {
        species: String!
      }
    `;
    expect(() => createSchema(createContext(), sdl)).toThrow(
      'Schema is missing field Query.species',
    );
  });
});

describe('public api surface', () => {
  it('exposes the fixture entry points from server/index.ts', () => {
    expect(typeof fixtureApi.createSchema).toBe('function');
    expect(typeof fixtureApi.loadTypeDefs).toBe('function');
    expect(typeof fixtureApi.createGraphqlHandler).toBe('function');
    expect(typeof fixtureApi.graphqlHandler).toBe('function');
    expect(typeof fixtureApi.createContext).toBe('function');
    expect(typeof fixtureApi.createResolvers).toBe('function');
    expect(typeof fixtureApi.createPubSub).toBe('function');
    expect(typeof fixtureApi.connectionFromArray).toBe('function');
    expect(typeof fixtureApi.encodeCursor).toBe('function');
    expect(typeof fixtureApi.decodeCursor).toBe('function');
    expect(fixtureApi.dataset.species).toHaveLength(1025);
    expect(fixtureApi.loadTypeDefs()).toContain('SpeciesConnection');
  });
});
