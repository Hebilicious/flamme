/**
 * The client-side fixture: hand-written stand-ins for the generated artifact modules a page and its
 * components use.
 *
 * The shapes are the emitter's: a parent query that selects a record and spreads a fragment, a
 * fragment that selects one field the parent does **not** select (that difference is what makes
 * fragment-level re-rendering observable), a mutation that writes that field back into the same
 * record, and a subscription on it.
 */
import type { Artifact, FieldSpec, FragmentRef, SubscriptionSelection } from '@flamme/runtime';

/* ------------------------------------------------------------------------------- type fixtures */

/** The parent query's masked data: `species(id: $id) { id name ...FavouriteBadge }`. */
export interface SpeciesInfoData {
  readonly species: {
    readonly id: number;
    readonly name: string;
    readonly ' $fragments': { readonly FavouriteBadge: FragmentRef };
  } | null;
}

/** The fragment's own view: `fragment FavouriteBadge on Species { id favourite }`. */
export interface FavouriteBadgeData {
  readonly id: number;
  readonly favourite: boolean;
}

/** A second query that reads the fragment's field directly. */
export interface SpeciesFavouriteData {
  readonly species: { readonly id: number; readonly favourite: boolean } | null;
}

/** `mutation SetFavourite($id: Int!, $favourite: Boolean!) { … }`. */
export interface SetFavouriteData {
  readonly setFavourite: { readonly id: number; readonly favourite: boolean };
}

/** `subscription FavouriteChanged { favouriteChanged { id favourite } }`. */
export interface FavouriteChangedData {
  readonly favouriteChanged: { readonly id: number; readonly favourite: boolean };
}

/* ------------------------------------------------------------------------------------- selections */

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

/** A visible scalar leaf. */
function leaf(type: string, modifiers: string, keyRaw: string): FieldSpec {
  return { type, modifiers, keyRaw, visible: true, loading: { kind: 'value' } };
}

/** A leaf a spread contributes: stored by the parent's write, masked out of the parent's own read. */
function spreadLeaf(type: string, modifiers: string, keyRaw: string): FieldSpec {
  return { type, modifiers, keyRaw, visible: false, loading: { kind: 'value' } };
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

/** `fragment FavouriteBadge on Species { id favourite }`. */
export const favouriteSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('Int', 'Int!', 'id'),
    favourite: leaf('Boolean', 'Boolean!', 'favourite'),
  },
};

/**
 * The parent's own fields plus the spread it hands the fragment child.
 *
 * `favourite` is in `fields` with `visible: false` **and** in `fragments`, which is the shape the
 * emitter writes: the inlined field is what the parent's write stores (so the child can read it from
 * the very first response), and the mask keeps it out of the parent's own read. The child can read
 * `favourite`; the parent cannot, and its type never named it.
 */
const speciesInfoSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: leaf('Int', 'Int!', 'id'),
    name: leaf('String', 'String!', 'name'),
    favourite: spreadLeaf('Boolean', 'Boolean!', 'favourite'),
  },
  fragments: { FavouriteBadge: { arguments: {} } },
};

/** `species(id: $id) { … }` on the root type. */
function speciesField(selection: SubscriptionSelection): FieldSpec {
  return composite('Species', 'Species', 'species(id: $id)', selection, { nullable: true });
}

/* ------------------------------------------------------------------------------------ artifacts */

function artifact<K extends Artifact['kind'], TData, TInput, TKey = never>(document: {
  name: string;
  kind: K;
  hash: string;
  raw: string;
  rootType: string;
  selection: SubscriptionSelection;
  input?: Artifact['input'];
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
    ...(document.input === undefined ? {} : { input: document.input }),
  };
}

/** The variables of every `$id` document in this fixture. */
const idInput = { fields: { id: 'Int' }, types: {}, defaults: {}, runtimeScalars: {} };

/**
 * A second page document with a root field of its own: `query SpeciesTypes($id: Int!) { types(id: $id) }`.
 *
 * It stands for a route group's `+page.gql`. The field has to be one no other document selects,
 * because the cache keys a field by its record and arguments: were it `species(id: $id)` again, a
 * read could not tell which record's loader wrote it, and "the page resolved its **own** loader"
 * would not be observable.
 */
export interface SpeciesTypesData {
  readonly types: string | null;
}

export const SpeciesTypes: Artifact<'query', SpeciesTypesData, { id: number }> = artifact({
  name: 'SpeciesTypes',
  kind: 'query',
  hash: 'hash-species-types',
  raw: 'query SpeciesTypes($id: Int!) { types(id: $id) }',
  rootType: 'Query',
  selection: { fields: { types: leaf('String', 'String', 'types(id: $id)') } },
  input: idInput,
});

/** What `SpeciesTypes` answers with. */
export function typesPayload(id: number): Record<string, unknown> {
  return { types: `types ${String(id)}` };
}

/** `query SpeciesInfo($id: Int!) { species(id: $id) { id name ...FavouriteBadge } }`. */
export const SpeciesInfo: Artifact<'query', SpeciesInfoData, { id: number }> = artifact({
  name: 'SpeciesInfo',
  kind: 'query',
  hash: 'hash-species-info',
  raw: 'query SpeciesInfo($id: Int!) { species(id: $id) { id name ...FavouriteBadge } }',
  rootType: 'Query',
  selection: { fields: { __typename: TYPENAME, species: speciesField(speciesInfoSelection) } },
  input: idInput,
});

/** `fragment FavouriteBadge on Species { id favourite }`. */
export const FavouriteBadge: Artifact<
  'fragment',
  FavouriteBadgeData,
  never,
  { readonly ' $fragments': { readonly FavouriteBadge: FragmentRef } }
> = artifact<
  'fragment',
  FavouriteBadgeData,
  never,
  { readonly ' $fragments': { readonly FavouriteBadge: FragmentRef } }
>({
  name: 'FavouriteBadge',
  kind: 'fragment',
  hash: 'hash-favourite-badge',
  raw: 'fragment FavouriteBadge on Species { id favourite }',
  rootType: 'Species',
  selection: favouriteSelection,
});

/** `query SpeciesFavourite($id: Int!) { species(id: $id) { id favourite } }`. */
export const SpeciesFavourite: Artifact<'query', SpeciesFavouriteData, { id: number }> = artifact({
  name: 'SpeciesFavourite',
  kind: 'query',
  hash: 'hash-species-favourite',
  raw: 'query SpeciesFavourite($id: Int!) { species(id: $id) { id favourite } }',
  rootType: 'Query',
  selection: { fields: { __typename: TYPENAME, species: speciesField(favouriteSelection) } },
  input: idInput,
});

/** `mutation SetFavourite($id: Int!, $favourite: Boolean!)`. */
export const SetFavourite: Artifact<
  'mutation',
  SetFavouriteData,
  { id: number; favourite: boolean }
> = artifact({
  name: 'SetFavourite',
  kind: 'mutation',
  hash: 'hash-set-favourite',
  raw: 'mutation SetFavourite($id: Int!, $favourite: Boolean!) { setFavourite(id: $id, favourite: $favourite) { id favourite } }',
  rootType: 'Mutation',
  selection: {
    fields: {
      __typename: TYPENAME,
      setFavourite: composite(
        'Species',
        'Species!',
        'setFavourite(id: $id, favourite: $favourite)',
        {
          fields: {
            __typename: TYPENAME,
            id: leaf('Int', 'Int!', 'id'),
            favourite: leaf('Boolean', 'Boolean!', 'favourite'),
          },
        },
      ),
    },
  },
  input: {
    fields: { id: 'Int', favourite: 'Boolean' },
    types: {},
    defaults: {},
    runtimeScalars: {},
  },
});

/** `subscription FavouriteChanged { favouriteChanged { id favourite } }`. */
export const FavouriteChanged: Artifact<'subscription', FavouriteChangedData, never> = artifact({
  name: 'FavouriteChanged',
  kind: 'subscription',
  hash: 'hash-favourite-changed',
  raw: 'subscription FavouriteChanged { favouriteChanged { id favourite } }',
  rootType: 'Subscription',
  selection: {
    fields: {
      __typename: TYPENAME,
      favouriteChanged: composite('Species', 'Species!', 'favouriteChanged', {
        fields: {
          __typename: TYPENAME,
          id: leaf('Int', 'Int!', 'id'),
          favourite: leaf('Boolean', 'Boolean!', 'favourite'),
        },
      }),
    },
  },
});

/* ------------------------------------------------------------------------------------- payloads */

/** What `SpeciesInfo` answers with; the write stores only the fields a document selects. */
export function speciesPayload(
  id: number,
  name: string,
  favourite = false,
): Record<string, unknown> {
  return { species: { __typename: 'Species', id, name, favourite } };
}

/** What `SetFavourite` and `FavouriteChanged` answer with: the record they wrote. */
export function favouritePayload(id: number, favourite: boolean): Record<string, unknown> {
  return { setFavourite: { __typename: 'Species', id, favourite } };
}

/** What `FavouriteChanged` pushes. */
export function changedPayload(id: number, favourite: boolean): Record<string, unknown> {
  return { favouriteChanged: { __typename: 'Species', id, favourite } };
}

/** The cache id of a species record, built from its key fields. */
export function speciesRecord(id: number): string {
  return `Species:${id}`;
}
