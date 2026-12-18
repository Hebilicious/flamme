/**
 * The document an awaited SSR read needs: a query with no route loader.
 *
 * A page document normally reaches the server render through `meta.loaders`, which seeds the cache
 * before `renderToString`. This one has no loader, which is the case `useAwaitedQuery` exists for:
 * the component's own `setup` has to await it on the server, and the client has to hydrate from the
 * payload without issuing the request again.
 */
import type { Artifact, FieldSpec, SubscriptionSelection } from '@flamme-graphql/runtime';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const scalar = (type: string, keyRaw: string): FieldSpec => ({
  type,
  modifiers: `${type}!`,
  keyRaw,
  visible: true,
});

/** `species(id: $id) { id name }`: the whole selection, so a hydrated read is complete. */
const awaitedSelection: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: $id)',
      nullable: true,
      visible: true,
      selection: {
        fields: { __typename: TYPENAME, id: scalar('ID', 'id'), name: scalar('String', 'name') },
      },
    },
  },
};

export interface AwaitedData {
  readonly species: {
    readonly __typename?: string;
    readonly id?: number;
    readonly name?: string;
  } | null;
}

export const AWAITED_KEYS: Readonly<Record<string, readonly string[]>> = { Species: ['id'] };

/** The page query. `NoLoader` is deliberately never wired into a route loader. */
export function awaitedArtifact(): Artifact<'query', AwaitedData> {
  return {
    name: 'NoLoader',
    kind: 'query',
    hash: 'no-loader-hash',
    raw: 'query NoLoader($id: Int!) { species(id: $id) { id name } }',
    rootType: 'Query',
    selection: awaitedSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
  };
}

/** The payload the counting transport answers with. */
export function awaitedPayload(name = 'Bulbasaur'): Readonly<Record<string, unknown>> {
  return { species: { __typename: 'Species', id: 1, name } };
}
