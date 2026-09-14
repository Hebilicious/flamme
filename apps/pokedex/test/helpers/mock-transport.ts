/**
 * A recording mock transport for the app's component and page tests. It answers the three operations
 * the app issues with fixture data, so no test touches the network (D10, spec §13.5).
 */
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

/** One move of a fixture species. */
export interface MoveFixture {
  readonly learned_at: number;
  readonly method: string;
  readonly move: {
    readonly name: string;
    readonly accuracy: number | null;
    readonly power: number | null;
    readonly pp: number;
    readonly type: string | null;
  };
}

/** One fixture species, in the shape the queries select. */
export interface SpeciesFixture {
  readonly id: number;
  readonly name: string;
  readonly flavorText: string;
  readonly sprite: string;
  /** The types the page's second document (`SpeciesTypes`) selects. */
  readonly types: readonly string[];
  readonly evolutionChain: readonly number[];
  readonly moves: readonly MoveFixture[];
}

/** One recorded request. */
export interface RecordedCall {
  readonly operationName: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** The mock transport and its request log. */
export interface MockTransport {
  readonly transport: TransportFn;
  readonly calls: readonly RecordedCall[];
  /** How many requests carried this operation name. */
  count(operationName: string): number;
  /** How many requests for this operation are still in flight. */
  pending(operationName: string): number;
  /** How many `Info` requests asked for this cursor (`null` for the first page). */
  countPage(cursor: string | null): number;
}

/** Resolves after `ms`, so a pending state is observable. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** `true` for a plain object, without asserting a shape. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The cursor of one page, index-based like the fixture's relay helper. */
function cursorAt(index: number): string {
  return `cursor:${index}`;
}

/** The page index a `first(...)`-only or cursor-carrying request asks for. */
function pageIndexOf(variables: Readonly<Record<string, unknown>>): number {
  const after = variables['after'];
  if (typeof after === 'string') {
    const parsed = Number.parseInt(after.replace('cursor:', ''), 10);
    return Number.isInteger(parsed) ? parsed + 1 : 0;
  }
  const before = variables['before'];
  if (typeof before === 'string') {
    const parsed = Number.parseInt(before.replace('cursor:', ''), 10);
    return Number.isInteger(parsed) ? Math.max(0, parsed - 1) : 0;
  }
  return 0;
}

/** Options for {@link createMockTransport}. */
export interface MockTransportOptions {
  readonly species: readonly SpeciesFixture[];
  readonly favorites?: readonly number[];
  /** Artificial latency for every request. */
  readonly delayMs?: number;
  /** Artificial latency for `ToggleFavorite` only, so an optimistic write is observable. */
  readonly toggleDelayMs?: number;
}

/** Builds the mock transport. */
export function createMockTransport(options: MockTransportOptions): MockTransport {
  const byId = new Map(options.species.map((species) => [species.id, species]));
  const favorites = new Set<number>(options.favorites ?? []);
  const calls: RecordedCall[] = [];
  const inFlight = new Map<string, number>();

  /** One species payload, with the connection paged exactly like the fixture. */
  function speciesPayload(species: SpeciesFixture): Record<string, unknown> {
    return {
      __typename: 'Species',
      id: species.id,
      pokedexNumber: species.id,
      name: species.name,
      flavor_text: species.flavorText,
      favorite: favorites.has(species.id),
      sprites: { __typename: 'SpeciesSprites', front: species.sprite, back: species.sprite },
      types: species.types,
      base_stats: {},
    };
  }

  /** The evolution chain, as `[Species!]!`. */
  function chainPayload(species: SpeciesFixture): readonly unknown[] {
    return species.evolutionChain.flatMap((id) => {
      const form = byId.get(id);
      return form === undefined ? [] : [speciesPayload(form)];
    });
  }

  /** One page of the move connection, `first: 1` with the request's cursor. */
  function movesPayload(
    species: SpeciesFixture,
    variables: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    const index = Math.min(Math.max(0, pageIndexOf(variables)), Math.max(0, species.moves.length - 1));
    const move = species.moves[index];
    return {
      __typename: 'SpeciesMoveConnection',
      edges:
        move === undefined
          ? []
          : [
              {
                __typename: 'SpeciesMoveEdge',
                cursor: cursorAt(index),
                node: {
                  __typename: 'SpeciesMove',
                  learned_at: move.learned_at,
                  method: move.method,
                  move: { __typename: 'Move', ...move.move },
                },
              },
            ],
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: cursorAt(index),
        endCursor: cursorAt(index),
        hasNextPage: index < species.moves.length - 1,
        hasPreviousPage: index > 0,
      },
      totalCount: species.moves.length,
    };
  }

  /** Answers one request from the fixture data. */
  function respond(request: TransportRequest): TransportResponse {
    const variables = request.variables;
    if (request.operationName === 'Info') {
      const id = typeof variables['id'] === 'number' ? variables['id'] : 1;
      const species = byId.get(id);
      if (species === undefined) {
        return { data: null, errors: [{ message: `No Pokémon found with id ${id}` }] };
      }
      return {
        data: {
          species: {
            ...speciesPayload(species),
            evolution_chain: chainPayload(species),
            moves: movesPayload(species, variables),
          },
        },
      };
    }

    if (request.operationName === 'SpeciesTypes') {
      const id = typeof variables['id'] === 'number' ? variables['id'] : 1;
      const species = byId.get(id);
      if (species === undefined) {
        return { data: null, errors: [{ message: `No Pokémon found with id ${id}` }] };
      }
      return { data: { species: { __typename: 'Species', id: species.id, types: species.types } } };
    }

    if (request.operationName === 'Favorites') {
      return {
        data: {
          favorites: [...favorites].flatMap((id) => {
            const species = byId.get(id);
            return species === undefined ? [] : [speciesPayload(species)];
          }),
        },
      };
    }

    if (request.operationName === 'ToggleFavorite') {
      const id = typeof variables['id'] === 'number' ? variables['id'] : 0;
      if (favorites.has(id)) {
        favorites.delete(id);
      } else {
        favorites.add(id);
      }
      const species = byId.get(id);
      return {
        data: {
          toggleFavorite: {
            __typename: 'ToggleFavoriteOutput',
            species: species === undefined ? null : speciesPayload(species),
          },
        },
      };
    }

    return { data: null, errors: [{ message: `unexpected operation ${request.operationName}` }] };
  }

  const transport: TransportFn = async (request) => {
    calls.push({ operationName: request.operationName, variables: request.variables });
    inFlight.set(request.operationName, (inFlight.get(request.operationName) ?? 0) + 1);
    try {
      const delay =
        request.operationName === 'ToggleFavorite'
          ? (options.toggleDelayMs ?? options.delayMs ?? 0)
          : (options.delayMs ?? 0);
      if (delay > 0) {
        await sleep(delay);
      }
      return respond(request);
    } finally {
      inFlight.set(request.operationName, (inFlight.get(request.operationName) ?? 1) - 1);
    }
  };

  return {
    transport,
    calls,
    count(operationName) {
      return calls.filter((call) => call.operationName === operationName).length;
    },
    pending(operationName) {
      return inFlight.get(operationName) ?? 0;
    },
    countPage(cursor) {
      return calls.filter((call) => {
        if (call.operationName !== 'Info') {
          return false;
        }
        const after = call.variables['after'];
        const before = call.variables['before'];
        const actual = typeof after === 'string' ? after : typeof before === 'string' ? before : null;
        return actual === cursor;
      }).length;
    },
  };
}

/** The two-species fixture the component and page tests share. */
export const FIXTURE_SPECIES: readonly SpeciesFixture[] = [
  {
    id: 1,
    name: 'Bulbasaur',
    flavorText: 'A strange seed was planted on its back at birth.',
    sprite: 'https://sprites.test/1.png',
    types: ['Grass', 'Poison'],
    evolutionChain: [1, 2, 3],
    moves: [
      {
        learned_at: 1,
        method: 'level-up',
        move: { name: 'Tackle', accuracy: 100, power: 40, pp: 35, type: 'Normal' },
      },
      {
        learned_at: 7,
        method: 'level-up',
        move: { name: 'Vine Whip', accuracy: 100, power: 45, pp: 25, type: 'Grass' },
      },
      {
        learned_at: 13,
        method: 'level-up',
        move: { name: 'Razor Leaf', accuracy: 95, power: 55, pp: 25, type: 'Grass' },
      },
    ],
  },
  {
    id: 2,
    name: 'Ivysaur',
    flavorText: 'When the bulb on its back grows large, it appears to lose the ability to stand.',
    sprite: 'https://sprites.test/2.png',
    types: ['Grass', 'Poison'],
    evolutionChain: [1, 2, 3],
    moves: [
      {
        learned_at: 1,
        method: 'level-up',
        move: { name: 'Tackle', accuracy: 100, power: 40, pp: 35, type: 'Normal' },
      },
      {
        learned_at: 9,
        method: 'level-up',
        move: { name: 'Vine Whip', accuracy: 100, power: 45, pp: 25, type: 'Grass' },
      },
    ],
  },
  {
    id: 3,
    name: 'Venusaur',
    flavorText: 'The flower on its back catches the sun and converts it into energy.',
    sprite: 'https://sprites.test/3.png',
    types: ['Grass', 'Poison'],
    evolutionChain: [1, 2, 3],
    moves: [
      {
        learned_at: 1,
        method: 'level-up',
        move: { name: 'Tackle', accuracy: 100, power: 40, pp: 35, type: 'Normal' },
      },
    ],
  },
];

/**
 * The operations one navigation of the species page issues: the page's record and its route group.
 *
 * `Info` is the page's own document (`[[id]]/+page.gql`) and `SpeciesTypes` the group's
 * (`[[id]]/(types)/+page.gql`); a navigation runs the loaders of **every matched record**, so both
 * are part of the same single round trip and neither comes from a component.
 */
export const PAGE_OPERATIONS = ['Info', 'SpeciesTypes'] as const;

/** The operations a whole-app mount issues: the layout's `Favorites` in front of the page's two. */
export const WHOLE_APP_OPERATIONS = ['Favorites', 'Info', 'SpeciesTypes'] as const;

/** True for a plain object, exported so tests can narrow payloads without a cast. */
export { isRecord };
