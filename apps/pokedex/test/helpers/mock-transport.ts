/**
 * A recording mock transport for the app's component and page tests. It answers every operation the
 * app issues with fixture data, so no test touches the network (D10, spec §13.5).
 *
 * Two families of operation reach it. A component's own read sends a **participant** document
 * (`Info`, `SpeciesTypes`, `Favorites`, `ToggleFavorite`); a navigation sends the **composed**
 * document of the deepest matched record (`routing.compose: 'route'`), whose selection is the union
 * of its participants'. The composed operations are matched by the generated artifact's own `name`,
 * because a composed name never collides with a participant's.
 */
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme/runtime';

import DexComposed from '$flamme/artifacts/Routedex_pei7hc';
import SpeciesComposed from '$flamme/artifacts/Route__id___5k7ygg';
import TypesComposed from '$flamme/artifacts/Route__id____types__ewmnso';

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
  /** The types the page's second document (`SpeciesTypes`) and the list's rows select. */
  readonly types: readonly string[];
  readonly evolutionChain: readonly number[];
  readonly moves: readonly MoveFixture[];
  /** The generation the list's filter reads. Defaults to 1. */
  readonly generation?: number;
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

/** `true` for the dex route's composed document, or for the page's own participant document. */
function isListOperation(name: string): boolean {
  return name === DexComposed.name || name === 'SpeciesList';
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
  /** The composed operations, by the generated artifact's own name. */
  const composed = new Set<string>([SpeciesComposed.name, TypesComposed.name]);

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
      generation: species.generation ?? 1,
      height: 7,
      weight: 69,
    };
  }

  /**
   * The list route's payload: `speciesCount`, the type list and every row. The rows carry the
   * fields the list document selects itself (`id`, `name`, `types`, `generation`) **and** the
   * `DexRow` fragment's (`pokedexNumber`, `favorite`, `sprites`), exactly as the fixture's
   * `speciesList` resolver plus the fragment selection produce them.
   */
  function listPayload(): Record<string, unknown> {
    return {
      speciesCount: options.species.length,
      types: TYPES,
      speciesList: options.species.map(speciesPayload),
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
    // A composed operation selects the union of its participants' selections, so one payload that
    // satisfies the widest participant (`Info` plus `SpeciesTypes`) satisfies every composed
    // document this app issues: the cache writer stores only the fields the selection names and
    // ignores the rest. The layout's `Favorites` is a component-level read that no record composes
    // (the layout owns no document), so no composed selection names it and it is not part of this
    // payload either.
    if (composed.has(request.operationName)) {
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

    if (isListOperation(request.operationName)) {
      return { data: listPayload() };
    }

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

    // The drawer's removal is the same mutation under its own operation name (`RemoveFavorite`), and
    // it is one-directional where the star's toggle flips: the mock removes rather than toggling, so
    // "the write was replayed once, and applied once" is observable in the fixture's own state.
    if (request.operationName === 'RemoveFavorite') {
      const id = typeof variables['id'] === 'number' ? variables['id'] : 0;
      favorites.delete(id);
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

    // The list's star and the species page's star are two documents (the names have to be unique),
    // but one mutation: the mock answers both.
    if (
      request.operationName === 'ToggleFavorite' ||
      request.operationName === 'ToggleFavoriteFromList'
    ) {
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
      const delay = request.operationName.startsWith('ToggleFavorite')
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

/** The `Type` enum's values, as the fixture's `Query.types` answers them. */
export const TYPES = [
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
] as const;

/**
 * The composed operation of the `dex` record: a navigation to `/dex` issues it, and it is the whole
 * list read (the layout owns no document, so the chain is `['SpeciesList']`).
 */
export const COMPOSED_LIST_OPERATION = DexComposed.name;

/**
 * The composed operation of the `[[id]]` record: its own `Info` plus its ancestors' documents (the
 * layout owns none, so the chain is `['Info']`).
 *
 * A navigation reaches the species page with the group below, so this one is issued only when the
 * group is not part of the match (the hand-written redirect, which navigates by record name).
 */
export const COMPOSED_SPECIES_OPERATION = SpeciesComposed.name;

/**
 * The composed operation one navigation of the species page issues: the `[[id]]/(types)` record's
 * document, whose chain is `['Info', 'SpeciesTypes']`.
 */
export const COMPOSED_PAGE_OPERATION = TypesComposed.name;

/**
 * Every composed operation the route generator emitted for this app, named by its artifact, in the
 * order the records are declared.
 */
export const COMPOSED_OPERATIONS = [COMPOSED_SPECIES_OPERATION, COMPOSED_PAGE_OPERATION] as const;

/**
 * The operations one navigation of the species page issues.
 *
 * The unit of composition is a **route record**: the deepest matched record's chain owns the
 * request, so `/1` (which matches both `[[id]]` and its `(types)` group) sends
 * `Route__id____types__ewmnso` **once**, carrying the page's `Info` and the group's `SpeciesTypes`
 * in one round trip. Neither component's own read costs a request afterwards.
 */
export const PAGE_OPERATIONS = [COMPOSED_PAGE_OPERATION] as const;

/**
 * The operations a whole-app mount issues: the layout's `Favorites` in front of the navigation's
 * composed document.
 *
 * The layout's bar is a **component-level** read (`FavoritesContainer`), not a route loader: the
 * layout has no document of its own, so no composed chain contains it and it is still one request
 * of its own. Sorted, because the tests compare it against a sorted request log.
 */
export const WHOLE_APP_OPERATIONS = ['Favorites', COMPOSED_PAGE_OPERATION] as const;

/** The operations one navigation to `/dex` issues: the composed list document, and nothing else. */
export const LIST_PAGE_OPERATIONS = [COMPOSED_LIST_OPERATION] as const;

/**
 * The operations a whole-app mount on `/dex` issues: the layout's component-level `Favorites` read
 * in front of the navigation's composed list document. Search, typing and the filters add nothing.
 */
export const LIST_APP_OPERATIONS = ['Favorites', COMPOSED_LIST_OPERATION] as const;

/** True for a plain object, exported so tests can narrow payloads without a cast. */
export { isRecord };

/**
 * `true` for a request that warms a species *other than* `pageId` within the screen's reach of it.
 *
 * The species screen warms the species either side of it (`src/pages/[[id]].vue`, one step each way)
 * through the route's own composed document (`prefetchRoute`, `src/prefetch.ts`), so a whole-app
 * mount on `/5` issues that composed request for 4 and 6 in the background. A test that counts what a
 * **navigation** or a **page read** costs filters these out: they are the screen's preload, not the
 * read under test.
 */
export function isWarmRequest(call: RecordedCall, pageId: number): boolean {
  const id = call.variables['id'];
  return (
    call.operationName === COMPOSED_PAGE_OPERATION &&
    typeof id === 'number' &&
    id !== pageId &&
    Math.abs(id - pageId) <= 1
  );
}

/** How many requests this mock received for `operationName` **about `id` itself**. */
export function countForId(mock: MockTransport, operationName: string, id: number): number {
  return mock.calls.filter(
    (call) => call.operationName === operationName && call.variables['id'] === id,
  ).length;
}

/**
 * The operation names a mount issued, sorted, without the species screen's neighbour warming: what
 * the app asked for on its own behalf, which is what the "one request per navigation" claims are
 * about.
 */
export function operationsWithoutWarming(
  calls: readonly RecordedCall[],
  pageId: number,
): readonly string[] {
  return calls
    .filter((call) => !isWarmRequest(call, pageId))
    .map((call) => call.operationName)
    .toSorted();
}

/**
 * How many `Info` requests asked for a page of `id`'s move connection (`null` for the first page).
 *
 * `MockTransport.countPage` counts every `Info` request the app made, which now includes the
 * neighbour warming; this is the paging claim on its own.
 */
export function countPageForId(
  mock: MockTransport,
  id: number,
  cursor: string | null,
): number {
  return mock.calls.filter((call) => {
    if (call.operationName !== 'Info' || call.variables['id'] !== id) {
      return false;
    }
    const after = call.variables['after'];
    const before = call.variables['before'];
    const actual = typeof after === 'string' ? after : typeof before === 'string' ? before : null;
    return actual === cursor;
  }).length;
}

/**
 * A dex of `count` species for the list tests: the three real fixture species first (so the existing
 * page tests keep their names) and then generated ones with their own types and generations, which
 * is what the search, the type filter, the generation filter and the window all need.
 */
export function dexFixture(count: number): readonly SpeciesFixture[] {
  const types = ['Grass', 'Fire', 'Water', 'Electric', 'Normal', 'Ghost'];
  return Array.from({ length: count }, (_unused, index) => {
    const id = index + 1;
    const real = FIXTURE_SPECIES[id - 1];
    if (real !== undefined) {
      return real;
    }
    return {
      id,
      name: `Testmon ${String(id)}`,
      flavorText: `Testmon ${String(id)} was catalogued for the list tests.`,
      sprite: `https://sprites.test/${String(id)}.png`,
      types: [types[id % types.length] ?? 'Normal'],
      evolutionChain: [id],
      generation: Math.min(9, Math.ceil(id / 120)),
      moves: [
        {
          learned_at: 1,
          method: 'level-up',
          move: { name: 'Tackle', accuracy: 100, power: 40, pp: 35, type: 'Normal' },
        },
      ],
    } satisfies SpeciesFixture;
  });
}
