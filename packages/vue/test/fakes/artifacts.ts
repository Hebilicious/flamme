/**
 * Hand-written stand-ins for the generated artifact modules (§3.3, §3.4).
 *
 * The Vue layer's tests must not depend on `@houdini-vue/core` (D1) or on the compiler's generated
 * tree, so the four documents this suite needs are declared here with the same shapes the emitter
 * produces (`packages/core/test/golden/tree/artifacts/*.golden`): the same ` $fragments` spreads, the
 * same `loading` metadata, the same `pagination`/`refetch` metadata and the same `$key`/`$result`
 * types. They are deliberately *data*, not types, for everything the runtime reads.
 */
import type {
  Artifact,
  FieldSpec,
  FragmentRef,
  LoadingType,
  PaginationSpec,
  RefetchSpec,
  SubscriptionSelection,
  Variables,
} from '@houdini-vue/runtime';

/* ------------------------------------------------------------------------------- type fixtures */

/** The frame discriminant (§8.7): `undefined` on a loaded branch, `true` on a frame. */
export interface FrameKey {
  readonly ' $loadingFrame'?: undefined;
}

/** The masked marker a parent must carry to hand `SpriteInfo` to a child (§8.9, the emitter's `$key`). */
export interface SpriteInfo$key {
  readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
}

/** What the component that declares `SpriteInfo` may read (§3.4). */
export interface SpriteInfo$data extends FrameKey {
  readonly id: LoadingType | number;
  readonly name: LoadingType | string;
  readonly sprites: { readonly front: LoadingType | string };
}

/** The masked marker a parent must carry to hand `SpeciesPreview` to a child. */
export interface SpeciesPreview$key {
  readonly ' $fragments': {
    readonly SpeciesPreview: FragmentRef;
    readonly SpriteInfo: FragmentRef;
  };
}

/** What the component that declares `SpeciesPreview` may read; its own spread is in the marker. */
export interface SpeciesPreview$data extends FrameKey {
  readonly id: LoadingType | number;
  readonly name: LoadingType | string;
  readonly pokedexNumber: LoadingType | number;
  readonly ' $fragments': { readonly SpriteInfo: FragmentRef };
}

/** A one-field fragment, used by the granularity tests. */
export interface NameOnly$key {
  readonly ' $fragments': { readonly NameOnly: FragmentRef };
}

/** The `NameOnly` fragment's own view. */
export interface NameOnly$data extends FrameKey {
  readonly id: LoadingType | number;
  readonly name: LoadingType | string;
}

/** The moves connection as the loaded branch sees it. */
export interface LoadedMoves {
  readonly edges: readonly {
    readonly node: { readonly id: string; readonly name: string };
  }[];
}

/** The moves connection as a frame sees it: `@loading(count: 1)` puts one placeholder in `edges`. */
export interface LoadingMoves {
  readonly edges: readonly LoadingType[];
}

/** The loaded branch of a species selection, masked. */
export interface LoadedSpecies extends FrameKey {
  readonly id: number;
  readonly name: string;
  readonly pokedexNumber: number;
  readonly favorite: boolean;
  readonly moves: LoadedMoves;
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
    readonly SpeciesPreview: FragmentRef;
  };
}

/** The loading frame of the same selection (§8.7): placeholders at every leaf, refs preserved. */
export interface LoadingSpecies {
  readonly id: LoadingType;
  readonly name: LoadingType;
  readonly pokedexNumber: LoadingType;
  readonly favorite: LoadingType;
  readonly moves: LoadingMoves;
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
    readonly SpeciesPreview: FragmentRef;
  };
  readonly ' $loadingFrame': true;
}

/** `Info$result`: the union the parent's `useQuery` data is (the parent narrows with `isLoaded`). */
export type Info$result =
  | { readonly species: LoadedSpecies | null }
  | { readonly species: LoadingSpecies };

/** `MovesQuery$result`: the paginated selection, loaded only (the frame branch is not exercised here). */
export interface MovesQuery$result {
  readonly species: {
    readonly id: number;
    readonly moves: {
      readonly edges: readonly {
        readonly node: { readonly id: string; readonly name: string };
      }[];
      readonly pageInfo: {
        readonly startCursor: string | null;
        readonly endCursor: string | null;
        readonly hasNextPage: boolean;
        readonly hasPreviousPage: boolean;
      };
    };
  } | null;
}

/** `ToggleFavorite$result` (the mutation payload is the species itself, as in the PoC schema). */
export interface ToggleFavorite$result {
  readonly toggleFavorite: { readonly id: number; readonly favorite: boolean };
}

/** `SpeciesFavoriteToggled$result`. */
export interface SpeciesFavoriteToggled$result {
  readonly speciesFavoriteToggled: { readonly id: number; readonly favorite: boolean };
}

/* ---------------------------------------------------------------------------------- selections */

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

/** A visible scalar leaf under `@loading` (`LoadingType | T` per §9.2). */
function leaf(type: string, modifiers: string, keyRaw: string): FieldSpec {
  return { type, modifiers, keyRaw, visible: true, loading: { kind: 'value' } };
}

/** A visible composite that keeps its own selection. */
function composite(
  type: string,
  modifiers: string,
  keyRaw: string,
  selection: SubscriptionSelection,
  extra: Partial<FieldSpec> = {},
): FieldSpec {
  return { type, modifiers, keyRaw, visible: true, selection, loading: { kind: 'continue' }, ...extra };
}

const spritesSelection: SubscriptionSelection = {
  fields: { __typename: TYPENAME, front: leaf('String', 'String!', 'front') },
};

const moveNodeSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('ID', 'ID!', 'id'),
    name: leaf('String', 'String!', 'name'),
  },
};

const moveEdgeSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    cursor: { type: 'String', modifiers: 'String!', keyRaw: 'cursor' },
    node: {
      type: 'SpeciesMove',
      modifiers: 'SpeciesMove!',
      keyRaw: 'node',
      visible: true,
      selection: moveNodeSelection,
    },
  },
};

const pageInfoSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    startCursor: { type: 'String', modifiers: 'String', keyRaw: 'startCursor', visible: true },
    endCursor: { type: 'String', modifiers: 'String', keyRaw: 'endCursor', visible: true },
    hasNextPage: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'hasNextPage', visible: true },
    hasPreviousPage: { type: 'Boolean', modifiers: 'Boolean!', keyRaw: 'hasPreviousPage', visible: true },
  },
};

const movesSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    edges: {
      type: 'SpeciesMoveEdge',
      modifiers: '[SpeciesMoveEdge!]!',
      keyRaw: 'edges',
      visible: true,
      // the compiler's Infinite-pagination merge metadata lives on the connection's list field
      updates: ['append', 'prepend'],
      // `@loading(count: 1)`: one placeholder edge (§7.2, §8.7)
      loading: { kind: 'value', list: { depth: 1, count: 1 } },
      selection: moveEdgeSelection,
    },
    pageInfo: {
      type: 'PageInfo',
      modifiers: 'PageInfo!',
      keyRaw: 'pageInfo',
      visible: true,
      selection: pageInfoSelection,
    },
  },
};

const pagination: PaginationSpec = {
  path: ['species', 'moves'],
  method: 'cursor',
  mode: 'Infinite',
  pageSize: 2,
  embedded: false,
  targetType: 'Query',
  paginated: true,
  direction: 'forward',
  supportsForward: true,
  supportsBackward: false,
};

const refetch: RefetchSpec = {
  path: ['species', 'moves'],
  method: 'cursor',
  mode: 'Infinite',
  pageSize: 2,
  embedded: false,
  targetType: 'Query',
  paginated: true,
  direction: 'forward',
};

/** The query's `species` field: the parent's own fields plus both spreads. */
const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('ID', 'ID!', 'id'),
    name: leaf('String', 'String!', 'name'),
    pokedexNumber: leaf('Int', 'Int!', 'pokedexNumber'),
    favorite: leaf('Boolean', 'Boolean!', 'favorite'),
    sprites: composite('SpeciesSprites', 'SpeciesSprites!', 'sprites', spritesSelection),
    moves: composite('SpeciesMoveConnection', 'SpeciesMoveConnection!', 'moves::paginated', movesSelection, {
      pagination,
      updates: ['append', 'prepend'],
    }),
  },
  fragments: {
    SpriteInfo: { arguments: {}, loading: true },
    SpeciesPreview: { arguments: {}, loading: true },
  },
};

/* ----------------------------------------------------------------------------------- artifacts */

function artifact<K extends Artifact['kind'], TData, TInput, TKey = never>(document: {
  name: string;
  kind: K;
  hash: string;
  raw: string;
  rootType: string;
  selection: SubscriptionSelection;
  refetch?: RefetchSpec;
  enableLoadingState?: 'local' | 'global';
}): Artifact<K, TData, TInput, TKey> {
  return {
    name: document.name,
    kind: document.kind,
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    stripVariables: [],
    pluginData: {},
    ...(document.refetch === undefined ? {} : { refetch: document.refetch }),
    ...(document.enableLoadingState === undefined
      ? {}
      : { enableLoadingState: document.enableLoadingState }),
  };
}

/** `fragment SpriteInfo on Species @loading { name sprites { front } }` (§3.4). */
export const SpriteInfo: Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key> = artifact({
  name: 'SpriteInfo',
  kind: 'fragment',
  hash: 'hash-sprite-info',
  raw: 'fragment SpriteInfo on Species {\n    name\n    sprites {\n        front\n    }\n}\n',
  rootType: 'Species',
  enableLoadingState: 'global',
  selection: {
    fields: {
      __typename: TYPENAME,
      id: leaf('ID', 'ID!', 'id'),
      name: leaf('String', 'String!', 'name'),
      sprites: composite('SpeciesSprites', 'SpeciesSprites!', 'sprites', spritesSelection),
    },
  },
});

/** `fragment SpeciesPreview on Species @loading { name pokedexNumber ...SpriteInfo }` (§8.4 nesting). */
export const SpeciesPreview: Artifact<'fragment', SpeciesPreview$data, never, SpeciesPreview$key> =
  artifact({
    name: 'SpeciesPreview',
    kind: 'fragment',
    hash: 'hash-species-preview',
    raw: 'fragment SpeciesPreview on Species {\n    name\n    pokedexNumber\n    ...SpriteInfo\n}\n',
    rootType: 'Species',
    enableLoadingState: 'global',
    selection: {
      fields: {
        __typename: TYPENAME,
        id: leaf('ID', 'ID!', 'id'),
        name: leaf('String', 'String!', 'name'),
        pokedexNumber: leaf('Int', 'Int!', 'pokedexNumber'),
      },
      fragments: { SpriteInfo: { arguments: {}, loading: true } },
    },
  });

/** A one-field fragment, so a granularity test can prove a write outside it wakes nobody. */
export const NameOnly: Artifact<'fragment', NameOnly$data, never, NameOnly$key> = artifact({
  name: 'NameOnly',
  kind: 'fragment',
  hash: 'hash-name-only',
  raw: 'fragment NameOnly on Species {\n    name\n}\n',
  rootType: 'Species',
  enableLoadingState: 'global',
  selection: {
    fields: { __typename: TYPENAME, id: leaf('ID', 'ID!', 'id'), name: leaf('String', 'String!', 'name') },
  },
});

/** `query Info($id: Int!) { species(id: $id) { … } }` (§3.3). */
export const Info: Artifact<'query', Info$result, { id: number }> = artifact({
  name: 'Info',
  kind: 'query',
  hash: 'hash-info',
  raw: 'query Info($id: Int!) {\n    species(id: $id) {\n        ...SpeciesPreview\n        ...SpriteInfo\n    }\n}\n',
  rootType: 'Query',
  enableLoadingState: 'global',
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        visible: true,
        nullable: true,
        loading: { kind: 'continue' },
        selection: speciesSelection,
      },
    },
  },
});

/** A paginated query: `moves` carries `@paginate` and the artifact carries the `refetch` spec. */
export const MovesQuery: Artifact<'query', MovesQuery$result, { id: number }> = artifact({
  name: 'MovesQuery',
  kind: 'query',
  hash: 'hash-moves-query',
  raw: 'query MovesQuery($id: Int!) {\n    species(id: $id) {\n        moves @paginate {\n            edges {\n                node {\n                    name\n                }\n            }\n        }\n    }\n}\n',
  rootType: 'Query',
  refetch,
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        visible: true,
        loading: { kind: 'continue' },
        selection: {
          fields: {
            __typename: TYPENAME,
            id: leaf('ID', 'ID!', 'id'),
            moves: composite('SpeciesMoveConnection', 'SpeciesMoveConnection!', 'moves::paginated', movesSelection, {
              pagination,
              updates: ['append', 'prepend'],
            }),
          },
        },
      },
    },
  },
});

/** `mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { id favorite } }` (the PoC payload). */
export const ToggleFavorite: Artifact<'mutation', ToggleFavorite$result, { id: number }> = artifact({
  name: 'ToggleFavorite',
  kind: 'mutation',
  hash: 'hash-toggle-favorite',
  raw: 'mutation ToggleFavorite($id: Int!) {\n    toggleFavorite(id: $id) {\n        id\n        favorite\n    }\n}\n',
  rootType: 'Mutation',
  selection: {
    fields: {
      __typename: TYPENAME,
      toggleFavorite: {
        type: 'Species',
        modifiers: 'Species!',
        keyRaw: 'toggleFavorite(id: $id)',
        visible: true,
        selection: {
          fields: { __typename: TYPENAME, id: leaf('ID', 'ID!', 'id'), favorite: leaf('Boolean', 'Boolean!', 'favorite') },
        },
      },
    },
  },
});

/** `subscription SpeciesFavoriteToggled($id: Int!) { speciesFavoriteToggled(id: $id) { id favorite } }`. */
export const SpeciesFavoriteToggled: Artifact<
  'subscription',
  SpeciesFavoriteToggled$result,
  { id: number }
> = artifact({
  name: 'SpeciesFavoriteToggled',
  kind: 'subscription',
  hash: 'hash-species-favorite-toggled',
  raw: 'subscription SpeciesFavoriteToggled($id: Int!) {\n    speciesFavoriteToggled(id: $id) {\n        id\n        favorite\n    }\n}\n',
  rootType: 'Subscription',
  selection: {
    fields: {
      __typename: TYPENAME,
      speciesFavoriteToggled: {
        type: 'Species',
        modifiers: 'Species!',
        keyRaw: 'speciesFavoriteToggled(id: $id)',
        visible: true,
        selection: {
          fields: { __typename: TYPENAME, id: leaf('ID', 'ID!', 'id'), favorite: leaf('Boolean', 'Boolean!', 'favorite') },
        },
      },
    },
  },
});

/** The variables every fixture operation above is called with. */
export const defaultVariables: Variables = { id: 1 };

/** Registers every fragment selection with a cache, so a payload writes through the spreads (§3.5). */
export function registerFragments(cache: {
  registerFragment(name: string, selection: SubscriptionSelection): void;
}): void {
  cache.registerFragment('SpriteInfo', SpriteInfo.selection);
  cache.registerFragment('SpeciesPreview', SpeciesPreview.selection);
  cache.registerFragment('NameOnly', NameOnly.selection);
}

/** A complete `species(id: 1)` payload, which tests trim to build partial states. */
export function speciesPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    __typename: 'Species',
    id: 1,
    name: 'Bulbasaur',
    pokedexNumber: 1,
    favorite: false,
    sprites: { __typename: 'SpeciesSprites', front: '/bulbasaur.png' },
    moves: {
      __typename: 'SpeciesMoveConnection',
      edges: [
        {
          __typename: 'SpeciesMoveEdge',
          cursor: 'c1',
          node: { __typename: 'SpeciesMove', id: 'm1', name: 'Tackle' },
        },
        {
          __typename: 'SpeciesMoveEdge',
          cursor: 'c2',
          node: { __typename: 'SpeciesMove', id: 'm2', name: 'Growl' },
        },
      ],
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: 'c1',
        endCursor: 'c2',
        hasNextPage: true,
        hasPreviousPage: false,
      },
    },
    ...overrides,
  };
}

/**
 * The species payload with `moves` absent: the `@loading(cascade: continue)` state where the composite
 * has resolved but one nested field is still a placeholder (§7.1, §8.7 property 1).
 */
export function speciesWithoutMoves(): Record<string, unknown> {
  const { moves, ...rest } = speciesPayload();
  void moves;
  return rest;
}

/** A `{ species: … }` payload for the `Info` root selection. */
export function infoPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { species: speciesPayload(overrides) };
}

/** A second page for `MovesQuery`, appended by `loadNextPage`. */
export function movesPagePayload(): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      moves: {
        __typename: 'SpeciesMoveConnection',
        edges: [
          {
            __typename: 'SpeciesMoveEdge',
            cursor: 'c3',
            node: { __typename: 'SpeciesMove', id: 'm3', name: 'Vine Whip' },
          },
        ],
        pageInfo: {
          __typename: 'PageInfo',
          startCursor: 'c3',
          endCursor: 'c3',
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
    },
  };
}
