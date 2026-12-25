/**
 * Hand-written stand-ins for the generated artifact modules.
 *
 * This package must not depend on `@flamme-graphql/core` or on the compiler's generated tree, so the
 * documents its tests need are declared here with the shapes the emitter produces: the selections
 * the cache reader walks, the key fields it uses, and the `deferred` list the incremental stream
 * matches patches against.
 */
import type {
  Artifact,
  DeferredSpec,
  FieldSpec,
  SubscriptionSelection,
} from '@flamme-graphql/runtime';

/** The query's data: `species(id: $id) { id name }`. */
export interface SpeciesData {
  readonly species: { readonly id: string; readonly name: string } | null;
}

/** The mutation's data: `toggleFavourite(id: $id) { id favourite }`. */
export interface ToggleFavouriteData {
  readonly toggleFavourite: { readonly id: string; readonly favourite: boolean };
}

/** The subscription's data: `speciesToggled { id favourite }`. */
export interface SpeciesToggledData {
  readonly speciesToggled: { readonly id: string; readonly favourite: boolean };
}

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

/** A visible scalar leaf. */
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
  return {
    type,
    modifiers,
    keyRaw,
    visible: true,
    loading: { kind: 'continue' },
    selection,
    ...extra,
  };
}

/** The species object the query reads. */
const speciesSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('ID', 'ID!', 'id'),
    name: leaf('String', 'String!', 'name'),
  },
};

/** The mutation payload's species, whose fields the mutation writes back into the cache. */
const favouriteSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('ID', 'ID!', 'id'),
    favourite: leaf('Boolean', 'Boolean!', 'favourite'),
  },
};

function artifact<K extends Artifact['kind'], TData, TInput>(document: {
  name: string;
  kind: K;
  hash: string;
  raw: string;
  rootType: string;
  selection: SubscriptionSelection;
  deferred?: readonly DeferredSpec[];
}): Artifact<K, TData, TInput> {
  return {
    name: document.name,
    kind: document.kind,
    hash: document.hash,
    raw: document.raw,
    rootType: document.rootType,
    selection: document.selection,
    stripVariables: [],
    pluginData: {},
    ...(document.deferred === undefined ? {} : { deferred: document.deferred }),
  };
}

/** `query Species($id: ID!) { species(id: $id) { id name } }`. */
export const Species: Artifact<'query', SpeciesData, { id: string }> = artifact({
  name: 'Species',
  kind: 'query',
  hash: 'hash-species',
  raw: 'query Species($id: ID!) {\n    species(id: $id) {\n        id\n        name\n    }\n}\n',
  rootType: 'Query',
  selection: {
    fields: {
      __typename: TYPENAME,
      species: composite('Species', 'Species', 'species(id: $id)', speciesSelection, {
        nullable: true,
      }),
    },
  },
});

/** The `@defer` target the incremental stream matches its patches against. */
const details: DeferredSpec = { label: 'Details', path: ['species'], kind: 'fragment' };

/** The deferred species selection whose `name` arrives in the `Details` patch. */
const deferredSpeciesSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('ID', 'ID!', 'id'),
    name: { ...leaf('String', 'String!', 'name'), defer: details },
  },
};

/** `query DeferredSpecies($id: ID!) { species(id: $id) { id ...Details @defer } }`. */
export const DeferredSpecies: Artifact<'query', SpeciesData, { id: string }> = artifact({
  name: 'DeferredSpecies',
  kind: 'query',
  hash: 'hash-deferred-species',
  raw: 'query DeferredSpecies($id: ID!) {\n    species(id: $id) {\n        id\n        ...Details @defer\n    }\n}\n',
  rootType: 'Query',
  deferred: [details],
  selection: {
    fields: {
      __typename: TYPENAME,
      species: composite('Species', 'Species', 'species(id: $id)', deferredSpeciesSelection, {
        nullable: true,
      }),
    },
  },
});

/** `mutation ToggleFavourite($id: ID!) { toggleFavourite(id: $id) { id favourite } }`. */
export const ToggleFavourite: Artifact<'mutation', ToggleFavouriteData, { id: string }> = artifact({
  name: 'ToggleFavourite',
  kind: 'mutation',
  hash: 'hash-toggle-favourite',
  raw: 'mutation ToggleFavourite($id: ID!) {\n    toggleFavourite(id: $id) {\n        id\n        favourite\n    }\n}\n',
  rootType: 'Mutation',
  selection: {
    fields: {
      __typename: TYPENAME,
      toggleFavourite: composite(
        'Species',
        'Species!',
        'toggleFavourite(id: $id)',
        favouriteSelection,
      ),
    },
  },
});

/** `subscription SpeciesToggled { speciesToggled { id favourite } }`. */
export const SpeciesToggled: Artifact<'subscription', SpeciesToggledData, never> = artifact({
  name: 'SpeciesToggled',
  kind: 'subscription',
  hash: 'hash-species-toggled',
  raw: 'subscription SpeciesToggled {\n    speciesToggled {\n        id\n        favourite\n    }\n}\n',
  rootType: 'Subscription',
  selection: {
    fields: {
      __typename: TYPENAME,
      speciesToggled: composite('Species', 'Species!', 'speciesToggled', favouriteSelection),
    },
  },
});

/** The species payload the query and the deferred query both expect. */
export function speciesPayload(name = 'Bulbasaur'): Record<string, unknown> {
  return { species: { __typename: 'Species', id: '1', name } };
}

/** The mutation payload. */
export function favouritePayload(favourite = true): Record<string, unknown> {
  return { toggleFavourite: { __typename: 'Species', id: '1', favourite } };
}

/** The subscription payload. */
export function toggledPayload(favourite = true): Record<string, unknown> {
  return { speciesToggled: { __typename: 'Species', id: '1', favourite } };
}
