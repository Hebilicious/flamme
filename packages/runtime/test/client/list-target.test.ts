/**
 * `@listTarget(name:)` and the insert positions (§7.10), at runtime.
 *
 * The compiler now records `list: '<the name the directive gave>'` plus the position the spread's
 * own `@append`/`@prepend` asked for, and the runtime has to honour both: the record lands in the
 * *named* list rather than in the list the spread name implies, and it lands at the end (`last`)
 * or the front (`first`) regardless of what any other operation did. These tests drive the exact
 * metadata `packages/core/test/list-position.test.ts` proves the compiler emits, so the two halves
 * of the feature meet in the middle.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
  type TransportFn,
  type TransportResponse,
} from '../../src/index.js';
import { DEFAULT_KEYS, KEYS } from './fixture.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

/** `id` plus the two named lists the mutation can target. */
const listsSelection: SubscriptionSelection = {
  fields: {
    favorites: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'favorites',
      visible: true,
      list: { name: 'FavoriteSpecies', connection: false, type: 'Species' },
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        },
      },
    },
    recent: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'recent',
      visible: true,
      list: { name: 'RecentSpecies', connection: false, type: 'Species' },
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        },
      },
    },
  },
};

interface ListsData {
  readonly favorites: readonly { readonly id?: number }[] | null;
  readonly recent: readonly { readonly id?: number }[] | null;
}

function listsArtifact(): Artifact<'query', ListsData> {
  return {
    name: 'Lists',
    kind: 'query',
    hash: 'lists-hash',
    raw: 'query Lists { favorites { id } recent { id } }',
    rootType: 'Query',
    selection: listsSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
  };
}

interface ToggleData {
  readonly toggleFavorite: { readonly species: { readonly id?: number } | null } | null;
}

/** The mutation the compiler emits for `...RecentSpecies_insert @listTarget(name: "RecentSpecies")`. */
function insertArtifact(position: 'first' | 'last'): Artifact<'mutation', ToggleData> {
  const species: FieldSpec = {
    type: 'Species',
    modifiers: 'Species',
    keyRaw: 'species',
    nullable: true,
    visible: true,
    operations: [{ action: 'insert', list: 'RecentSpecies', position, target: 'single' }],
    selection: {
      fields: {
        __typename: TYPENAME,
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      },
    },
  };
  return {
    name: 'ToggleFavorite',
    kind: 'mutation',
    hash: `toggle-${position}-hash`,
    raw: 'mutation ToggleFavorite($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
    rootType: 'Mutation',
    selection: {
      fields: {
        toggleFavorite: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput',
          keyRaw: 'toggleFavorite(id: $id)',
          nullable: true,
          visible: true,
          selection: { fields: { __typename: TYPENAME, species } },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };
}

/** A transport that answers each operation from a table; an unknown operation is a test bug. */
function tableTransport(responses: Readonly<Record<string, TransportResponse>>): {
  readonly fetch: TransportFn;
  readonly requests: string[];
} {
  const requests: string[] = [];
  const fetch: TransportFn = async (request) => {
    const name = request.operationName ?? '';
    requests.push(name);
    const response = responses[name];
    if (response === undefined) {
      throw new Error(`unexpected request "${name}"`);
    }
    return response;
  };
  return { fetch, requests };
}

const listsPayload = {
  data: {
    favorites: [
      { __typename: 'Species', id: 1 },
      { __typename: 'Species', id: 2 },
    ],
    recent: [{ __typename: 'Species', id: 7 }],
  },
} as const;

/** Builds a client whose two lists are loaded, then inserts `id` through the mutation. */
async function insert(
  position: 'first' | 'last',
  id: number,
): Promise<{ readonly favorites: readonly string[]; readonly recent: readonly string[] }> {
  const transport = tableTransport({
    Lists: listsPayload,
    ToggleFavorite: {
      data: {
        toggleFavorite: {
          __typename: 'ToggleFavoriteOutput',
          species: { __typename: 'Species', id },
        },
      },
    },
  });
  const client = createClient({
    fetch: transport.fetch,
    keys: KEYS,
    defaultKeys: DEFAULT_KEYS,
  });

  await client.query(listsArtifact(), { variables: {} });
  await client.mutate(insertArtifact(position), { variables: { id } });

  return {
    favorites: client.cache.lists.ids('FavoriteSpecies'),
    recent: client.cache.lists.ids('RecentSpecies'),
  };
}

describe('@listTarget with @append and @prepend', () => {
  it('@listTarget + @append adds the record to the named list, at the end', async () => {
    const ids = await insert('last', 5);

    expect(ids.recent).toEqual(['Species:7', 'Species:5']);
    expect(ids.favorites).toEqual(['Species:1', 'Species:2']);
  });

  it('@listTarget + @prepend adds the record to the named list, at the front', async () => {
    const ids = await insert('first', 5);

    expect(ids.recent).toEqual(['Species:5', 'Species:7']);
    expect(ids.favorites).toEqual(['Species:1', 'Species:2']);
  });
});
