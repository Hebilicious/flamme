/**
 * Behaviour 9 — `@loading` frames reach the store while a query is in flight and disappear when the
 * data lands (§7.1, §7.2, §8.7).
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  isLoaded,
  isPending,
  Pending,
  PendingValue,
  readDocument,
  type Artifact,
  type SubscriptionSelection,
} from '../../src/index.js';
import { createMockTransport, flush } from '../helpers/mockTransport.js';
import {
  KEYS,
  DEFAULT_KEYS,
  INFO_VARIABLES,
  ROOT,
  infoArtifact,
  infoArtifactWithoutLoading,
  infoPayload,
  infoSelection,
  type InfoData,
} from './fixture.js';

function client() {
  const mock = createMockTransport();
  return {
    mock,
    client: createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: DEFAULT_KEYS }),
  };
}

describe('behaviour 9 — @loading frames', () => {
  it('produces a cascading frame with count placeholders while the first query is in flight', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    const data = store.state.data;
    expect(store.state.fetching).toBe(true);
    expect(store.state.partial).toBe(false);
    expect(isPending(data?.species)).toBe(true);
    expect(isPending(data?.species?.moves)).toBe(true);
    expect(isPending(data?.species?.moves?.pageInfo)).toBe(true);
    const edges = data?.species?.moves?.edges;
    expect(Array.isArray(edges)).toBe(true);
    expect(edges).toHaveLength(3);
    for (const entry of edges ?? []) {
      expect(entry).toBeInstanceOf(Pending);
    }
    expect(isLoaded(data?.species)).toBe(false);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;

    expect(store.state.fetching).toBe(false);
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(isLoaded(store.state.data?.species)).toBe(true);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);
  });

  it('uses the stored value for a field outside the loading subtree', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();
    expect(isPending(store.state.data?.species?.favorite)).toBe(true);
    mock.respond('Info', () => ({ data: infoPayload({ favorite: true }) }));
    await pending;
    expect(store.state.data?.species?.favorite).toBe(true);
  });

  it('never shows a frame for an artifact without @loading', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifactWithoutLoading(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});

    const pending = store.send({ variables: INFO_VARIABLES });
    await flush();

    expect(store.state.data).toBeNull();
    expect(store.state.partial).toBe(true);

    mock.respond('Info', () => ({ data: infoPayload() }));
    await pending;
    expect(store.state.data?.species?.name).toBe('Bulbasaur');
  });

  it('fills only the missing @loading fields once the parent composite resolves (continue, §7.1)', async () => {
    const { client: runtime } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    await flush();

    runtime.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          name: 'Bulbasaur',
          pokedexNumber: 1,
          favorite: false,
          sprites: { __typename: 'SpeciesSprites', front: 'front-1.png', back: 'back-1.png' },
        },
      },
      variables: INFO_VARIABLES,
    });
    runtime.flushNow();

    expect(store.state.data?.species?.name).toBe('Bulbasaur');
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(isLoaded(store.state.data?.species)).toBe(true);
    expect(isPending(store.state.data?.species?.moves)).toBe(true);
    expect(store.state.data?.species?.moves?.edges).toHaveLength(3);

    runtime.cache.write({
      selection: infoSelection,
      parent: ROOT,
      data: { species: infoPayload().species },
      variables: INFO_VARIABLES,
    });
    runtime.flushNow();
    expect(isPending(store.state.data?.species?.moves)).toBe(false);
    expect(store.state.data?.species?.moves?.edges).toHaveLength(1);
  });

  it('keeps the previous data visible instead of framing over it', async () => {
    const { client: runtime, mock } = client();
    const store = runtime.observe<InfoData>({
      artifact: infoArtifact(),
      variables: INFO_VARIABLES,
    });
    store.subscribe(() => {});
    mock.respond('Info', { data: infoPayload() });
    await store.send({ variables: INFO_VARIABLES });

    const refetch = store.send({ variables: INFO_VARIABLES, policy: 'NetworkOnly' });
    await flush();
    expect(store.state.fetching).toBe(true);
    expect(isPending(store.state.data?.species)).toBe(false);
    expect(store.state.data?.species?.name).toBe('Bulbasaur');

    mock.respond('Info', { data: infoPayload({ moveName: 'again' }) });
    await refetch;
    expect(store.state.fetching).toBe(false);
  });

  it('preserves loaded null scalar, list, and nested nullable fields in @loading documents and fragments', () => {
    const moveSelection: SubscriptionSelection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: {
          type: 'Int',
          modifiers: 'Int!',
          keyRaw: 'id',
          visible: true,
          loading: { kind: 'value' },
        },
        name: {
          type: 'String',
          modifiers: 'String!',
          keyRaw: 'name',
          visible: true,
          loading: { kind: 'value' },
        },
        power: {
          type: 'Int',
          modifiers: 'Int',
          keyRaw: 'power',
          visible: true,
          nullable: true,
          loading: { kind: 'value' },
        },
        accuracy: {
          type: 'Int',
          modifiers: 'Int',
          keyRaw: 'accuracy',
          visible: true,
          nullable: true,
          loading: { kind: 'value' },
        },
        tags: {
          type: 'String',
          modifiers: '[String]',
          keyRaw: 'tags',
          visible: true,
          nullable: true,
          loading: { kind: 'value', list: { count: 2, depth: 1 } },
        },
        ratings: {
          type: 'Int',
          modifiers: '[Int]',
          keyRaw: 'ratings',
          visible: true,
          nullable: true,
          loading: { kind: 'value', list: { count: 3, depth: 1 } },
        },
        evolvedFrom: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'evolvedFrom',
          visible: true,
          nullable: true,
          loading: { kind: 'continue' },
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              id: {
                type: 'Int',
                modifiers: 'Int!',
                keyRaw: 'id',
                visible: true,
                loading: { kind: 'value' },
              },
              name: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: 'name',
                visible: true,
                loading: { kind: 'value' },
              },
            },
          },
        },
        notes: {
          type: 'MoveNote',
          modifiers: '[MoveNote]',
          keyRaw: 'notes',
          visible: true,
          nullable: true,
          loading: { kind: 'continue', list: { count: 2, depth: 1 } },
          selection: {
            fields: {
              __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
              label: {
                type: 'String',
                modifiers: 'String!',
                keyRaw: 'label',
                visible: true,
                loading: { kind: 'value' },
              },
              detail: {
                type: 'String',
                modifiers: 'String',
                keyRaw: 'detail',
                visible: true,
                nullable: true,
                loading: { kind: 'value' },
              },
            },
          },
        },
      },
    };

    interface MoveView {
      readonly id: number;
      readonly name: string;
      readonly power: number | null;
      readonly accuracy: number | null;
      readonly tags: readonly (string | null)[] | null;
      readonly ratings: readonly (number | null)[] | null;
      readonly evolvedFrom: { readonly id: number; readonly name: string } | null;
      readonly notes:
        | readonly ({ readonly label: string; readonly detail: string | null } | null)[]
        | null;
    }

    const queryArtifact: Artifact<'query', { readonly move: MoveView | null }> = {
      name: 'MoveDetail',
      kind: 'query',
      hash: 'move-detail-hash',
      raw: 'query MoveDetail { move { id name power accuracy tags ratings evolvedFrom { id name } notes { label detail } } }\n',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      enableLoadingState: 'global',
      selection: {
        fields: {
          move: {
            type: 'Move',
            modifiers: 'Move',
            keyRaw: 'move',
            visible: true,
            nullable: true,
            loading: { kind: 'continue' },
            selection: moveSelection,
          },
        },
      },
    };

    const fragmentArtifact: Artifact<'fragment', MoveView> = {
      name: 'MoveFields',
      kind: 'fragment',
      hash: 'move-fields-hash',
      raw: 'fragment MoveFields on Move { id name power accuracy tags ratings evolvedFrom { id name } notes { label detail } }\n',
      rootType: 'Move',
      stripVariables: [],
      pluginData: {},
      enableLoadingState: 'global',
      selection: moveSelection,
    };

    const { client: runtime } = client();

    const initialRead = readDocument(runtime.cache, queryArtifact, {});
    expect(isPending(initialRead.data?.move?.power)).toBe(true);
    expect(isPending(initialRead.data?.move?.tags)).toBe(true);
    expect(isPending(initialRead.data?.move?.evolvedFrom)).toBe(true);

    runtime.cache.write({
      selection: queryArtifact.selection,
      parent: ROOT,
      data: {
        move: {
          __typename: 'Move',
          id: 45,
          name: 'Growl',
          power: null,
          tags: null,
          ratings: [40, null, 80],
          evolvedFrom: null,
          notes: [{ __typename: 'MoveNote', label: 'status', detail: null }, null],
        },
      },
      variables: {},
    });

    const docRead = readDocument(runtime.cache, queryArtifact, {});
    const move = docRead.data?.move;
    expect(move?.name).toBe('Growl');
    expect(move?.power).toBeNull();
    expect(isPending(move?.power)).toBe(false);
    expect(move?.accuracy).toBe(PendingValue);
    expect(isPending(move?.accuracy)).toBe(true);
    expect(move?.tags).toBeNull();
    expect(isPending(move?.tags)).toBe(false);
    expect(move?.ratings).toEqual([40, null, 80]);
    expect(isPending(move?.ratings)).toBe(false);
    expect(move?.evolvedFrom).toBeNull();
    expect(isPending(move?.evolvedFrom)).toBe(false);
    expect(move?.notes).toEqual([{ label: 'status', detail: null }, null]);
    expect(isPending(move?.notes)).toBe(false);

    const fragRead = runtime.readFragment(fragmentArtifact, {
      parent: 'Move:Growl',
      variables: {},
    });
    expect(fragRead.data?.power).toBeNull();
    expect(isPending(fragRead.data?.power)).toBe(false);
    expect(fragRead.data?.accuracy).toBe(PendingValue);
    expect(isPending(fragRead.data?.accuracy)).toBe(true);
    expect(fragRead.data?.tags).toBeNull();
    expect(isPending(fragRead.data?.tags)).toBe(false);
    expect(fragRead.data?.ratings).toEqual([40, null, 80]);
    expect(isPending(fragRead.data?.ratings)).toBe(false);
    expect(fragRead.data?.evolvedFrom).toBeNull();
    expect(isPending(fragRead.data?.evolvedFrom)).toBe(false);
    expect(fragRead.data?.notes).toEqual([{ label: 'status', detail: null }, null]);
    expect(isPending(fragRead.data?.notes)).toBe(false);

    runtime.cache.write({
      selection: queryArtifact.selection,
      parent: ROOT,
      data: { move: null },
      variables: {},
    });
    const nullRootFieldRead = readDocument(runtime.cache, queryArtifact, {});
    expect(nullRootFieldRead.data?.move).toBeNull();
    expect(isPending(nullRootFieldRead.data?.move)).toBe(false);
  });
});
