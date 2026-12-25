/**
 * Shared fixture builders for standard-Vue and pure-Vapor `@defer` retry tests (FLM-187).
 */
import type {
  Artifact,
  FieldSpec,
  IncrementalPatch,
  SubscriptionSelection,
} from '@flamme-graphql/runtime';

export const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

export function makeSpeciesCompanion(
  fragmentName: string,
  fieldName: string,
  hash: string,
): Artifact<'query'> {
  return {
    name: `${fragmentName}_Refetch_Query`,
    kind: 'query',
    hash,
    raw: `query ${fragmentName}_Refetch_Query($id: Int!) { species(id: $id) { __typename id ${fieldName} } }`,
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    partial: false,
    refetchTarget: {
      field: 'species',
      keyField: 'id',
      argName: 'id',
      argType: 'Int!',
      targetType: 'Species',
      inlineFragment: false,
    },
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
    selection: {
      fields: {
        __typename: TYPENAME,
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id:$id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              [fieldName]: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: fieldName,
                visible: true,
              },
            },
          },
        },
      },
    },
  };
}

export const evoCompanion = makeSpeciesCompanion(
  'SpeciesEvo',
  'evolution_label',
  'vue-retry-evo-refetch-hash',
);
export const loreCompanion = makeSpeciesCompanion(
  'SpeciesLore',
  'lore_text',
  'vue-retry-lore-refetch-hash',
);

export const evoSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    evolution_label: {
      type: 'String',
      modifiers: 'String!',
      keyRaw: 'evolution_label',
      visible: true,
    },
  },
};

export const loreSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    lore_text: {
      type: 'String',
      modifiers: 'String!',
      keyRaw: 'lore_text',
      visible: true,
    },
  },
};

export function makeDualClientPanel(
  name: string,
  hash: string,
): Artifact<'fragment', { id: number; name: string }, unknown, Record<string, unknown>> {
  return {
    name,
    kind: 'fragment',
    hash,
    raw: `fragment ${name} on Species { id name }`,
    rootType: 'Species',
    stripVariables: [],
    pluginData: {},
    partial: false,
    deferred: [
      { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo', client: true },
      { label: 'lore', path: [], kind: 'fragment', fragment: 'SpeciesLore', client: true },
    ],
    clientDeferredArtifacts: {
      SpeciesEvo: evoCompanion,
      SpeciesLore: loreCompanion,
    },
    selection: {
      fields: {
        __typename: TYPENAME,
        id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      },
      fragments: {
        SpeciesEvo: {
          arguments: {},
          defer: { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo', client: true },
        },
        SpeciesLore: {
          arguments: {},
          defer: {
            label: 'lore',
            path: [],
            kind: 'fragment',
            fragment: 'SpeciesLore',
            client: true,
          },
        },
      },
    },
  };
}

export function makeMixedDeferQuery(
  name: string,
  hash: string,
): Artifact<'query', Record<string, unknown>> {
  return {
    name,
    kind: 'query',
    hash,
    raw: `query ${name} { species { id ...SpeciesEvo @defer(label: "evo") ... @defer(label: "inline") { nickname } meta { ...EmbeddedMeta @defer(label: "embedded") } tags @stream(label: "tags", initialCount: 0) } }`,
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    policy: 'NetworkOnly',
    partial: false,
    deferred: [
      { label: 'evo', path: ['species'], kind: 'fragment', fragment: 'SpeciesEvo' },
      { label: 'inline', path: ['species'], kind: 'fragment' },
      { label: 'embedded', path: ['species', 'meta'], kind: 'fragment', fragment: 'EmbeddedMeta' },
      { label: 'tags', path: ['species', 'tags'], kind: 'list', initialCount: 0 },
    ],
    clientDeferredArtifacts: {
      SpeciesEvo: evoCompanion,
      EmbeddedMeta: makeSpeciesCompanion('EmbeddedMeta', 'summary', `${hash}-embedded-refetch`),
    },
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
              nickname: {
                type: 'String',
                modifiers: 'String',
                keyRaw: 'nickname',
                visible: true,
                defer: { label: 'inline', path: ['species'], kind: 'fragment' },
              },
              meta: {
                type: 'SpeciesMeta',
                modifiers: 'SpeciesMeta',
                keyRaw: 'meta',
                visible: true,
                selection: {
                  fields: {
                    __typename: TYPENAME,
                    summary: {
                      type: 'String',
                      modifiers: 'String',
                      keyRaw: 'summary',
                      visible: true,
                      defer: {
                        label: 'embedded',
                        path: ['species', 'meta'],
                        kind: 'fragment',
                        fragment: 'EmbeddedMeta',
                      },
                    },
                  },
                  fragments: {
                    EmbeddedMeta: {
                      arguments: {},
                      defer: {
                        label: 'embedded',
                        path: ['species', 'meta'],
                        kind: 'fragment',
                        fragment: 'EmbeddedMeta',
                      },
                    },
                  },
                },
              },
              tags: {
                type: 'String',
                modifiers: '[String!]!',
                keyRaw: 'tags',
                visible: true,
                defer: { label: 'tags', path: ['species', 'tags'], kind: 'list', initialCount: 0 },
              },
            },
            fragments: {
              SpeciesEvo: {
                arguments: {},
                defer: {
                  label: 'evo',
                  path: ['species'],
                  kind: 'fragment',
                  fragment: 'SpeciesEvo',
                },
              },
            },
          },
        },
      },
    },
  };
}

export function createPatchQueue(): {
  readonly patches: AsyncIterable<IncrementalPatch>;
  readonly push: (patch: IncrementalPatch) => void;
  readonly close: () => void;
} {
  const buffered: IncrementalPatch[] = [];
  let waiting: ((value: IteratorResult<IncrementalPatch>) => void) | null = null;
  let done = false;
  return {
    patches: {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (buffered.length > 0) {
              return Promise.resolve({ value: buffered.shift()!, done: false });
            }
            if (done) {
              return Promise.resolve({ value: undefined, done: true });
            }
            return new Promise<IteratorResult<IncrementalPatch>>((resolve) => {
              waiting = resolve;
            });
          },
        };
      },
    },
    push(patch) {
      if (waiting !== null) {
        const resolve = waiting;
        waiting = null;
        resolve({ value: patch, done: false });
      } else {
        buffered.push(patch);
      }
    },
    close() {
      done = true;
      if (waiting !== null) {
        const resolve = waiting;
        waiting = null;
        resolve({ value: undefined, done: true });
      }
    },
  };
}
