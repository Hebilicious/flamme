/** Shared streaming SSR `@defer` test artifacts (`SpeciesPage` + `EvolutionChain`) for Vue tests. */
import type { Artifact, FieldSpec, SubscriptionSelection } from '@flamme-graphql/runtime';

const TYPENAME: FieldSpec = {
  type: 'String',
  modifiers: 'String!',
  keyRaw: '__typename',
};

const CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

export const chainSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

export const chainFragment: Artifact<
  'fragment',
  { evolution_chain?: readonly { id: number; name: string }[] }
> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'vue-ssr-chain-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: chainSelection,
};

export const pageArtifact: Artifact<
  'query',
  { species?: ({ id: number; name: string } & Record<string, unknown>) | null }
> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'vue-ssr-page-hash',
  raw: 'query SpeciesPage { species { id name ...EvolutionChain @defer(label: "chain") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  deferred: [CHAIN_DEFER],
  selection: {
    fields: {
      __typename: TYPENAME,
      species: {
        type: 'Species',
        modifiers: 'Species',
        keyRaw: 'species',
        nullable: true,
        visible: true,
        selection: {
          fields: {
            __typename: TYPENAME,
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            evolution_chain: {
              type: 'Species',
              modifiers: '[Species!]!',
              keyRaw: 'evolution_chain',
              visible: false,
              defer: CHAIN_DEFER,
              ...(chainSelection.fields?.['evolution_chain']?.selection === undefined
                ? {}
                : { selection: chainSelection.fields['evolution_chain'].selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: CHAIN_DEFER } },
        },
      },
    },
  },
};

export function gate(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
