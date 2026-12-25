<script setup vapor lang="ts">
import { computed } from 'vue';
import type { Artifact, FieldSpec, SubscriptionSelection } from '@flamme-graphql/runtime';
import { useDeferred, useFragment, useQuery } from '../../src/index.js';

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

const chainSelection: SubscriptionSelection = {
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

const chainFragment: Artifact<
  'fragment',
  { evolution_chain?: readonly { id: number; name: string }[] }
> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'vapor-ssr-chain-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: chainSelection,
};

const pageArtifact: Artifact<
  'query',
  { species?: ({ id: number; name: string } & Record<string, unknown>) | null }
> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'vapor-ssr-page-hash',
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

const emit = defineEmits<{
  ready: [settled: () => Promise<void>];
}>();

const query = useQuery(pageArtifact, {});
emit('ready', async () => {
  await query.settled?.();
});
const chainBoundary = useDeferred(query, 'chain');
const chainFrag = useFragment(() => query.data.value?.species ?? null, chainFragment, {
  fetchMissing: false,
});

const speciesName = computed(() => query.data.value?.species?.name ?? '');
const chainLabel = computed(() => {
  if (chainBoundary.failed.value) {
    return 'failed:chain';
  }
  if (!chainBoundary.ready.value) {
    return 'fallback:loading-chain';
  }
  const names = (chainFrag.data.value?.evolution_chain ?? []).map((entry) => entry.name).join(',');
  return `ready:${names}`;
});
</script>

<template>
  <main>
    <h1>{{ speciesName }}</h1>
    <div class="boundary">{{ chainLabel }}</div>
  </main>
</template>
