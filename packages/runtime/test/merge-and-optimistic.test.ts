/**
 * Tests for FLM-169 runtime ergonomics:
 * - `mergeTypes` opt-in field-level merging for embedded value objects without dev warnings
 * - Field-scoped optimistic-overlay warnings (no false warnings on unrelated uncached queries)
 * - Root `@loading` frame merging when a counted list placeholder is merged into a cached root
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Cache,
  createClient,
  isLoaded,
  isPending,
  readDocument,
  type Artifact,
  type SubscriptionSelection,
} from '../src/index.js';
import { createMockTransport, flush } from './helpers/mockTransport.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const SPRITE_FRONT_ONLY: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: 1)',
      visible: true,
      selection: {
        fields: {
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          sprites: {
            type: 'SpeciesSprites',
            modifiers: 'SpeciesSprites!',
            keyRaw: 'sprites',
            visible: true,
            selection: {
              fields: {
                front: { type: 'String', modifiers: 'String!', keyRaw: 'front', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

const SPRITE_FULL: SubscriptionSelection = {
  fields: {
    species: {
      type: 'Species',
      modifiers: 'Species',
      keyRaw: 'species(id: 1)',
      visible: true,
      selection: {
        fields: {
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          sprites: {
            type: 'SpeciesSprites',
            modifiers: 'SpeciesSprites!',
            keyRaw: 'sprites',
            visible: true,
            selection: {
              fields: {
                front: { type: 'String', modifiers: 'String!', keyRaw: 'front', visible: true },
                back: { type: 'String', modifiers: 'String!', keyRaw: 'back', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

describe('mergeTypes embedded value-object merging', () => {
  it('merges overlapping embedded selections without warning and preserves sibling fields on scalar update', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cache = new Cache({
      keys: { Species: ['id'] },
      mergeTypes: ['SpeciesSprites'],
    });

    cache.write({
      selection: SPRITE_FULL,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          sprites: { __typename: 'SpeciesSprites', front: '/front-v1.png', back: '/back.png' },
        },
      },
    });
    cache.write({
      selection: SPRITE_FRONT_ONLY,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          sprites: { __typename: 'SpeciesSprites', front: '/front-v2.png' },
        },
      },
    });

    const read = cache.read<{
      readonly species: {
        readonly id: number;
        readonly sprites: { readonly front: string; readonly back: string };
      };
    }>({ selection: SPRITE_FULL });

    expect(warn).not.toHaveBeenCalled();
    expect(read.partial).toBe(false);
    expect(read.data?.species.sprites).toEqual({
      front: '/front-v2.png',
      back: '/back.png',
    });
  });

  it('keeps warning for embedded types not listed in mergeTypes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cache = new Cache({ keys: { Species: ['id'] } });

    cache.write({
      selection: SPRITE_FULL,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          sprites: { __typename: 'SpeciesSprites', front: '/front-v1.png', back: '/back.png' },
        },
      },
    });
    cache.write({
      selection: SPRITE_FRONT_ONLY,
      data: {
        species: {
          __typename: 'Species',
          id: 1,
          sprites: { __typename: 'SpeciesSprites', front: '/front-v1.png' },
        },
      },
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('SpeciesSprites');
  });
});

describe('scoped optimistic-overlay DEV warnings', () => {
  const speciesListArtifact: Artifact<'query', { readonly speciesCount: number }> = {
    name: 'SpeciesList',
    kind: 'query',
    hash: 'species-list-hash',
    raw: 'query SpeciesList { speciesCount }',
    rootType: 'Query',
    selection: {
      fields: {
        speciesCount: { type: 'Int', modifiers: 'Int!', keyRaw: 'speciesCount', visible: true },
      },
    },
    stripVariables: [],
    pluginData: {},
  };

  const speciesDetailArtifact: Artifact<
    'query',
    { readonly species: { readonly id: number; readonly name: string; readonly note: string } }
  > = {
    name: 'SpeciesDetail',
    kind: 'query',
    hash: 'species-detail-hash',
    raw: 'query SpeciesDetail($id: Int!) { species(id: $id) { id name note } }',
    rootType: 'Query',
    input: { fields: { id: 'Int!' }, types: {}, defaults: {}, runtimeScalars: {} },
    selection: {
      fields: {
        species: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'species(id: $id)',
          visible: true,
          selection: {
            fields: {
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              note: { type: 'String', modifiers: 'String!', keyRaw: 'note', visible: true },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };

  const setNameMutation: Artifact<'mutation'> = {
    name: 'SetName',
    kind: 'mutation',
    hash: 'set-name-hash',
    raw: 'mutation SetName($id: Int!, $name: String!) { setName(id: $id, name: $name) { id name } }',
    rootType: 'Mutation',
    input: { fields: { id: 'Int!', name: 'String!' }, types: {}, defaults: {}, runtimeScalars: {} },
    selection: {
      fields: {
        setName: {
          type: 'Species',
          modifiers: 'Species',
          keyRaw: 'setName(id: $id, name: $name)',
          visible: true,
          selection: {
            fields: {
              id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
        },
      },
    },
    stripVariables: [],
    pluginData: {},
  };

  it('does not warn for an unrelated uncached query while an optimistic overlay is active', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Species: ['id'] } });

    const pendingMutation = client.mutate(setNameMutation, {
      variables: { id: 25, name: 'Pikachu' },
      optimistic: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await flush();

    const listStore = client.observe({ artifact: speciesListArtifact });
    listStore.subscribe(() => {});
    await listStore.send({ policy: 'CacheOnly' });

    expect(warn).not.toHaveBeenCalled();

    mock.respond('SetName', {
      data: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await pendingMutation;
  });

  it('still warns when an optimistic overlay touches a record and omits a field read by a query', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Species: ['id'] } });

    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: 25)',
            visible: true,
            selection: {
              fields: {
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              },
            },
          },
        },
      },
      data: { species: { __typename: 'Species', id: 25 } },
    });

    const pendingMutation = client.mutate(setNameMutation, {
      variables: { id: 25, name: 'Pikachu' },
      optimistic: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await flush();

    const detailStore = client.observe({
      artifact: speciesDetailArtifact,
      variables: { id: 25 },
    });
    detailStore.subscribe(() => {});
    await detailStore.send({ policy: 'CacheOnly' });

    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.[0])).toContain('SpeciesDetail');
    expect(String(warn.mock.calls[0]?.[0])).toContain('note');

    mock.respond('SetName', {
      data: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await pendingMutation;
  });

  it('does not warn when an optimistic overlay updates a different field on an existing entity', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Species: ['id'] } });

    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id: 25)',
            visible: true,
            selection: {
              fields: {
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
              },
            },
          },
        },
      },
      data: { species: { __typename: 'Species', id: 25 } },
    });

    const pendingMutation = client.mutate(setNameMutation, {
      variables: { id: 25, name: 'Pikachu' },
      optimistic: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await flush();

    const noteOnlyFragment: Artifact<'fragment', { readonly note: string }> = {
      name: 'SpeciesNote',
      kind: 'fragment',
      hash: 'species-note-hash',
      raw: 'fragment SpeciesNote on Species { note }',
      rootType: 'Species',
      selection: {
        fields: {
          note: { type: 'String', modifiers: 'String!', keyRaw: 'note', visible: true },
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    const read = client.readFragment(noteOnlyFragment, { parent: 'Species:25', variables: {} });
    expect(read.data).toBeNull();
    expect(read.partial).toBe(true);
    expect(warn).not.toHaveBeenCalled();

    mock.respond('SetName', {
      data: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await pendingMutation;
  });

  it('skips creating an optimistic layer and emits no optimistic warnings on non-optimistic mutations', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mock = createMockTransport();
    const client = createClient({ fetch: mock.fetch, keys: { Species: ['id'] } });

    const setNameWithNote: Artifact<'mutation'> = {
      ...setNameMutation,
      name: 'SetNameWithNote',
      hash: 'set-name-with-note-hash',
      selection: {
        fields: {
          setName: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'setName(id: $id, name: $name)',
            visible: true,
            selection: {
              fields: {
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
                note: { type: 'String', modifiers: 'String', keyRaw: 'note', visible: true },
              },
            },
          },
        },
      },
    };

    const mutationStore = client.observe({
      artifact: setNameWithNote,
      variables: { id: 25, name: 'Pikachu' },
    });
    const pendingStoreSend = mutationStore.send({ variables: { id: 25, name: 'Pikachu' } });
    await flush();
    expect(client.cache.storage.layers).toHaveLength(1);

    mock.respond('SetNameWithNote', {
      data: { setName: { __typename: 'Species', id: 25, name: 'Pikachu' } },
    });
    await pendingStoreSend;
    expect(client.cache.storage.layers).toHaveLength(1);
    expect(mutationStore.state.fetching).toBe(false);

    const pendingOneShot = client.mutate(setNameWithNote, {
      variables: { id: 26, name: 'Raichu' },
    });
    await flush();
    expect(client.cache.storage.layers).toHaveLength(1);

    mock.respond('SetNameWithNote', {
      data: { setName: { __typename: 'Species', id: 26, name: 'Raichu' } },
    });
    await pendingOneShot;
    expect(client.cache.storage.layers).toHaveLength(1);

    const abortController = new AbortController();
    const aborted = client.mutate(setNameWithNote, {
      variables: { id: 27, name: 'Sandshrew' },
      signal: abortController.signal,
    });
    await flush();
    expect(client.cache.storage.layers).toHaveLength(1);
    abortController.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.cache.storage.layers).toHaveLength(1);

    const pendingCleanup = mutationStore.send({ variables: { id: 28, name: 'Sandslash' } });
    await flush();
    expect(client.cache.storage.layers).toHaveLength(1);
    mutationStore.cleanup();
    await pendingCleanup.catch(() => undefined);
    expect(mutationStore.state.fetching).toBe(false);
    expect(client.cache.storage.layers).toHaveLength(1);

    expect(warn).not.toHaveBeenCalled();
    client.dispose();
  });
});

describe('root @loading frame with counted list placeholder', () => {
  it('marks the merged root object as a loading frame when a counted list is still pending', () => {
    const cache = new Cache({ keys: { Species: ['id'] } });
    const artifact: Artifact<'query', Record<string, unknown>> = {
      name: 'SpeciesList',
      kind: 'query',
      hash: 'species-list-loading-hash',
      raw: 'query SpeciesList @loading { speciesCount speciesList @loading(count: 2) { id name } }',
      rootType: 'Query',
      enableLoadingState: 'global',
      selection: {
        fields: {
          speciesCount: {
            type: 'Int',
            modifiers: 'Int!',
            keyRaw: 'speciesCount',
            visible: true,
            loading: { kind: 'value' },
          },
          speciesList: {
            type: 'Species',
            modifiers: '[Species!]!',
            keyRaw: 'speciesList',
            visible: true,
            loading: { kind: 'continue', list: { depth: 1, count: 2 } },
            selection: {
              fields: {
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
        },
      },
      stripVariables: [],
      pluginData: {},
    };

    cache.write({
      selection: {
        fields: {
          speciesCount: { type: 'Int', modifiers: 'Int!', keyRaw: 'speciesCount', visible: true },
        },
      },
      data: { speciesCount: 1025 },
    });

    const read = readDocument<Record<string, unknown>>(cache, artifact, {});
    expect(read.data).not.toBeNull();
    expect(isLoaded(read.data)).toBe(false);
    expect(isPending(read.data?.['speciesList'])).toBe(true);
    expect(read.data?.['speciesCount']).toBe(1025);
  });
});
