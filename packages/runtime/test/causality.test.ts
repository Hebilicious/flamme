import { describe, expect, it } from 'vitest';

import {
  changedVariableNames,
  createClient,
  observeRequestTrace,
  type Artifact,
  type FragmentReference,
  type RefetchTargetSpec,
  type TransportResponse,
} from '../src/index.js';
import { createMockClient, requestLog } from '../src/testing.js';
import {
  INFO_VARIABLES,
  KEYS,
  infoArtifact,
  infoPayload,
  type InfoData,
} from './client/fixture.js';

const NODE_TARGET: RefetchTargetSpec = {
  field: 'node',
  argName: 'id',
  argType: 'ID!',
  keyField: 'id',
  targetType: 'Species',
  inlineFragment: true,
  batchField: 'nodes',
  batchArg: 'ids',
  batchArgType: '[ID!]!',
};

function makeSpeciesCompanion(): Artifact<'query'> {
  const selection = {
    fields: {
      __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
      id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
      name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      bio: { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true },
    },
  };
  return {
    name: 'SpeciesBio_Refetch_Query',
    kind: 'query',
    hash: 'species-bio-refetch-hash',
    raw: 'query SpeciesBio_Refetch_Query($id: ID!) { node(id: $id) { __typename ... on Species { id name bio } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    refetchTarget: NODE_TARGET,
    input: { fields: { id: 'ID!' }, types: {}, defaults: {}, runtimeScalars: {} },
    selection: {
      fields: {
        node: {
          type: 'Node',
          modifiers: 'Node',
          keyRaw: 'node(id: $id)',
          visible: true,
          abstractFields: { Species: selection },
        },
      },
    },
  };
}

function makeSpeciesBioFragment(companion: Artifact<'query'>): Artifact<'fragment'> {
  return {
    name: 'SpeciesBio',
    kind: 'fragment',
    hash: 'species-bio-frag-hash',
    raw: 'fragment SpeciesBio on Species { id name bio }',
    rootType: 'Species',
    stripVariables: [],
    pluginData: {},
    refetchTarget: NODE_TARGET,
    refetchArtifact: companion,
    selection: {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        bio: { type: 'String', modifiers: 'String', keyRaw: 'bio', visible: true },
      },
    },
  };
}

function makePaginatedArtifact(): Artifact<'query'> {
  const selection = {
    fields: {
      species: {
        type: 'SpeciesConnection',
        modifiers: 'SpeciesConnection!',
        keyRaw: 'species(first: $first, after: $after)::paginated',
        visible: true,
        list: { name: 'All_Species', type: 'Species', connection: true },
        selection: {
          fields: {
            edges: {
              type: 'SpeciesEdge',
              modifiers: '[SpeciesEdge!]!',
              keyRaw: 'edges',
              visible: true,
              selection: {
                fields: {
                  cursor: { type: 'String', modifiers: 'String!', keyRaw: 'cursor', visible: true },
                  node: {
                    type: 'Species',
                    modifiers: 'Species!',
                    keyRaw: 'node',
                    visible: true,
                    selection: {
                      fields: {
                        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                        id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                        name: {
                          type: 'String',
                          modifiers: 'String!',
                          keyRaw: 'name',
                          visible: true,
                        },
                      },
                    },
                  },
                },
              },
            },
            pageInfo: {
              type: 'PageInfo',
              modifiers: 'PageInfo!',
              keyRaw: 'pageInfo',
              visible: true,
              selection: {
                fields: {
                  hasNextPage: {
                    type: 'Boolean',
                    modifiers: 'Boolean!',
                    keyRaw: 'hasNextPage',
                    visible: true,
                  },
                  hasPreviousPage: {
                    type: 'Boolean',
                    modifiers: 'Boolean!',
                    keyRaw: 'hasPreviousPage',
                    visible: true,
                  },
                  startCursor: {
                    type: 'String',
                    modifiers: 'String',
                    keyRaw: 'startCursor',
                    visible: true,
                  },
                  endCursor: {
                    type: 'String',
                    modifiers: 'String',
                    keyRaw: 'endCursor',
                    visible: true,
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  return {
    name: 'SpeciesList',
    kind: 'query',
    hash: 'species-list-page-hash',
    raw: 'query SpeciesList($first: Int, $after: String) { species(first: $first, after: $after) { edges { cursor node { id name } } pageInfo { hasNextPage hasPreviousPage startCursor endCursor } } }',
    rootType: 'Query',
    stripVariables: [],
    pluginData: {},
    input: {
      fields: { first: 'Int', after: 'String' },
      types: {},
      defaults: { first: 1 },
      runtimeScalars: {},
    },
    refetch: {
      path: ['species'],
      method: 'cursor',
      pageSize: 1,
      embedded: false,
      targetType: 'Query',
      paginated: true,
      direction: 'forward',
      mode: 'Infinite',
    },
    selection,
  };
}

describe('causal request observability and requestLog', () => {
  it('assigns monotonic per-client correlation IDs and records network, cache-hit, aborted, and failed outcomes', async () => {
    const mock = createMockClient({ keys: KEYS, unmatched: 'park' });
    const log = requestLog(mock);
    const info: Artifact<'query', InfoData> = { ...infoArtifact(), policy: 'CacheOrNetwork' };

    mock.respond(info, { data: infoPayload({ id: 1 }) });
    await mock.client.query<InfoData>(info, {
      variables: INFO_VARIABLES,
      cause: { reason: 'mount' },
    });

    await mock.client.query<InfoData>(info, {
      variables: INFO_VARIABLES,
      cause: { reason: 'mount' },
    });

    const controller = new AbortController();
    const aborted = mock.client.query<InfoData>(info, {
      variables: { id: 2 },
      cause: { reason: 'refetch' },
      signal: controller.signal,
    });
    controller.abort();
    await expect(aborted).rejects.toThrow(/abort/i);

    mock.respond(info, { errors: [{ message: 'Boom' }] });
    await expect(
      mock.client.query<InfoData>(info, {
        variables: { id: 3 },
        cause: { reason: 'manual' },
      }),
    ).rejects.toEqual([{ message: 'Boom' }]);

    expect(log.entries.map((entry) => entry.correlationId)).toEqual([1, 2, 3, 4]);
    expect(log.entries.map((entry) => entry.outcome)).toEqual([
      'network',
      'cache-hit',
      'aborted',
      'failed',
    ]);
    expect(log.sent).toEqual([
      'Info [mount] -> network (#1)',
      'Info [mount] -> cache-hit (#2)',
      'Info [refetch] -> aborted (#3)',
      'Info [manual] -> failed (#4)',
    ]);

    log.clear();
    expect(log.entries).toEqual([]);
    expect(log.sent).toEqual([]);

    log.stop();
    mock.respond(info, { data: infoPayload({ id: 4 }) });
    await mock.client.query<InfoData>(info, { variables: { id: 4 } });
    expect(log.entries).toEqual([]);
    mock.dispose();
  });

  it('merges multiple causes onto a deduped leader and links the joiner with after', async () => {
    const mock = createMockClient({ keys: KEYS, unmatched: 'park' });
    const log = requestLog(mock);
    const info = infoArtifact();

    const first = mock.client.query<InfoData>(info, {
      variables: { id: 25 },
      cause: { reason: 'mount' },
    });
    const second = mock.client.query<InfoData>(info, {
      variables: { id: 25 },
      cause: { reason: 'refetch' },
    });

    mock.respond(info, { data: infoPayload({ id: 25 }) });
    await Promise.all([first, second]);

    const leader = log.entries.find((entry) => entry.outcome === 'network');
    const joiner = log.entries.find((entry) => entry.outcome === 'deduped');

    expect(leader).toBeDefined();
    expect(joiner).toBeDefined();
    expect(leader?.causes.map((cause) => cause.reason)).toEqual(['mount', 'refetch']);
    expect(joiner?.after).toBe(leader?.correlationId);
    expect(joiner?.cause.reason).toBe('refetch');
    expect(log.sent).toContain(
      `Info [mount+refetch] -> network (#${String(leader?.correlationId)})`,
    );
    expect(log.sent).toContain(
      `Info [refetch] -> deduped (#${String(joiner?.correlationId)} after #${String(leader?.correlationId)})`,
    );
    log.stop();
    mock.dispose();
  });

  it('tags page loads, fragment refetch, missing-fields recovery, and client-defer with parent after link', async () => {
    const companion = makeSpeciesCompanion();
    const fragment = makeSpeciesBioFragment(companion);
    const paginated = makePaginatedArtifact();
    const clientDeferredQuery: Artifact<'query'> = {
      name: 'SpeciesWithDeferredBio',
      kind: 'query',
      hash: 'species-client-defer-hash',
      raw: 'query SpeciesWithDeferredBio($id: ID!) { species(id: $id) { id name } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      deferred: [
        {
          label: 'bio',
          path: ['species'],
          kind: 'fragment',
          client: true,
          fragment: 'SpeciesBio',
        },
      ],
      clientDeferredArtifacts: {
        SpeciesBio: companion,
      },
      input: { fields: { id: 'ID!' }, types: {}, defaults: {}, runtimeScalars: {} },
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species!',
            keyRaw: 'species(id: $id)',
            visible: true,
            selection: {
              fields: {
                __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
              fragments: {
                SpeciesBio: { arguments: {}, defaults: {} },
              },
            },
          },
        },
      },
    };

    const client = createClient({
      keys: KEYS,
      fetch: async (request): Promise<TransportResponse> => {
        if (request.operationName === 'SpeciesList') {
          const cursor = request.variables['after'];
          if (cursor === undefined) {
            return {
              data: {
                species: {
                  edges: [
                    {
                      cursor: 'c1',
                      node: { __typename: 'Species', id: '1', name: 'Bulbasaur' },
                    },
                  ],
                  pageInfo: {
                    hasNextPage: true,
                    hasPreviousPage: false,
                    startCursor: 'c1',
                    endCursor: 'c1',
                  },
                },
              },
            };
          }
          return {
            data: {
              species: {
                edges: [
                  {
                    cursor: 'c2',
                    node: { __typename: 'Species', id: '2', name: 'Ivysaur' },
                  },
                ],
                pageInfo: {
                  hasNextPage: false,
                  hasPreviousPage: true,
                  startCursor: 'c2',
                  endCursor: 'c2',
                },
              },
            },
          };
        }
        if (request.operationName === 'SpeciesBio_Refetch_Query') {
          return {
            data: {
              node: { __typename: 'Species', id: '1', name: 'Bulbasaur', bio: 'Seed' },
            },
          };
        }
        if (request.operationName === 'SpeciesBio_Missing_Query') {
          return {
            data: {
              nodes: [
                { __typename: 'Species', id: '1', name: 'Bulbasaur', bio: 'Seed' },
                { __typename: 'Species', id: '2', name: 'Ivysaur', bio: 'Herb' },
              ],
            },
          };
        }
        if (request.operationName === 'SpeciesBio_Refetch_Query_Missing_Query') {
          return {
            data: {
              node: { __typename: 'Species', id: '7', name: 'Squirtle', bio: 'Tiny Turtle' },
            },
          };
        }
        if (request.operationName === 'SpeciesWithDeferredBio') {
          return {
            data: {
              species: { __typename: 'Species', id: '7', name: 'Squirtle' },
            },
          };
        }
        return { data: {} };
      },
    });
    const log = requestLog(client);

    await client.query(paginated, { variables: { first: 1 }, cause: { reason: 'mount' } });
    await client.fetchNextPage(paginated, { first: 1, after: 'c1' });

    const ref1: FragmentReference = { parent: 'Species:1', variables: {} };
    const ref2: FragmentReference = { parent: 'Species:2', variables: {} };
    await Promise.all([
      client.fetchMissingFields(fragment, ref1),
      client.fetchMissingFields(fragment, ref1, {
        cause: { reason: 'missing-fields', detail: 'duplicate-same-tick' },
      }),
      client.fetchMissingFields(fragment, ref2),
    ]);

    await client.refetchFragment(companion, ref1);

    await client.query(clientDeferredQuery, {
      variables: { id: '7' },
      cause: { reason: 'mount' },
    });

    const pageEntry = log.entries.find((entry) => entry.cause.reason === 'page');
    const missingEntry = log.entries.find(
      (entry) => entry.cause.reason === 'missing-fields' && entry.outcome === 'network',
    );
    const missingJoiner = log.entries.find(
      (entry) => entry.cause.reason === 'missing-fields' && entry.outcome === 'deduped',
    );
    const refetchEntry = log.entries.find((entry) => entry.cause.reason === 'refetch');
    const deferParent = log.entries.find(
      (entry) => entry.operationName === 'SpeciesWithDeferredBio',
    );
    const deferChild = log.entries.find((entry) => entry.cause.reason === 'client-defer');

    expect(pageEntry?.outcome).toBe('network');
    expect(missingEntry?.causes.map((cause) => cause.reason)).toEqual([
      'missing-fields',
      'missing-fields',
      'missing-fields',
    ]);
    expect(missingJoiner?.after).toBe(missingEntry?.correlationId);
    expect(missingJoiner?.cause.detail).toBe('duplicate-same-tick');
    expect(refetchEntry?.operationName).toBe('SpeciesBio_Refetch_Query');
    expect(deferParent).toBeDefined();
    expect(deferChild?.after).toBe(deferParent?.correlationId);
    expect(deferChild?.outcome).toBe('network');

    const ids = log.entries.map((entry) => entry.correlationId);
    expect(new Set(ids).size).toBe(ids.length);
    log.stop();
    client.dispose();
  });

  it('isolates throwing trace observers and handles circular failure payloads without affecting requests', async () => {
    const mock = createMockClient({ keys: KEYS });
    const stopThrowing = observeRequestTrace(mock.client, () => {
      throw new Error('observer crashed');
    });
    const log = requestLog(mock);
    const info = infoArtifact();

    mock.respond(info, { data: infoPayload({ id: 1 }) });
    const result = await mock.client.query<InfoData>(info, {
      variables: INFO_VARIABLES,
      cause: { reason: 'mount' },
    });
    expect(result.data?.species?.id).toBe(1);
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]?.outcome).toBe('network');

    const circular: Record<string, unknown> = { code: 'CIRCULAR' };
    circular['self'] = circular;
    const throwingError = new Error('hidden');
    Object.defineProperty(throwingError, 'message', {
      get() {
        throw new Error('getter boom');
      },
    });
    let thrownValue: unknown = circular;
    const failureClient = createClient({
      keys: KEYS,
      fetch: async () => ({ data: {} }),
      plugins: [
        {
          name: 'throw-custom',
          beforeNetwork() {
            throw thrownValue;
          },
        },
      ],
    });
    const failureLog = requestLog(failureClient);
    await expect(
      failureClient.query<InfoData>(info, {
        variables: { id: 99 },
        cause: { reason: 'refetch' },
      }),
    ).rejects.toBe(circular);
    expect(failureLog.entries).toHaveLength(1);
    expect(failureLog.entries[0]?.outcome).toBe('failed');
    expect(failureLog.entries[0]?.errors).toEqual(['[unserializable error]']);

    thrownValue = throwingError;
    await expect(
      failureClient.query<InfoData>(info, {
        variables: { id: 100 },
        cause: { reason: 'refetch' },
      }),
    ).rejects.toBe(throwingError);
    expect(failureLog.entries).toHaveLength(2);
    expect(failureLog.entries[1]?.outcome).toBe('failed');
    expect(failureLog.entries[1]?.errors).toEqual(['[unserializable error]']);

    const companion = makeSpeciesCompanion();
    const fragment = makeSpeciesBioFragment(companion);
    const resetClient = createClient({
      keys: KEYS,
      fetch: async () => ({ data: {} }),
    });
    resetClient.cache.storage.set('Species:5', 'id', '5', resetClient.cache.storage.baseLayer());
    const resetLog = requestLog(resetClient);
    const pendingRef: FragmentReference = { parent: 'Species:5', variables: {} };
    const firstMissing = resetClient.fetchMissingFields(fragment, pendingRef);
    const joinedMissing = resetClient.fetchMissingFields(fragment, pendingRef, {
      cause: { reason: 'missing-fields', detail: 'buffered-joiner' },
    });
    resetClient.cache.clearData();
    await Promise.all([firstMissing, joinedMissing]);

    expect(resetLog.entries).toHaveLength(2);
    expect(resetLog.entries[0]?.outcome).toBe('aborted');
    expect(resetLog.entries[0]?.causes).toHaveLength(2);
    expect(resetLog.entries[1]?.outcome).toBe('aborted');
    expect(resetLog.entries[1]?.cause.detail).toBe('buffered-joiner');
    expect(resetLog.entries[1]?.after).toBe(resetLog.entries[0]?.correlationId);

    resetLog.stop();
    resetClient.dispose();
    failureLog.stop();
    failureClient.dispose();
    stopThrowing();
    log.stop();
    mock.dispose();
  });

  it('changedVariableNames reports sorted changed keys without capturing values', () => {
    const changed = changedVariableNames(
      { id: 1, secret: 'old-token', unchanged: true },
      { id: 2, secret: 'new-secret-value', unchanged: true, extra: 'added' },
    );
    expect(changed).toEqual(['extra', 'id', 'secret']);
    expect(JSON.stringify(changed)).not.toContain('new-secret-value');
  });
});
