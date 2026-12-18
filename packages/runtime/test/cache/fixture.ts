/**
 * The cache slice's test fixtures: a hand-written projection of the §3.3 `Info` document (plus the
 * three fragments it spreads) and its payload, so every cache test works against the artifact shape
 * the compiler actually emits rather than a toy selection.
 *
 * The fixture is deliberately *not* an artifact module: it holds the `selection`, `rootType` and
 * `refetch`-shaped metadata the cache consumes, plus a fake `Artifact` for `cursorHandlers`.
 */
import type {
  Artifact,
  CacheConfig,
  ConnectionSnapshot,
  ListSpec,
  RecordId,
  FieldSpec,
  SubscriptionSelection,
  Variables,
} from '../../src/index.js';

/** Root fields live under this fixed record id (§6.1). */
export const ROOT: RecordId = '_ROOT_';

/** Key configuration: `Species` by `id`, `Move` by `name`, everything else by the default `id`. */
export const CONFIG: CacheConfig = {
  keys: { Species: ['id'], Move: ['name'] },
  defaultKeys: ['id'],
};

const typename = (): Record<string, FieldSpec> => ({
  __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
});

/** `fragment SpriteInfo on Species { name sprites { front } }`, the sibling whose fields mask away. */
export const spriteInfoSelection: SubscriptionSelection = {
  fields: {
    ...typename(),
    id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    sprites: {
      type: 'SpeciesSprites',
      modifiers: 'SpeciesSprites',
      keyRaw: 'sprites',
      visible: true,
      selection: {
        fields: {
          ...typename(),
          front: { type: 'String', modifiers: 'String!', keyRaw: 'front', visible: true },
          back: { type: 'String', modifiers: 'String!', keyRaw: 'back', visible: false },
        },
      },
    },
  },
};

/** `fragment SpeciesPreview on Species { name id pokedexNumber ...SpriteInfo }`. */
export const speciesPreviewSelection: SubscriptionSelection = {
  fields: {
    ...typename(),
    id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    pokedexNumber: { type: 'Int', modifiers: 'Int!', keyRaw: 'pokedexNumber', visible: true },
  },
  fragments: { SpriteInfo: { arguments: {} } },
};

/** `fragment MoveDisplay on SpeciesMove { learned_at method move { name power } }` (embedded type). */
export const moveDisplaySelection: SubscriptionSelection = {
  fields: {
    ...typename(),
    learned_at: { type: 'Int', modifiers: 'Int!', keyRaw: 'learned_at', visible: true },
    method: { type: 'String', modifiers: 'String!', keyRaw: 'method', visible: true },
    move: {
      type: 'Move',
      modifiers: 'Move',
      keyRaw: 'move',
      visible: true,
      selection: {
        fields: {
          ...typename(),
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          power: { type: 'Int', modifiers: 'Int', keyRaw: 'power', visible: true },
        },
      },
    },
  },
};

/** The connection's own selection: `moves(first: 1) @paginate(mode: SinglePage)`. */
export const connectionSelection: SubscriptionSelection = {
  fields: {
    ...typename(),
    edges: {
      type: 'SpeciesMoveEdge',
      modifiers: '[SpeciesMoveEdge!]!',
      keyRaw: 'edges',
      visible: true,
      selection: {
        fields: {
          ...typename(),
          cursor: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'cursor',
            nullable: true,
            visible: false,
          },
          node: {
            type: 'SpeciesMove',
            modifiers: 'SpeciesMove',
            keyRaw: 'node',
            nullable: true,
            visible: true,
            selection: { fields: { ...typename() }, fragments: { MoveDisplay: { arguments: {} } } },
          },
        },
      },
    },
    pageInfo: {
      type: 'PageInfo',
      modifiers: 'PageInfo!',
      keyRaw: 'pageInfo',
      visible: true,
      selection: {
        fields: {
          ...typename(),
          startCursor: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'startCursor',
            nullable: true,
            visible: false,
          },
          endCursor: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'endCursor',
            nullable: true,
            visible: false,
          },
          hasNextPage: {
            type: 'Boolean',
            modifiers: 'Boolean!',
            keyRaw: 'hasNextPage',
            visible: true,
          },
          hasPreviousPage: {
            type: 'Boolean',
            modifiers: 'Boolean!',
            keyRaw: 'hasPreviousPage',
            visible: true,
          },
        },
      },
    },
  },
};

/**
 * The connection selection under `Infinite` pagination (§6.8): the mergeable fields carry the
 * direction-specific `updates` metadata the writer honours.
 */
export const infiniteConnectionSelection: SubscriptionSelection = {
  fields: {
    ...connectionSelection.fields,
    edges: { ...edgesField(), updates: ['append'] },
    pageInfo: {
      ...pageInfoField(),
      selection: {
        fields: {
          ...pageInfoField().selection?.fields,
          startCursor: { ...pageInfoSubField('startCursor'), updates: ['prepend'] },
          hasPreviousPage: { ...pageInfoSubField('hasPreviousPage'), updates: ['prepend'] },
          endCursor: { ...pageInfoSubField('endCursor'), updates: ['append'] },
          hasNextPage: { ...pageInfoSubField('hasNextPage'), updates: ['append'] },
        },
      },
    },
  },
};

/** One field of the connection selection, by response key. */
function connectionField(name: string): FieldSpec {
  const field = connectionSelection.fields?.[name];
  if (!field) {
    throw new Error(`fixture: connectionSelection has no ${name} field`);
  }
  return field;
}

function edgesField(): FieldSpec {
  return connectionField('edges');
}

function pageInfoField(): FieldSpec {
  return connectionField('pageInfo');
}

/** One pageInfo sub-field, by response key. */
function pageInfoSubField(name: string): FieldSpec {
  const field = pageInfoField().selection?.fields?.[name];
  if (!field) {
    throw new Error(`fixture: pageInfo has no ${name} field`);
  }
  return field;
}

/** The `Info` document's `species(id: $id, delay: 500)` field. */
export const speciesSelection: SubscriptionSelection = {
  fields: {
    ...typename(),
    id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    pokedexNumber: { type: 'Int', modifiers: 'Int!', keyRaw: 'pokedexNumber', visible: true },
    flavor_text: { type: 'String', modifiers: 'String!', keyRaw: 'flavor_text', visible: true },
    favorite: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'favorite', visible: true },
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: speciesPreviewSelection,
    },
    moves: {
      type: 'SpeciesMoveConnection',
      modifiers: 'SpeciesMoveConnection!',
      keyRaw: 'moves(first: 1, after: null, last: null, before: null)',
      nullable: false,
      visible: true,
      pagination: {
        path: ['species', 'moves'],
        method: 'cursor',
        mode: 'SinglePage',
        pageSize: 1,
        embedded: false,
        targetType: 'Species',
        paginated: true,
        direction: 'both',
        supportsForward: true,
        supportsBackward: false,
      },
      selection: connectionSelection,
    },
  },
  fragments: { SpriteInfo: { arguments: {} }, SpeciesPreview: { arguments: {} } },
};

/** The document-level selection: one root field, `species(id: $id, delay: 500)`. */
export const infoSelection: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id, delay: 500)',
      nullable: true,
      visible: true,
      selection: speciesSelection,
    },
  },
};

/** `favorites @list(name: "FavoriteSpecies") { id name }` on the root. */
export const favoritesList: ListSpec = {
  name: 'FavoriteSpecies',
  connection: false,
  type: 'Species',
};

export const favoritesSelection: SubscriptionSelection = {
  fields: {
    favorites: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'favorites',
      visible: true,
      list: favoritesList,
      filters: {},
      selection: {
        fields: {
          ...typename(),
          id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

/** The paginated connection field with the `::paginated` key the Infinite mode writes under. */
export function infiniteMovesField(): FieldSpec {
  return {
    ...movesField(),
    keyRaw: 'moves(first: 1)::paginated',
    selection: infiniteConnectionSelection,
  };
}

/** The `moves` field spec of the `Info` document (throws when the fixture is edited wrong). */
export function movesField(): FieldSpec {
  const moves = speciesSelection.fields?.['moves'];
  if (!moves) {
    throw new Error('fixture: speciesSelection has no moves field');
  }
  return moves;
}

/** The `species` root field spec of the `Info` document. */
export function speciesField(): FieldSpec {
  const species = infoSelection.fields?.['species'];
  if (!species) {
    throw new Error('fixture: infoSelection has no species field');
  }
  return species;
}

/** The `Info` document handle `cursorHandlers` receives. */
export function infoArtifact(): Artifact<'query'> {
  return {
    name: 'Info',
    kind: 'query',
    hash: 'info-hash',
    raw: 'query Info($id: Int!) { species(id: $id) { id } }',
    rootType: 'Query',
    selection: infoSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
    refetch: {
      path: ['species', 'moves'],
      method: 'cursor',
      mode: 'SinglePage',
      pageSize: 1,
      embedded: false,
      targetType: 'Species',
      paginated: true,
      direction: 'both',
    },
  };
}

/** The same `Info` handle with no `refetch` spec at all. */
export function infoArtifactWithoutRefetch(): Artifact<'query'> {
  const { refetch, ...rest } = infoArtifact();
  void refetch;
  return rest;
}

/** The same document under `Infinite` pagination (one `::paginated` connection record). */
export function infiniteArtifact(): Artifact<'query'> {
  const artifact = infoArtifact();
  return {
    ...artifact,
    selection: {
      fields: {
        species: {
          ...speciesField(),
          selection: {
            ...speciesSelection,
            fields: { ...speciesSelection.fields, moves: infiniteMovesField() },
          },
        },
      },
    },
    refetch: {
      path: ['species', 'moves'],
      method: 'cursor',
      mode: 'Infinite',
      pageSize: 1,
      embedded: false,
      targetType: 'Species',
      paginated: true,
      direction: 'both',
    },
  };
}

/** A `Species` payload with an embedded `sprites`, a keyed `evolution_chain` and a connection. */
export function speciesPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    __typename: 'Species',
    id: 1,
    name: 'Bulbasaur',
    pokedexNumber: 1,
    flavor_text: 'Dex 1.',
    favorite: true,
    sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
    evolution_chain: [
      {
        __typename: 'Species',
        id: 1,
        name: 'Bulbasaur',
        pokedexNumber: 1,
        sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
      },
      {
        __typename: 'Species',
        id: 2,
        name: 'Ivysaur',
        pokedexNumber: 2,
        sprites: { __typename: 'SpeciesSprites', front: 'front-2.png', back: 'back-2.png' },
      },
    ],
    moves: movesPayload('0', { hasNextPage: true, hasPreviousPage: false }),
    ...overrides,
  };
}

/** One page of `moves(first: 1, after: <cursor>)`: a single edge around one embedded move. */
export function movesPayload(
  cursor: string,
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean },
  moveName = 'tackle',
): Record<string, unknown> {
  return {
    __typename: 'SpeciesMoveConnection',
    edges: [
      {
        __typename: 'SpeciesMoveEdge',
        cursor,
        node: {
          __typename: 'SpeciesMove',
          learned_at: 1,
          method: 'level-up',
          move: { __typename: 'Move', name: moveName, power: 40 },
        },
      },
    ],
    pageInfo: {
      __typename: 'PageInfo',
      startCursor: cursor,
      endCursor: cursor,
      hasNextPage: pageInfo.hasNextPage,
      hasPreviousPage: pageInfo.hasPreviousPage,
    },
  };
}

/** The `Info` payload for one species; `moves` is the page for `cursor`. */
export function infoPayload(
  options: {
    cursor?: string;
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
    moveName?: string;
    id?: number;
  } = {},
): Record<string, unknown> {
  const {
    cursor = '0',
    hasNextPage = true,
    hasPreviousPage = false,
    moveName = 'tackle',
    id = 1,
  } = options;
  return {
    species: speciesPayload({
      id,
      moves: movesPayload(cursor, { hasNextPage, hasPreviousPage }, moveName),
    }),
  };
}

/** The id `computeID` + the writer produce for the PoC's paginated connection record. */
export function connectionId(parent: RecordId, keyRaw: string): RecordId {
  return `SpeciesMoveConnection:${parent}:${keyRaw}`;
}

/** The page variables a `loadNextPage()` builds for the fixture's connection. */
export function pageVariables(variables: Variables, cursor: string | null): Variables {
  return { ...variables, first: 1, after: cursor, last: null, before: null };
}

/** A `ConnectionSnapshot` literal, used to assert a stored page round-trips. */
export function connectionSnapshot(
  ids: readonly RecordId[],
  cursor: string,
  overrides: Partial<ConnectionSnapshot> = {},
): ConnectionSnapshot {
  return {
    path: ['species', 'moves'],
    ids,
    edges: [{ cursor, id: ids[0] ?? '' }],
    pageInfo: { startCursor: cursor, endCursor: cursor, hasNextPage: true, hasPreviousPage: false },
    complete: true,
    ...overrides,
  };
}
