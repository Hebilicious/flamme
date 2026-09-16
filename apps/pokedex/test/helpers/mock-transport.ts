/**
 * A recording mock transport for the app's component and page tests. It answers every operation the
 * app issues with fixture data, so no test touches the network (D10, spec §13.5).
 *
 * Two families of operation reach it. A component's own read sends a **participant** document
 * (`Info`, `SpeciesTypes`, `Favorites`, `SetFavoriteOn`/`SetFavoriteOff`); a navigation sends the
 * **composed**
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
  /**
   * The generation this learnset entry belongs to. Defaults to 1, so a fixture that does not care
   * about the partition reads as a species whose whole learnset is one generation.
   */
  readonly generation?: number;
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
  /** The ids the server's favourites set holds right now: what the app's state has to agree with. */
  favoriteIds(): readonly number[];
  /**
   * Writes the fixture's set **without an app**: what another tab's write looks like from this one.
   * Nothing is recorded as a call, because this client never made one.
   */
  writeFavorite(id: number, favorite: boolean): void;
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

/** Options for {@link createMockTransport}. */
export interface MockTransportOptions {
  readonly species: readonly SpeciesFixture[];
  readonly favorites?: readonly number[];
  /** Artificial latency for every request. */
  readonly delayMs?: number;
  /** Artificial latency for the favourite writes (`SetFavoriteOn`/`Off`), so a write is observable. */
  readonly toggleDelayMs?: number;
  /**
   * Ids whose **read** of `species.favorite` answers `false` even while the favourites list holds
   * them: a stale record, or another tab's write the client has not seen. That divergence is what the
   * star's old boolean model could not survive, and the machine reconciles it
   * (`src/favorite-machine.ts`). A favourite **write** always answers the post-write state, so this
   * only bends the reads.
   */
  readonly staleFavoriteIds?: readonly number[];
}

/** Builds the mock transport. */
export function createMockTransport(options: MockTransportOptions): MockTransport {
  const byId = new Map(options.species.map((species) => [species.id, species]));
  const favorites = new Set<number>(options.favorites ?? []);
  const stale = new Set<number>(options.staleFavoriteIds ?? []);
  const calls: RecordedCall[] = [];
  const inFlight = new Map<string, number>();
  /** The composed operations, by the generated artifact's own name. */
  const composed = new Set<string>([SpeciesComposed.name, TypesComposed.name]);

  /**
   * One species payload, with the connection paged exactly like the fixture. `read` distinguishes the
   * reads from a write's answer: a write answers the state it just reached, a read can be stale.
   */
  function speciesPayload(species: SpeciesFixture, read = true): Record<string, unknown> {
    return {
      __typename: 'Species',
      id: species.id,
      pokedexNumber: species.id,
      name: species.name,
      flavor_text: species.flavorText,
      favorite: favorites.has(species.id) && !(read && stale.has(species.id)),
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
      speciesList: options.species.map((species) => speciesPayload(species)),
    };
  }

  /** The evolution chain, as `[Species!]!`. */
  function chainPayload(species: SpeciesFixture): readonly unknown[] {
    return species.evolutionChain.flatMap((id) => {
      const form = byId.get(id);
      return form === undefined ? [] : [speciesPayload(form)];
    });
  }

  /**
   * The move connection, in full.
   *
   * The species page reads the **whole** learnset — every generation of it — in its one read (`moves`
   * with no window and no `generation`), so that is what the fixture answers: every move, with a
   * cursor on each edge and its `generation`. The screen filters the partition the chips select; the
   * version before this one paged `first: 1` per request, which is what made an arrow press a round
   * trip.
   */
  function movesPayload(species: SpeciesFixture): Record<string, unknown> {
    const edges = species.moves.map((move, index) => ({
      __typename: 'SpeciesMoveEdge',
      cursor: cursorAt(index),
      node: {
        __typename: 'SpeciesMove',
        learned_at: move.learned_at,
        method: move.method,
        generation: move.generation ?? 1,
        move: { __typename: 'Move', ...move.move },
      },
    }));
    return {
      __typename: 'SpeciesMoveConnection',
      edges,
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: edges.length === 0 ? null : cursorAt(0),
        endCursor: edges.length === 0 ? null : cursorAt(edges.length - 1),
        hasNextPage: false,
        hasPreviousPage: false,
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
            moves: movesPayload(species),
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
            moves: movesPayload(species),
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

    // The favourite write, idempotent exactly as the fixture's `setFavorite` is: the value is the
    // state to reach, not a flip, so the mock **sets** it. A test can therefore assert that a
    // duplicated or replayed write leaves the server (and the star) where it asked to be.
    if (request.operationName === 'SetFavoriteOn' || request.operationName === 'SetFavoriteOff') {
      const id = typeof variables['id'] === 'number' ? variables['id'] : 0;
      if (request.operationName === 'SetFavoriteOn') {
        favorites.add(id);
      } else {
        favorites.delete(id);
      }
      const species = byId.get(id);
      return {
        data: {
          setFavorite: {
            __typename: 'SetFavoriteOutput',
            species: species === undefined ? null : speciesPayload(species, false),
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
      const delay = request.operationName.startsWith('SetFavorite')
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
    favoriteIds() {
      return [...favorites].toSorted((left, right) => left - right);
    },
    writeFavorite(id, favorite) {
      if (favorite) {
        favorites.add(id);
      } else {
        favorites.delete(id);
      }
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
