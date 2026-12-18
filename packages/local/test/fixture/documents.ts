/**
 * The demo app's documents, written the way the compiler writes them (`apps/pokedex/.flamme/**`).
 *
 * They are hand-written rather than generated so the fixture is self-contained: an artifact is plain
 * data (name, hash, raw document, selection), which is exactly why the queue can persist one and
 * replay it after a reload without the app re-registering anything.
 *
 * The three documents are the Pokedex's own shape: a species query, the favourites list, and the
 * `ToggleFavorite` mutation whose `species` field carries the `FavoriteSpecies_toggle` list
 * operation, so a favourite toggles both the record's `favorite` field and the list's membership.
 */
import type { Artifact, FieldSpec, ListSpec, SubscriptionSelection } from '@flamme-graphql/runtime';

/** The masked result of the demo's `Info` query. */
export interface SpeciesData {
  readonly species: {
    readonly id: number;
    readonly pokedexNumber: number;
    readonly name: string;
    readonly favorite: boolean;
  } | null;
}

/** The `Info` document's variables. */
export interface SpeciesInput {
  readonly id: number;
}

/** The masked result of the demo's `Favorites` query. */
export interface FavoritesData {
  readonly favorites: readonly {
    readonly id: number;
    readonly name: string;
    readonly favorite: boolean;
  }[];
}

/** The masked result of the demo's `ToggleFavorite` mutation. */
export interface ToggleFavoriteData {
  readonly toggleFavorite: {
    readonly species: {
      readonly id: number;
      readonly favorite: boolean;
    } | null;
  } | null;
}

/** The `ToggleFavorite` document's variables. */
export interface ToggleFavoriteInput {
  readonly id: number;
}

/** The masked result of the demo's `SetName` mutation, the second writer used to prove ordering. */
export interface SetNameData {
  readonly setName: {
    readonly species: {
      readonly id: number;
      readonly name: string;
    } | null;
  } | null;
}

/** The `SetName` document's variables. */
export interface SetNameInput {
  readonly id: number;
  readonly name: string;
}

/** The list the favourites bar reads. */
export const FAVORITES_LIST: ListSpec = {
  name: 'FavoriteSpecies',
  type: 'Species',
  connection: false,
};

/** A visible leaf field of the species record. */
function field(type: string, modifiers: string, keyRaw: string): FieldSpec {
  return { type, modifiers, keyRaw, visible: true };
}

/** `Species.id`, the key field the record ids are built from. */
export const ID_FIELD: FieldSpec = field('Int', 'Int!', 'id');

/** `Species.name`. */
export const NAME_FIELD: FieldSpec = field('String', 'String!', 'name');

/** `Species.favorite`, the star the mutation rewrites. */
export const FAVORITE_FIELD: FieldSpec = field('Boolean', 'Boolean!', 'favorite');

/** The `Species` record's visible fields, in the order the documents read them. */
const SPECIES_FIELDS: Record<string, FieldSpec> = {
  id: ID_FIELD,
  pokedexNumber: field('Int', 'Int!', 'pokedexNumber'),
  name: NAME_FIELD,
  favorite: FAVORITE_FIELD,
};

/** `query Info($id: Int!) { species(id: $id, delay: 500) { … } }`. */
export function infoArtifact(): Artifact<'query', SpeciesData, SpeciesInput> {
  return {
    name: 'Info',
    kind: 'query',
    hash: 'demo-info-hash',
    raw: 'query Info($id: Int!) { species(id: $id, delay: 500) { id pokedexNumber name favorite } }',
    rootType: 'Query',
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id, delay: 500)',
          nullable: true,
          visible: true,
          selection: { fields: SPECIES_FIELDS },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

/** `query Favorites { favorites @list(name: "FavoriteSpecies") { id name favorite } }`. */
export function favoritesArtifact(): Artifact<'query', FavoritesData> {
  return {
    name: 'Favorites',
    kind: 'query',
    hash: 'demo-favorites-hash',
    raw: 'query Favorites { favorites @list(name: "FavoriteSpecies") { id name favorite } }',
    rootType: 'Query',
    selection: {
      fields: {
        favorites: {
          type: 'Species',
          modifiers: '[Species!]!',
          keyRaw: 'favorites',
          visible: true,
          list: FAVORITES_LIST,
          selection: { fields: { id: ID_FIELD, name: NAME_FIELD, favorite: FAVORITE_FIELD } },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };
}

/**
 * `mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }`.
 *
 * The `species` field carries the list operation the compiler emits for a `...FavoriteSpecies_toggle`
 * spread, which is what makes an offline toggle move the favourites bar.
 */
export function toggleFavoriteArtifact(): Artifact<
  'mutation',
  ToggleFavoriteData,
  ToggleFavoriteInput
> {
  const species: FieldSpec = {
    type: 'Species',
    modifiers: 'Species',
    keyRaw: 'species',
    nullable: true,
    visible: true,
    selection: { fields: { id: ID_FIELD, favorite: FAVORITE_FIELD } },
    operations: [
      { action: 'toggle', list: FAVORITES_LIST.name, position: 'last', target: 'single' },
    ],
  };
  const selection: SubscriptionSelection = {
    fields: {
      toggleFavorite: {
        type: 'ToggleFavoriteOutput',
        modifiers: 'ToggleFavoriteOutput!',
        keyRaw: 'toggleFavorite(id: $id)',
        visible: true,
        selection: { fields: { species } },
      },
    },
  };
  return {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: 'demo-toggle-favorite-hash',
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }',
    rootType: 'Mutation',
    selection,
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}

/**
 * `mutation SetName($id: Int!, $name: String!) { setName(id: $id, name: $name) { species { id name } } }`.
 *
 * A second writer on the same record, used by the ordering and conflict tests: it has no `@list`
 * operation, so its only effect is the `name` field.
 */
export function setNameArtifact(): Artifact<'mutation', SetNameData, SetNameInput> {
  const selection: SubscriptionSelection = {
    fields: {
      setName: {
        type: 'SetNameOutput',
        modifiers: 'SetNameOutput!',
        keyRaw: 'setName(id: $id, name: $name)',
        visible: true,
        selection: {
          fields: {
            species: {
              type: 'Species',
              modifiers: 'Species',
              keyRaw: 'species',
              nullable: true,
              visible: true,
              selection: { fields: { id: ID_FIELD, name: NAME_FIELD } },
            },
          },
        },
      },
    },
  };
  return {
    name: 'SetName',
    kind: 'mutation',
    hash: 'demo-set-name-hash',
    raw: 'mutation SetName($id: Int!, $name: String!) { setName(id: $id, name: $name) { species { id name } } }',
    rootType: 'Mutation',
    selection,
    stripVariables: [],
    pluginData: {},
    input: { fields: { id: 'Int!', name: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
  };
}
