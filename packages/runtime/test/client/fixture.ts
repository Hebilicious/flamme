/**
 * The client slice's fixtures: a hand-written projection of the §3.3 `Info` document (with the
 * `@loading` metadata, a `SinglePage` `@paginate` connection and a `@list`), the `Favorites`
 * document and the `ToggleFavorite` mutation that toggles the `FavoriteSpecies` list.
 *
 * The payload builders reuse the cache slice's fixture (`../cache/fixture.js`) so the shapes the
 * writer and the client see are the ones the cache was tested against.
 */
import type {
  Artifact,
  CacheConfig,
  FieldSpec,
  SubscriptionSelection,
  Variables,
} from '../../src/index.js';
import { movesPayload, speciesPayload as cacheSpeciesPayload } from '../cache/fixture.js';

/** Key configuration: `Species` by `id`, `Move` by `name`, everything else by the default `id`. */
export const CONFIG: CacheConfig = {
  keys: { Species: ['id'], Move: ['name'] },
  defaultKeys: ['id'],
};

/** The key configuration as a non-optional value (the `ClientConfig` fields are optional). */
export const KEYS: Readonly<Record<string, readonly string[]>> = {
  Species: ['id'],
  Move: ['name'],
};
export const DEFAULT_KEYS: readonly string[] = ['id'];

/** Root fields live under this fixed record id (§6.1). */
export const ROOT = '_ROOT_';
export const SPECIES_1 = 'Species:1';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const scalar = (type: string, keyRaw: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({
  type,
  modifiers: `${type}!`,
  keyRaw,
  visible: true,
  loading: { kind: 'value' },
  ...extra,
});

/* ------------------------------------------------------------------ fragment: SpriteInfo */

/** `fragment SpriteInfo on Species { id name sprites { front } }`. */
export const spriteInfoSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: scalar('ID', 'id'),
    name: scalar('String', 'name'),
    sprites: {
      type: 'SpeciesSprites',
      modifiers: 'SpeciesSprites',
      keyRaw: 'sprites',
      visible: true,
      loading: { kind: 'continue' },
      selection: {
        fields: {
          __typename: TYPENAME,
          front: scalar('String', 'front'),
          back: scalar('String', 'back'),
        },
      },
    },
  },
};

/* ------------------------------------------------------------------------- the connection */

/** `moves(first: 1, after: $after, last: null, before: $before) @paginate(SinglePage)`. */
export const connectionSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    edges: {
      type: 'SpeciesMoveEdge',
      modifiers: '[SpeciesMoveEdge!]!',
      keyRaw: 'edges',
      visible: true,
      // `@loading(count: 3)` on the list: three placeholder entries while the page is missing
      loading: { kind: 'value', list: { depth: 1, count: 3 } },
      selection: {
        fields: {
          __typename: TYPENAME,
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
            loading: { kind: 'continue' },
            selection: {
              fields: {
                __typename: TYPENAME,
                learned_at: scalar('Int', 'learned_at'),
                method: scalar('String', 'method'),
                move: {
                  type: 'Move',
                  modifiers: 'Move',
                  keyRaw: 'move',
                  visible: true,
                  loading: { kind: 'continue' },
                  selection: {
                    fields: {
                      __typename: TYPENAME,
                      name: scalar('String', 'name'),
                      power: scalar('Int', 'power'),
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    pageInfo: {
      type: 'PageInfo',
      modifiers: 'PageInfo!',
      keyRaw: 'pageInfo',
      visible: true,
      loading: { kind: 'continue' },
      selection: {
        fields: {
          __typename: TYPENAME,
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
          hasNextPage: scalar('Boolean', 'hasNextPage'),
          hasPreviousPage: scalar('Boolean', 'hasPreviousPage'),
        },
      },
    },
  },
};

/** The connection's `edges` field, non-optional for the fixtures that rebuild the selection. */
function edgesField(): FieldSpec {
  const field = connectionSelection.fields?.['edges'];
  if (field === undefined) {
    throw new Error('fixture: connectionSelection has no edges field');
  }
  return field;
}

/** The document's `species` field, non-optional for the fixtures that rebuild the selection. */
function speciesField(): FieldSpec {
  const field = infoSelection.fields?.['species'];
  if (field === undefined) {
    throw new Error('fixture: infoSelection has no species field');
  }
  return field;
}

const movesField = (): FieldSpec => ({
  type: 'SpeciesMoveConnection',
  modifiers: 'SpeciesMoveConnection!',
  keyRaw: 'moves(first: 1, after: $after, last: null, before: $before)',
  nullable: false,
  visible: true,
  loading: { kind: 'continue' },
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
    supportsBackward: true,
  },
  selection: connectionSelection,
});

/* ------------------------------------------------------------------------------ documents */

const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: scalar('ID', 'id'),
    name: scalar('String', 'name'),
    pokedexNumber: scalar('Int', 'pokedexNumber'),
    favorite: scalar('Boolean', 'favorite'),
    sprites: {
      type: 'SpeciesSprites',
      modifiers: 'SpeciesSprites',
      keyRaw: 'sprites',
      // the spread's fields are inlined into the parent and masked out of its result
      visible: false,
      loading: { kind: 'continue' },
      selection: {
        fields: {
          __typename: TYPENAME,
          front: scalar('String', 'front'),
          back: scalar('String', 'back'),
        },
      },
    },
    moves: movesField(),
  },
  fragments: { SpriteInfo: { arguments: {}, loading: true } },
};

export const infoSelection: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id, delay: 500)',
      nullable: true,
      visible: true,
      loading: { kind: 'continue' },
      selection: speciesSelection,
    },
  },
};

/** The masked result of `Info`: `species` plus the injected ` $fragments` marker. */
export interface SpeciesData {
  readonly __typename?: string;
  readonly id?: number;
  readonly name?: string;
  readonly favorite?: boolean;
  readonly sprites?: { readonly front?: string } | null;
  readonly moves?: MovesData | null;
}

export interface MovesData {
  readonly edges?: readonly unknown[];
  readonly pageInfo?: { readonly hasNextPage?: boolean; readonly hasPreviousPage?: boolean };
}

export interface InfoData {
  readonly species: SpeciesData | null;
}

/** `favorites @list(name: "FavoriteSpecies") { id name favorite }`. */
export const favoritesSelection: SubscriptionSelection = {
  fields: {
    favorites: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'favorites',
      visible: true,
      list: { name: 'FavoriteSpecies', connection: false, type: 'Species' },
      filters: {},
      selection: {
        fields: {
          __typename: TYPENAME,
          id: scalar('ID', 'id'),
          name: scalar('String', 'name'),
          favorite: scalar('Boolean', 'favorite'),
        },
      },
      loading: { kind: 'value', list: { depth: 1, count: 2 } },
    },
  },
};

export interface FavoritesData {
  readonly favorites: readonly SpeciesData[] | null;
}

/** `toggleFavorite(id: $id) { species { id name favorite ...FavoriteSpecies_toggle } }`. */
export const toggleSelection: SubscriptionSelection = {
  fields: {
    toggleFavorite: {
      type: 'ToggleFavoritePayload',
      modifiers: 'ToggleFavoritePayload',
      keyRaw: 'toggleFavorite(id: $id)',
      nullable: true,
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species',
            nullable: true,
            visible: true,
            // the `...FavoriteSpecies_toggle` spread sits inside `species`, so the compiler records
            // the operation on this field (§7.4)
            operations: [
              { action: 'toggle', list: 'FavoriteSpecies', position: 'last', target: 'single' },
            ],
            selection: {
              fields: {
                __typename: TYPENAME,
                id: scalar('ID', 'id'),
                name: scalar('String', 'name'),
                favorite: scalar('Boolean', 'favorite'),
              },
            },
          },
        },
      },
    },
  },
};

export interface ToggleData {
  readonly toggleFavorite: { readonly species: SpeciesData | null } | null;
}

/** `query Info($id: Int! = 1) @loading { … }` — the document-level loading cascade of §7.1. */
export function infoArtifact(): Artifact<'query', InfoData> {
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
    enableLoadingState: 'global',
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

/** The same document under `Infinite` pagination: one `::paginated` connection, `updates` append. */
export function infiniteInfoArtifact(): Artifact<'query', InfoData> {
  const artifact = infoArtifact();
  const species = speciesField();
  const infiniteSelection: SubscriptionSelection = {
    fields: {
      ...connectionSelection.fields,
      edges: { ...edgesField(), updates: ['append'] },
    },
  };
  const moves: FieldSpec = {
    ...movesField(),
    keyRaw: 'moves(first: 1)::paginated',
    selection: infiniteSelection,
  };
  return {
    ...artifact,
    hash: 'info-infinite-hash',
    selection: {
      fields: {
        species: {
          ...species,
          selection: {
            ...species.selection,
            fields: { ...species.selection?.fields, moves },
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

/** The same document with no baked policy: `config.cachePolicy` decides (§5.5). */
export function infoArtifactWithoutPolicy(): Artifact<'query', InfoData> {
  const { policy, ...rest } = infoArtifact();
  void policy;
  return rest;
}

/** The same document with `@loading` stripped: a store that must never show a frame. */
export function infoArtifactWithoutLoading(): Artifact<'query', InfoData> {
  const { enableLoadingState, ...rest } = infoArtifact();
  void enableLoadingState;
  return rest;
}

export function favoritesArtifact(): Artifact<'query', FavoritesData> {
  return {
    name: 'Favorites',
    kind: 'query',
    hash: 'favorites-hash',
    raw: 'query Favorites { favorites { id name } }',
    rootType: 'Query',
    selection: favoritesSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
  };
}

export function toggleFavoriteArtifact(): Artifact<'mutation', ToggleData> {
  return {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: 'toggle-hash',
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    rootType: 'Mutation',
    selection: toggleSelection,
    stripVariables: [],
    pluginData: {},
  };
}

/** The same selection with the field-level `operations` removed (the artifact-level variant). */
function toggleSelectionWithoutFieldOperations(): SubscriptionSelection {
  const payload = toggleSelection.fields?.['toggleFavorite'];
  const species = payload?.selection?.fields?.['species'];
  if (payload === undefined || species === undefined) {
    return toggleSelection;
  }
  const { operations, ...rest } = species;
  void operations;
  const fields: Record<string, FieldSpec> = { ...payload.selection?.fields, species: rest };
  return {
    fields: {
      toggleFavorite: { ...payload, selection: { fields } },
    },
  };
}

/** A mutation whose operation is recorded at the artifact level with an explicit payload path. */
export function toggleFavoriteArtifactWithPath(): Artifact<'mutation', ToggleData> {
  const artifact = toggleFavoriteArtifact();
  return {
    ...artifact,
    selection: toggleSelectionWithoutFieldOperations(),
    hash: 'toggle-path-hash',
    raw: 'mutation ToggleFavoritePath($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    operations: [
      {
        action: 'insert',
        list: 'FavoriteSpecies',
        position: 'first',
        path: ['toggleFavorite', 'species'],
      },
    ],
  };
}

/** A mutation that names a list that was never registered (§12.2 FLM4003). */
export function unknownListArtifact(): Artifact<'mutation', ToggleData> {
  const artifact = toggleFavoriteArtifact();
  return {
    ...artifact,
    name: 'ToggleUnknown',
    hash: 'toggle-unknown-hash',
    raw: 'mutation ToggleUnknown($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    operations: [{ action: 'insert', list: 'NoSuchList', path: ['toggleFavorite', 'species'] }],
  };
}

export function spriteInfoArtifact(): Artifact<'fragment', SpeciesData, unknown, string> {
  return {
    name: 'SpriteInfo',
    kind: 'fragment',
    hash: 'sprite-info-hash',
    raw: 'fragment SpriteInfo on Species { name sprites { front } }',
    rootType: 'Species',
    selection: spriteInfoSelection,
    stripVariables: [],
    pluginData: {},
  };
}

/* ------------------------------------------------------------------------------- payloads */

export function infoPayload(
  options: {
    id?: number;
    cursor?: string;
    hasNextPage?: boolean;
    hasPreviousPage?: boolean;
    moveName?: string;
    favorite?: boolean;
    name?: string;
  } = {},
): Record<string, unknown> {
  const {
    id = 1,
    cursor = '0',
    hasNextPage = true,
    hasPreviousPage = false,
    moveName = 'tackle',
    favorite = false,
    name = 'Bulbasaur',
  } = options;
  return {
    species: cacheSpeciesPayload({
      id,
      favorite,
      name,
      moves: movesPayload(cursor, { hasNextPage, hasPreviousPage }, moveName),
    }),
  };
}

export function favoritesPayload(ids: readonly number[] = [1, 2]): Record<string, unknown> {
  return { favorites: ids.map((id) => cacheSpeciesPayload({ id, name: `Species ${id}` })) };
}

export function togglePayload(id = 1, favorite = true): Record<string, unknown> {
  return {
    toggleFavorite: {
      __typename: 'ToggleFavoritePayload',
      species: { __typename: 'Species', id, favorite, name: `Species ${id}` },
    },
  };
}

export const INFO_VARIABLES: Variables = { id: 1 };

/** The page variables `loadNextPage` builds (`first`, `after`; §6.8). */
export function nextPageVariables(after: string | null, id = 1): Variables {
  return { id, first: 1, after, last: null, before: null };
}

/** The page variables `loadPreviousPage` builds (`last`, `before`; §6.8). */
export function previousPageVariables(before: string | null, id = 1): Variables {
  return { id, first: null, after: null, last: 1, before };
}
