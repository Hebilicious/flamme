/**
 * `@optimisticKey` at runtime (§7.14).
 *
 * The compiler marks a field with `optimisticKey: true` and the document with `optimisticKeys: true`
 * (`packages/core/test/optimistic-key.test.ts`). The runtime half is here: a mutation whose
 * optimistic payload leaves that field unresolved writes the record under a **generated** id, so the
 * insert is readable immediately; when the server answers with the real id the record and every
 * reference to it (a list membership, a link) are remapped; a rollback drops the temporary record
 * with the layer; and a remap whose temporary record is gone is reported instead of leaving a
 * dangling id behind.
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type FieldSpec,
  type SubscriptionSelection,
} from '../../src/index.js';
import { createMockTransport, flush, type MockTransport } from '../helpers/mockTransport.js';

const KEYS: Readonly<Record<string, readonly string[]>> = {
  Species: ['id'],
  ToggleFavoriteOutput: ['id'],
};

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const idField = (extra: Partial<FieldSpec> = {}): FieldSpec => ({
  type: 'ID',
  modifiers: 'ID!',
  keyRaw: 'id',
  visible: true,
  ...extra,
});

const scalar = (type: string, keyRaw: string): FieldSpec => ({
  type,
  modifiers: `${type}!`,
  keyRaw,
  visible: true,
});

/** `favorites @list(name: "FavoriteSpecies") { id name }`. */
const listsSelection: SubscriptionSelection = {
  fields: {
    favorites: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'favorites',
      visible: true,
      list: { name: 'FavoriteSpecies', connection: false, type: 'Species' },
      selection: { fields: { __typename: TYPENAME, id: idField(), name: scalar('String', 'name') } },
    },
  },
};

interface ListsData {
  readonly favorites: readonly { readonly id?: number; readonly name?: string }[] | null;
}

function listsArtifact(): Artifact<'query', ListsData> {
  return {
    name: 'Lists',
    kind: 'query',
    hash: 'lists-hash',
    raw: 'query Lists { favorites { id name } }',
    rootType: 'Query',
    selection: listsSelection,
    stripVariables: [],
    pluginData: {},
    policy: 'CacheOrNetwork',
  };
}

interface CreateData {
  readonly createSpecies: {
    readonly id?: string;
    readonly species?: { readonly id?: number; readonly name?: string } | null;
  } | null;
}

/**
 * The mutation the compiler emits for `createSpecies(name: $name) { id species { id @optimisticKey
 * name ...FavoriteSpecies_insert } }`: the `species` field carries the list insert operation and its
 * `id` is the documented `@optimisticKey` field, and the artifact carries `optimisticKeys: true`.
 */
function createArtifact(): Artifact<'mutation', CreateData> {
  return {
    name: 'CreateSpecies',
    kind: 'mutation',
    hash: 'create-hash',
    raw: 'mutation CreateSpecies($name: String!) { createSpecies(name: $name) { id species { id name } } }',
    rootType: 'Mutation',
    optimisticKeys: true,
    selection: {
      fields: {
        createSpecies: {
          type: 'ToggleFavoriteOutput',
          modifiers: 'ToggleFavoriteOutput',
          keyRaw: 'createSpecies(name: $name)',
          nullable: true,
          visible: true,
          selection: {
            fields: {
              __typename: TYPENAME,
              id: idField(),
              species: {
                type: 'Species',
                modifiers: 'Species',
                keyRaw: 'species',
                nullable: true,
                visible: true,
                operations: [{ action: 'insert', list: 'FavoriteSpecies', position: 'last', target: 'single' }],
                selection: {
                  fields: {
                    __typename: TYPENAME,
                    id: idField({ optimisticKey: true }),
                    name: scalar('String', 'name'),
                  },
                },
              },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };
}

const CONFIRMED = {
  data: {
    createSpecies: {
      __typename: 'ToggleFavoriteOutput',
      id: 'p1',
      species: { __typename: 'Species', id: 42, name: 'Bulbasaur' },
    },
  },
} as const;

/** The optimistic payload: the app supplies no id for the created species, which is the point. */
const OPTIMISTIC = {
  createSpecies: {
    __typename: 'ToggleFavoriteOutput',
    id: 'p1',
    species: { __typename: 'Species', name: 'Bulbasaur' },
  },
} as const;

function runtime(): { readonly client: ReturnType<typeof createClient>; readonly mock: MockTransport } {
  const mock = createMockTransport();
  const client = createClient({ fetch: mock.fetch, keys: KEYS, defaultKeys: ['id'] });
  return { client, mock };
}

/** Loads the favourites list so `FavoriteSpecies` is registered and populated. */
async function loadLists(client: ReturnType<typeof createClient>, mock: MockTransport): Promise<void> {
  mock.respond('Lists', {
    data: {
      favorites: [
        { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        { __typename: 'Species', id: 2, name: 'Ivysaur' },
      ],
    },
  });
  await client.query(listsArtifact(), { variables: {} });
  await flush();
}

/** The record ids of the list, with the generated prefix kept visible for the assertions. */
function listIds(client: ReturnType<typeof createClient>): readonly string[] {
  return client.cache.lists.ids('FavoriteSpecies');
}

describe('@optimisticKey', () => {
  it('writes an unresolved key under a generated id that is readable immediately', async () => {
    const { client, mock } = runtime();
    await loadLists(client, mock);

    const promise = client.mutate(createArtifact(), {
      variables: { name: 'Bulbasaur' },
      optimistic: OPTIMISTIC,
    });
    await flush();

    const ids = listIds(client);
    expect(ids).toHaveLength(3);
    const temporary = ids[2];
    if (temporary === undefined) {
      throw new Error('the optimistic insert is missing from the list');
    }
    expect(temporary.startsWith('Species:@@optimistic:')).toBe(true);
    // the record itself is readable at the generated id, and so is the link the payload wrote
    expect(client.cache.storage.resolve(temporary, 'name').value).toBe('Bulbasaur');
    expect(client.cache.storage.resolve('ToggleFavoriteOutput:p1', 'species').value).toBe(temporary);

    mock.respond('CreateSpecies', CONFIRMED);
    await promise;
    await flush();
    client.dispose();
  });

  it('remaps the record and every reference when the server id arrives', async () => {
    const { client, mock } = runtime();
    await loadLists(client, mock);

    const promise = client.mutate(createArtifact(), {
      variables: { name: 'Bulbasaur' },
      optimistic: OPTIMISTIC,
    });
    await flush();
    const temporary = listIds(client)[2] ?? '';
    expect(temporary.startsWith('Species:@@optimistic:')).toBe(true);

    mock.respond('CreateSpecies', CONFIRMED);
    await promise;
    await flush();

    // the list membership and the parent link both point at the real id
    expect(listIds(client)).toEqual(['Species:1', 'Species:2', 'Species:42']);
    expect(client.cache.storage.resolve('ToggleFavoriteOutput:p1', 'species').value).toBe('Species:42');
    // the record's own fields moved with it, and the temporary record is gone from the cache
    expect(client.cache.storage.resolve('Species:42', 'name').value).toBe('Bulbasaur');
    const serialized = client.serialize();
    expect(serialized.records['Species:42']?.['name']).toBe('Bulbasaur');
    expect(serialized.records[temporary]).toBeUndefined();
    client.dispose();
  });

  it('removes the temporary record and its references on a rollback', async () => {
    const { client, mock } = runtime();
    await loadLists(client, mock);

    const promise = client.mutate(createArtifact(), {
      variables: { name: 'Bulbasaur' },
      optimistic: OPTIMISTIC,
    });
    await flush();
    const temporary = listIds(client)[2] ?? '';
    expect(temporary.startsWith('Species:@@optimistic:')).toBe(true);

    mock.respond('CreateSpecies', { fail: 'network' });
    await expect(promise).rejects.toThrow(/rejected before a response existed/);
    await flush();

    // the layer is gone: the optimistic membership, the link and the record with it
    expect(listIds(client)).toEqual(['Species:1', 'Species:2']);
    expect(client.cache.storage.resolve('ToggleFavoriteOutput:p1', 'species').found).toBe(false);
    expect(client.cache.storage.resolve(temporary, 'name').found).toBe(false);
    client.dispose();
  });

  it('reports a remap whose temporary record is gone instead of leaving a dangling id', async () => {
    const { client, mock } = runtime();
    await loadLists(client, mock);

    const promise = client.mutate(createArtifact(), {
      variables: { name: 'Bulbasaur' },
      optimistic: OPTIMISTIC,
    });
    await flush();
    const temporary = listIds(client)[2] ?? '';

    // something removed the optimistic record before the server answered (here: a delete landed on
    // the row). The confirmed id can no longer move the record; the remap has to say so rather than
    // leaving a generated id in the cache.
    client.cache.delete(temporary, { layer: client.cache.storage.topLayer() });

    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => {
      warnings.push(message);
    };
    try {
      mock.respond('CreateSpecies', CONFIRMED);
      await promise;
      await flush();
    } finally {
      console.warn = original;
    }

    expect(warnings.some((message) => message.includes('@optimisticKey'))).toBe(true);
    expect(warnings.some((message) => message.includes(temporary))).toBe(true);
    // no generated id survives anywhere: the delete that removed the optimistic row wins for the
    // list membership, which is the documented outcome of removing a record that is still in flight
    expect(listIds(client)).toEqual(['Species:1', 'Species:2']);
    expect(listIds(client).some((id) => id.includes('@@optimistic:'))).toBe(false);
    expect(client.serialize().records[temporary]).toBeUndefined();
    // the confirmed record itself is on the wire under its real id: only the remap was skipped
    expect(client.cache.storage.resolve('Species:42', 'name').value).toBe('Bulbasaur');
    client.dispose();
  });
});
