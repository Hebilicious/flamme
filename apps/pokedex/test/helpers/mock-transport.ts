/**
 * A recording mock transport for the app's component and page tests. It answers every operation the
 * app issues with fixture data, so no test touches the network (D10, spec §13.5).
 *
 * Two families of operation reach it. A component's own read sends a **participant** document
 * (`Info`, `Favorites`, `SetFavoriteOn`/`SetFavoriteOff`); a navigation sends the **composed**
 * document of the deepest matched record (`routing.compose: 'route'`), whose selection is the union
 * of its participants'. The composed operations are matched by the generated artifact's own `name`,
 * because a composed name never collides with a participant's.
 *
 * The species route has one participant, `Info`, which carries the species' types through the
 * `SpeciesTypes` fragment the chips row declares: a fragment is not an operation, so no request ever
 * names it.
 */
import type {
  SubscriptionSelection,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';

import DexComposed from '$flamme/artifacts/Routedex_pei7hc';
import InfoDocument from '$flamme/artifacts/Info';
import SpeciesComposed from '$flamme/artifacts/Route__id___5k7ygg';

/**
 * The response keys the species documents send `Species.name(format:)` under, by format.
 *
 * The page reads the `SpeciesName` fragment under two bindings through aliased spreads, and the
 * compiler aliases each binding's field on the wire (`name_<hash>: name(format: Slug)`) so the two
 * never merge. The fixture answers under exactly the keys the artifacts declare, read from their
 * selections rather than copied, so a change of the hash cannot leave the fixture behind.
 */
function nameFormatKeys(): ReadonlyMap<string, 'Display' | 'Slug'> {
  const keys = new Map<string, 'Display' | 'Slug'>();
  const visit = (selection: SubscriptionSelection | undefined): void => {
    for (const [key, field] of Object.entries(selection?.fields ?? {})) {
      const format = /^name\(format: "(Display|Slug)"\)$/.exec(field.keyRaw)?.[1];
      if (format === 'Display' || format === 'Slug') {
        keys.set(key, format);
      }
      visit(field.selection);
    }
  };
  for (const artifact of [InfoDocument, SpeciesComposed, DexComposed]) {
    visit(artifact.selection);
  }
  return keys;
}

const NAME_FORMAT_KEYS = nameFormatKeys();

/** The API slug of a fixture name, the way PokeAPI spells it (`Mr. Mime` → `mr-mime`). */
function slugOf(name: string): string {
  return name.toLowerCase().replaceAll('.', '').replaceAll(' ', '-');
}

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
  /** The types the chips row's `SpeciesTypes` fragment and the list's rows select. */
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
  const composed = new Set<string>([SpeciesComposed.name]);

  /**
   * One species payload, with the connection paged exactly like the fixture. `read` distinguishes the
   * reads from a write's answer: a write answers the state it just reached, a read can be stale.
   */
  function speciesPayload(species: SpeciesFixture, read = true): Record<string, unknown> {
    const spellings = Object.fromEntries(
      [...NAME_FORMAT_KEYS].map(([key, format]) => [
        key,
        format === 'Slug' ? slugOf(species.name) : species.name,
      ]),
    );
    return {
      __typename: 'Species',
      ...spellings,
      id: species.id,
      pokedexNumber: species.id,
      name: species.name,
      flavor_text: species.flavorText,
      favorite: favorites.has(species.id) && !(read && stale.has(species.id)),
      sprites: { __typename: 'SpeciesSprites', front: species.sprite, back: species.sprite },
      types: species.types,
      base_stats: {
        hp: 45,
        attack: 49,
        defense: 49,
        'special-attack': 65,
        'special-defense': 65,
        speed: 45,
      },
      baseStatTotal: 318,
      statRank: species.id,
      statPercentile: 50,
      classification: {
        __typename: 'SpeciesClassification',
        genus: 'Seed Pokémon',
        japaneseName: 'フシギダネ',
        isStarter: species.id <= 9,
        isLegendary: false,
        isMythical: false,
        isBaby: false,
        isUltraBeast: false,
        isParadox: false,
        habitat: 'grassland',
        color: 'green',
        shape: 'quadruped',
      },
      media: {
        __typename: 'SpeciesMedia',
        artwork: species.sprite,
        artworkShiny: species.sprite,
        cryLatest: '',
        cryLegacy: null,
        has3d: true,
        models3d: [{ __typename: 'Model3DVariant', form: 'regular', label: 'Regular', url: '' }],
      },
      inParty: false,
      note: '',
      abilities: [
        {
          __typename: 'SpeciesAbility',
          isHidden: false,
          slot: 1,
          ability: {
            __typename: 'Ability',
            slug: 'overgrow',
            name: 'Overgrow',
            shortEffect: 'Powers up Grass-type moves when the Pokémon is in trouble.',
            generation: 3,
            speciesCount: 27,
          },
        },
      ],
      training: {
        __typename: 'SpeciesTraining',
        evYield: {
          hp: 0,
          attack: 0,
          defense: 0,
          'special-attack': 1,
          'special-defense': 0,
          speed: 0,
        },
        captureRate: 45,
        catchProbability: 11.9,
        baseHappiness: 50,
        baseExperience: 64,
        growthRate: 'medium-slow',
      },
      breeding: {
        __typename: 'SpeciesBreeding',
        eggGroups: ['monster', 'plant'],
        genderRate: 1,
        malePercent: 87.5,
        femalePercent: 12.5,
        genderless: false,
        hatchCounter: 20,
        eggSteps: 5100,
      },
      typeDefenses: [
        { __typename: 'TypeDefense', type: 'Grass', multiplier: 0.25, bucket: 'QuadResist' },
        { __typename: 'TypeDefense', type: 'Fire', multiplier: 2, bucket: 'Weak' },
      ],
      flavorEntries: [{ __typename: 'FlavorEntry', version: 'Red', text: species.flavorText }],
      evolutionEdges: [],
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
        move: {
          __typename: 'Move',
          slug: slugOf(move.move.name),
          damageClass: move.move.power === null ? 'Status' : 'Physical',
          priority: 0,
          effectChance: null,
          shortEffect: 'Inflicts regular damage with no additional effect.',
          target: 'selected-pokemon',
          ...move.move,
        },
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
        const actual =
          typeof after === 'string' ? after : typeof before === 'string' ? before : null;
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
 * The composed operation one navigation of the species page issues: the `[[id]]` record's own
 * document, whose chain is `['Info']`. `Info` carries the `SpeciesTypes` fragment the chips row
 * reads, so the types are in this one payload; a fragment is not an operation and is never
 * requested on its own.
 */
export const COMPOSED_PAGE_OPERATION = SpeciesComposed.name;

/**
 * Every composed operation the route generator emitted for this app, named by its artifact, in the
 * order the records are declared.
 */
export const COMPOSED_OPERATIONS = [COMPOSED_PAGE_OPERATION] as const;

/**
 * The operations one navigation of the species page issues.
 *
 * The unit of composition is a **route record**: the deepest matched record's chain owns the
 * request, so `/1` (which matches `[[id]]`) sends `Route__id___5k7ygg` **once**, carrying the page's
 * `Info` (and, inside it, the chips row's fragment). The components' own reads cost no request
 * afterwards.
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
 * The species screen warms the species either side of it (`src/pages/[[id]]/+page.vue`, one step each way)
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
export function countPageForId(mock: MockTransport, id: number, cursor: string | null): number {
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
