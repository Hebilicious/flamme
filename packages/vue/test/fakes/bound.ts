/**
 * Hand-written stand-ins for a fragment that takes arguments (§7.15) and the query that binds it
 * twice on one record, with the shapes the emitter produces: the fragment reads through its own
 * `$locale`, and the query carries the aliased clones' fields hidden under their wire aliases plus
 * one `fragmentAliases` entry per binding, and a conditional spread with its condition recorded.
 */
import type {
  Artifact,
  FieldSpec,
  FragmentRef,
  LoadingType,
  SubscriptionSelection,
} from '@flamme-graphql/runtime';

/** The masked marker a parent hands to `LocalizedName` (the emitter's `$key`). */
export interface LocalizedName$key {
  readonly ' $fragments': { readonly LocalizedName: FragmentRef | undefined };
}

/** What the component that declares `LocalizedName` may read. */
export interface LocalizedName$data {
  readonly id: LoadingType | number;
  readonly name: LoadingType | string;
  readonly ' $loadingFrame'?: undefined;
}

/** The loaded `species` of `Names`. */
export interface NamesSpecies {
  readonly id: number;
  readonly english: LocalizedName$key;
  readonly japanese: LocalizedName$key;
  readonly ' $fragments': { readonly LocalizedName: FragmentRef | undefined };
  readonly ' $loadingFrame'?: undefined;
}

/** `Names$result`. */
export interface Names$result {
  readonly species: NamesSpecies | null;
  readonly ' $loadingFrame'?: undefined;
}

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const ID: FieldSpec = { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true };

/** A hidden field the parent writes for a spread it masks. */
function hidden(keyRaw: string): FieldSpec {
  return { type: 'String', modifiers: 'String!', keyRaw, visible: false };
}

/** `fragment LocalizedName($locale: String! = "en") on Species { name(locale: $locale) }`. */
export const LocalizedName: Artifact<'fragment', LocalizedName$data, never, LocalizedName$key> = {
  name: 'LocalizedName',
  kind: 'fragment',
  hash: 'hash-localized-name',
  raw: 'fragment LocalizedName on Species {\n    name(locale: $locale)\n}\n',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      __typename: TYPENAME,
      id: ID,
      name: {
        type: 'String',
        modifiers: 'String!',
        keyRaw: 'name(locale: $locale)',
        visible: true,
      },
    },
  },
};

const SPECIES: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: ID,
    name_3kd8a1: hidden('name(locale: "en")'),
    name_9zq0c2: hidden('name(locale: "ja")'),
    name: hidden('name(locale: "fr")'),
  },
  fragments: {
    LocalizedName: {
      arguments: { locale: { kind: 'StringValue', value: 'fr' } },
      directives: [
        { name: 'include', arguments: { if: { kind: 'Variable', name: 'withFrench' } } },
      ],
    },
  },
  fragmentAliases: {
    english: {
      fragment: 'LocalizedName',
      arguments: { locale: { kind: 'StringValue', value: 'en' } },
    },
    japanese: {
      fragment: 'LocalizedName',
      arguments: { locale: { kind: 'StringValue', value: 'ja' } },
    },
  },
};

/**
 * `query Names($id: Int!, $withFrench: Boolean!) { species(id: $id) { id
 *   ...LocalizedName(locale: "en") @as(name: "english")
 *   ...LocalizedName(locale: "ja") @as(name: "japanese")
 *   ...LocalizedName(locale: "fr") @include(if: $withFrench) } }`.
 */
export const Names: Artifact<'query', Names$result, { id: number; withFrench: boolean }> = {
  name: 'Names',
  kind: 'query',
  hash: 'hash-names',
  raw: 'query Names($id: Int!, $withFrench: Boolean!) {\n    species(id: $id) {\n        id\n    }\n}\n',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species(id: $id)',
        visible: true,
        nullable: true,
        selection: SPECIES,
      },
    },
  },
};

/** The `Names` payload for `species(id: 1)`; the French field is there only when it was asked for. */
export function namesPayload(withFrench: boolean): Record<string, unknown> {
  return {
    species: {
      __typename: 'Species',
      id: 1,
      name_3kd8a1: 'Bulbasaur',
      name_9zq0c2: 'フシギダネ',
      ...(withFrench ? { name: 'Bulbizarre' } : {}),
    },
  };
}
