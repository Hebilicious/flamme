/**
 * `@partial` read semantics, `isComplete(data)` runtime WeakSet tracking, and `ClientConfig.partial`
 * removal (FLM-163).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  Client,
  isComplete,
  type Artifact,
  type PartialResult,
  type SubscriptionSelection,
} from '../src/index.js';

const TYPENAME = { type: 'String', modifiers: 'String!', keyRaw: '__typename' } as const;
const ID = { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true } as const;
const NAME = { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } as const;
const BIO = { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true } as const;

interface CompleteSpeciesPage {
  readonly species: {
    readonly id: string;
    readonly name: string;
    readonly bio: string | null;
  } | null;
}

type PartialSpeciesPage = PartialResult<
  {
    readonly species?: {
      readonly id?: string;
      readonly name?: string;
      readonly bio?: string | null;
    } | null;
  },
  CompleteSpeciesPage
>;

function partialSpeciesArtifact(): Artifact<'query', PartialSpeciesPage, { readonly id: string }> {
  return {
    name: 'PartialSpeciesPage',
    kind: 'query',
    hash: 'partial-species-page',
    raw: 'query PartialSpeciesPage($id: ID!) @partial { species(id: $id) { id name bio } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    partial: true,
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              name: NAME,
              bio: BIO,
            },
          },
        },
      },
    },
  };
}

describe('@partial and isComplete(data) (FLM-163)', () => {
  it('rejects removed ClientConfig.partial with a message naming @partial', () => {
    expect(
      () =>
        new Client({
          fetch: async () => ({ data: null }),
          ...({ partial: true } as Record<string, unknown>),
        }),
    ).toThrow(/@partial/);
  });

  it('returns true from isComplete(data) only for tracked complete Flamme snapshots, never partial or user-crafted objects', async () => {
    const client = new Client({
      throwOnError: false,
      fetch: async () => ({
        data: {
          species: { __typename: 'Species', id: '1', name: 'Bulbasaur', bio: 'Seed' },
        },
      }),
    });
    const query = partialSpeciesArtifact();

    expect(isComplete(null)).toBe(false);
    expect(isComplete(undefined)).toBe(false);
    expect(isComplete({ species: { id: '1', name: 'Bulbasaur', bio: 'Seed' } })).toBe(false);

    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID, name: NAME } },
          },
        },
      },
      data: { species: { __typename: 'Species', id: '1', name: 'Bulbasaur' } },
      variables: { id: '1' },
    });

    const partialRead = client.readQuery(query, { id: '1' });
    expect(partialRead.data?.species?.name).toBe('Bulbasaur');
    expect(partialRead.data?.species?.bio).toBeUndefined();
    expect(isComplete(partialRead.data)).toBe(false);

    const fetched = await client.query(query, { variables: { id: '1' } });
    expect(isComplete(fetched.data)).toBe(true);
    const narrowedBio = isComplete(fetched.data)
      ? ((complete: CompleteSpeciesPage) => complete.species?.bio)(fetched.data)
      : undefined;
    expect(narrowedBio).toBe('Seed');

    const warmRead = client.readQuery(query, { id: '1' });
    expect(isComplete(warmRead.data)).toBe(true);
  });

  it('distinguishes unknown list rows (undefined) from server-returned null slots (null) in @partial reads', () => {
    const listSelection: SubscriptionSelection = {
      fields: {
        roster: {
          type: 'Species',
          modifiers: '[Species]!',
          keyRaw: 'roster',
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: ID,
              name: NAME,
            },
          },
        },
      },
    };
    const artifact: Artifact<
      'query',
      {
        readonly roster?: readonly (
          | { readonly id?: string; readonly name?: string }
          | null
          | undefined
        )[];
      }
    > = {
      name: 'PartialRoster',
      kind: 'query',
      hash: 'partial-roster',
      raw: 'query PartialRoster @partial { roster { id name } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      partial: true,
      selection: listSelection,
    };
    const client = new Client({ fetch: async () => ({ data: null }) });
    const base = client.cache.storage.baseLayer();
    client.cache.storage.setLink('_ROOT_', 'roster', ['Species:1', null, 'Species:2'], base);
    client.cache.storage.set('Species:1', '__typename', 'Species', base);
    client.cache.storage.set('Species:1', 'id', '1', base);
    client.cache.storage.set('Species:1', 'name', 'Bulbasaur', base);

    const read = client.readQuery(artifact, {});
    expect(read.data?.roster).toEqual([{ id: '1', name: 'Bulbasaur' }, null, undefined]);
    expect(isComplete(read.data)).toBe(false);
  });

  it('treats a missing @required field as missing in @partial reads while cascading explicit server null', () => {
    const artifact: Artifact<
      'query',
      { readonly species?: { readonly id?: string; readonly bio?: string } | null }
    > = {
      name: 'PartialRequired',
      kind: 'query',
      hash: 'partial-required',
      raw: 'query PartialRequired($id: ID!) @partial { species(id: $id) { id bio @required } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      partial: true,
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: ID,
                bio: { ...BIO, required: true },
              },
            },
          },
        },
      },
    };
    const client = new Client({ fetch: async () => ({ data: null }) });
    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID } },
          },
        },
      },
      data: { species: { __typename: 'Species', id: '1' } },
      variables: { id: '1' },
    });
    const base = client.cache.storage.baseLayer();

    const missingRead = client.readQuery(artifact, { id: '1' });
    expect(missingRead.data?.species).toEqual({ id: '1' });
    expect(isComplete(missingRead.data)).toBe(false);

    client.cache.storage.set('Species:1', 'bio', null, base);
    const nullRead = client.readQuery(artifact, { id: '1' });
    expect(nullRead.data?.species).toBeNull();
    expect(isComplete(nullRead.data)).toBe(true);
  });

  it('still fetches missing fields on a live @partial query when a cache write links an incomplete record', async () => {
    let calls = 0;
    const artifact: Artifact<
      'query',
      { species?: { id?: string; bio?: string | null } | null },
      { id: string }
    > = {
      name: 'PartialLiveSpecies',
      kind: 'query',
      hash: 'partial-live-species',
      raw: 'query PartialLiveSpecies($id: ID!) @partial { species(id: $id) { id bio } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'CacheOrNetwork',
      partial: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            visible: true,
            selection: {
              fields: { __typename: TYPENAME, id: ID, bio: BIO },
            },
          },
        },
      },
    };

    const client = new Client({
      fetch: async () => {
        calls += 1;
        return {
          data: {
            species: {
              __typename: 'Species',
              id: calls === 1 ? '1' : '2',
              bio: calls === 1 ? 'First bio' : 'Recovered bio',
            },
          },
        };
      },
    });

    const store = client.observe({ artifact, variables: { id: '1' } });
    const stop = store.subscribe(() => {});
    await store.send({ variables: { id: '1' } });
    expect(calls).toBe(1);

    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: $id)',
            visible: true,
            selection: { fields: { __typename: TYPENAME, id: ID } },
          },
        },
      },
      data: { species: { __typename: 'Species', id: '2' } },
      variables: { id: '1' },
    });

    await vi.waitFor(() => {
      expect(calls).toBe(2);
      expect(client.cache.storage.get('Species:2', 'bio')).toBe('Recovered bio');
    });
    stop();
    client.dispose();
  });
});
