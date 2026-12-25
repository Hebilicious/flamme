/**
 * Targeted per-label `@defer` occurrence retry in `@flamme-graphql/runtime` (FLM-187):
 *
 * - Clearing `MissingFieldBatcher.#attempted` for one failed keyed deferred fragment occurrence
 *   so an explicit retry refetches only that fragment and recovers to `ready`.
 * - Preserving sibling occurrence and sibling label errors across both client-mode and
 *   server-streaming `@defer` retries, plus clean `AbortSignal` rollback.
 * - Reporting `canRetry: false` and performing zero network requests for unresolvable targets
 *   (inline `@defer`, unkeyed embedded objects, `@stream`, missing companion).
 */
import { describe, expect, it } from 'vitest';

import {
  createClient,
  fragmentKey,
  isFragmentRef,
  type Artifact,
  type FieldSpec,
  type FragmentReference,
  type IncrementalPatch,
  type SubscriptionSelection,
  type TransportFn,
  type TransportRequest,
} from '../src/index.js';

function readFragmentRef(value: unknown, name: string): FragmentReference {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Expected masked object for ${name}`);
  }
  const marker: unknown = Reflect.get(value, fragmentKey);
  if (typeof marker !== 'object' || marker === null) {
    throw new Error(`Missing fragment marker for ${name}`);
  }
  const entry: unknown = Reflect.get(marker, name);
  if (!isFragmentRef(entry)) {
    throw new Error(`Missing fragment reference for ${name}`);
  }
  return entry;
}

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

function makeCompanion(fragmentName: string, fieldName: string, hash: string): Artifact<'query'> {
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

const evoCompanion = makeCompanion('SpeciesEvo', 'evolution_label', 'retry-evo-refetch-hash');
const loreCompanion = makeCompanion('SpeciesLore', 'lore_text', 'retry-lore-refetch-hash');

const evoSelection: SubscriptionSelection = {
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

const loreSelection: SubscriptionSelection = {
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

const clientDualPanel: Artifact<'fragment'> = {
  name: 'ClientDualPanel',
  kind: 'fragment',
  hash: 'client-dual-panel-hash',
  raw: 'fragment ClientDualPanel on Species { id name }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  partial: false,
  deferred: [
    { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo', client: true },
    { label: 'lore', path: [], kind: 'fragment', fragment: 'SpeciesLore', client: true },
    { label: 'inlineNote', path: [], kind: 'fragment' },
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
      note: {
        type: 'String',
        modifiers: 'String',
        keyRaw: 'note',
        nullable: true,
        visible: true,
        defer: { label: 'inlineNote', path: [], kind: 'fragment' },
      },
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

function createPatchQueue(): {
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

describe('targeted per-label @defer occurrence retry (FLM-187)', () => {
  it('clears #attempted on retryFragmentDeferred, refetches only the target fragment, and preserves sibling label errors', async () => {
    const requests: TransportRequest[] = [];
    let evoAttempts = 0;
    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.query.includes('_n0:') && request.query.includes('_n1:')) {
        evoAttempts += 1;
        return {
          data: {
            _n0: { __typename: 'Species', id: 1 },
            _n1: { __typename: 'Species', id: 1 },
          },
          errors: [
            { message: 'evo temporarily down', path: ['_n0'] },
            { message: 'lore unavailable', path: ['_n1'] },
          ],
        };
      }
      if (request.operationName.startsWith('SpeciesEvo_Refetch_Query')) {
        evoAttempts += 1;
        return {
          data: { species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' } },
        };
      }
      if (request.operationName.startsWith('SpeciesLore_Refetch_Query')) {
        return {
          data: { species: { __typename: 'Species', id: 1 } },
          errors: [{ message: 'lore unavailable' }],
        };
      }
      return { data: {} };
    };

    const client = createClient({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('SpeciesEvo', evoSelection);
    client.cache.registerFragment('SpeciesLore', loreSelection);
    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species',
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id' },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name' },
              },
            },
          },
        },
      },
      data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
      variables: {},
    });

    const ref = { parent: 'Species:1', variables: {} };
    await client.fetchFragmentDeferred(clientDualPanel, ref);

    expect(client.fragmentDeferredState(clientDualPanel, ref)).toEqual({
      deferred: { evo: 'failed', lore: 'failed', inlineNote: 'ready' },
      hasNext: false,
      errors: [
        { message: 'evo temporarily down', path: ['_n0'] },
        { message: 'lore unavailable', path: ['_n1'] },
      ],
    });
    expect(client.canRetryFragmentDeferred(clientDualPanel, ref, 'evo')).toBe(true);
    expect(client.canRetryFragmentDeferred(clientDualPanel, ref, 'lore')).toBe(true);
    expect(client.canRetryFragmentDeferred(clientDualPanel, ref, 'inlineNote')).toBe(false);

    const beforeRetryCount = requests.length;
    await client.retryFragmentDeferred(clientDualPanel, ref, 'inlineNote');
    expect(requests).toHaveLength(beforeRetryCount);

    await client.retryFragmentDeferred(clientDualPanel, ref, 'evo');
    expect(requests.slice(beforeRetryCount).map((r) => r.operationName)).toEqual([
      'SpeciesEvo_Refetch_Query_Missing_Query',
    ]);
    expect(client.fragmentDeferredState(clientDualPanel, ref)).toEqual({
      deferred: { evo: 'ready', lore: 'failed', inlineNote: 'ready' },
      hasNext: false,
      errors: [{ message: 'lore unavailable', path: ['_n1'] }],
    });
    expect(
      client.readFragment(
        {
          name: 'SpeciesEvo',
          kind: 'fragment',
          hash: 'evo-read',
          raw: '',
          rootType: 'Species',
          stripVariables: [],
          pluginData: {},
          selection: evoSelection,
        },
        ref,
      ).data,
    ).toEqual({ evolution_label: 'Ivysaur' });

    client.dispose();
  });

  it('retries one failed streaming occurrence without affecting sibling occurrences and restores failed state on AbortSignal', async () => {
    const queue = createPatchQueue();
    const requests: TransportRequest[] = [];
    const retryGate: { release: (() => void) | null } = { release: null };
    let resolveStarted: (() => void) | null = null;
    let resolveLateTransportDone: (() => void) | null = null;
    const firstRetryStarted = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const lateTransportDone = new Promise<void>((resolve) => {
      resolveLateTransportDone = resolve;
    });
    let retryAttempt = 0;

    const streamPanel: Artifact<'fragment'> = {
      name: 'StreamPanel',
      kind: 'fragment',
      hash: 'stream-panel-hash',
      raw: 'fragment StreamPanel on Species { id name ...SpeciesEvo @defer(label: "evo") }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      deferred: [{ label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo' }],
      clientDeferredArtifacts: { SpeciesEvo: evoCompanion },
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
        fragments: {
          SpeciesEvo: {
            arguments: {},
            defer: { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo' },
          },
        },
      },
    };

    const dualQuery: Artifact<
      'query',
      { first?: Record<string, unknown> | null; second?: Record<string, unknown> | null }
    > = {
      name: 'DualSpeciesStream',
      kind: 'query',
      hash: 'dual-species-stream-hash',
      raw: 'query DualSpeciesStream { first: species(id: 1) { ...StreamPanel } second: species(id: 2) { ...StreamPanel } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      deferred: [
        {
          label: 'evo',
          path: ['first'],
          kind: 'fragment',
          fragment: 'SpeciesEvo',
          ownerFragment: 'StreamPanel',
        },
        {
          label: 'evo',
          path: ['second'],
          kind: 'fragment',
          fragment: 'SpeciesEvo',
          ownerFragment: 'StreamPanel',
        },
      ],
      selection: {
        fields: {
          __typename: TYPENAME,
          first: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: false },
                evolution_label: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'evolution_label',
                  visible: false,
                  defer: {
                    label: 'evo',
                    path: ['first'],
                    kind: 'fragment',
                    fragment: 'SpeciesEvo',
                    ownerFragment: 'StreamPanel',
                  },
                },
              },
              fragments: { StreamPanel: { arguments: {} } },
            },
          },
          second: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:2)',
            nullable: true,
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: false },
                evolution_label: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'evolution_label',
                  visible: false,
                  defer: {
                    label: 'evo',
                    path: ['second'],
                    kind: 'fragment',
                    fragment: 'SpeciesEvo',
                    ownerFragment: 'StreamPanel',
                  },
                },
              },
              fragments: { StreamPanel: { arguments: {} } },
            },
          },
        },
      },
    };

    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.operationName === 'DualSpeciesStream') {
        return {
          data: {
            first: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
            second: { __typename: 'Species', id: 2, name: 'Charmander' },
          },
          hasNext: true,
          patches: queue.patches,
        };
      }
      retryAttempt += 1;
      if (retryAttempt === 1) {
        resolveStarted?.();
        await new Promise<void>((resolve) => {
          retryGate.release = resolve;
        });
        queueMicrotask(() => resolveLateTransportDone?.());
      }
      return {
        data: {
          species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' },
        },
      };
    };

    const client = createClient({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    client.cache.registerFragment('SpeciesEvo', evoSelection);

    const store = client.observe({ artifact: dualQuery });
    const off = store.subscribe(() => undefined);
    const run = store.send();

    queue.push({
      path: ['first'],
      label: 'evo',
      failed: true,
      errors: [{ message: 'first evo failed' }],
      hasNext: true,
    });
    queue.push({
      path: ['second'],
      label: 'evo',
      failed: true,
      errors: [{ message: 'second evo failed' }],
      hasNext: false,
    });
    queue.close();
    const settled = await run;

    const firstFrag = readFragmentRef(settled.data?.first, 'StreamPanel');
    const secondFrag = readFragmentRef(settled.data?.second, 'StreamPanel');

    expect(client.fragmentDeferredState(streamPanel, firstFrag)).toEqual({
      deferred: { evo: 'failed' },
      hasNext: false,
      errors: [{ message: 'first evo failed', path: ['first'] }],
    });
    expect(client.fragmentDeferredState(streamPanel, secondFrag)).toEqual({
      deferred: { evo: 'failed' },
      hasNext: false,
      errors: [{ message: 'second evo failed', path: ['second'] }],
    });

    const abortController = new AbortController();
    const abortedRetry = client.retryFragmentDeferred(streamPanel, firstFrag, 'evo', {
      signal: abortController.signal,
    });
    expect(client.fragmentDeferredState(streamPanel, firstFrag).deferred).toEqual({
      evo: 'pending',
    });
    expect(client.fragmentDeferredState(streamPanel, secondFrag)).toEqual({
      deferred: { evo: 'failed' },
      hasNext: false,
      errors: [{ message: 'second evo failed', path: ['second'] }],
    });

    await firstRetryStarted;
    abortController.abort();
    await abortedRetry;
    expect(client.fragmentDeferredState(streamPanel, firstFrag)).toEqual({
      deferred: { evo: 'failed' },
      hasNext: false,
      errors: [{ message: 'first evo failed', path: ['first'] }],
    });
    retryGate.release?.();
    await lateTransportDone;
    expect(client.cache.storage.resolve('Species:1', 'evolution_label').found).toBe(false);

    await client.retryFragmentDeferred(streamPanel, firstFrag, 'evo');
    expect(client.fragmentDeferredState(streamPanel, firstFrag)).toEqual({
      deferred: { evo: 'ready' },
      hasNext: false,
      errors: null,
    });
    expect(client.fragmentDeferredState(streamPanel, secondFrag)).toEqual({
      deferred: { evo: 'failed' },
      hasNext: false,
      errors: [{ message: 'second evo failed', path: ['second'] }],
    });
    expect(requests.filter((r) => r.operationName === 'DualSpeciesStream')).toHaveLength(1);

    off();
    client.dispose();
  });

  it('retries a failed query-owned @defer label without refetching parent query and rejects inline, @stream, and unkeyed embedded targets', async () => {
    const requests: TransportRequest[] = [];
    let evoAttempts = 0;

    const queryArtifact: Artifact<'query', Record<string, unknown>> = {
      name: 'SpeciesWithMixedDefer',
      kind: 'query',
      hash: 'mixed-defer-query-hash',
      raw: 'query SpeciesWithMixedDefer { species { id ...SpeciesEvo @defer(label: "evo") ...SpeciesLore @defer(label: "lore") ... @defer(label: "inline") { nickname } meta { ...EmbeddedFrag @defer(label: "embedded") } tags @stream(label: "tags", initialCount: 0) } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      deferred: [
        { label: 'evo', path: ['species'], kind: 'fragment', fragment: 'SpeciesEvo', client: true },
        {
          label: 'lore',
          path: ['species'],
          kind: 'fragment',
          fragment: 'SpeciesLore',
          client: true,
        },
        { label: 'inline', path: ['species'], kind: 'fragment' },
        {
          label: 'embedded',
          path: ['species', 'meta'],
          kind: 'fragment',
          fragment: 'EmbeddedFrag',
        },
        { label: 'tags', path: ['species', 'tags'], kind: 'list', initialCount: 0 },
      ],
      clientDeferredArtifacts: {
        SpeciesEvo: evoCompanion,
        SpeciesLore: loreCompanion,
        EmbeddedFrag: makeCompanion('EmbeddedFrag', 'summary', 'embedded-refetch-hash'),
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
                          fragment: 'EmbeddedFrag',
                        },
                      },
                    },
                    fragments: {
                      EmbeddedFrag: {
                        arguments: {},
                        defer: {
                          label: 'embedded',
                          path: ['species', 'meta'],
                          kind: 'fragment',
                          fragment: 'EmbeddedFrag',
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
                  defer: {
                    label: 'tags',
                    path: ['species', 'tags'],
                    kind: 'list',
                    initialCount: 0,
                  },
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
                    client: true,
                  },
                },
                SpeciesLore: {
                  arguments: {},
                  defer: {
                    label: 'lore',
                    path: ['species'],
                    kind: 'fragment',
                    fragment: 'SpeciesLore',
                    client: true,
                  },
                },
              },
            },
          },
        },
      },
    };

    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.operationName === 'SpeciesWithMixedDefer') {
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              meta: { __typename: 'SpeciesMeta' },
              tags: [],
            },
          },
        };
      }
      if (request.query.includes('_n0:') && request.query.includes('_n1:')) {
        evoAttempts += 1;
        return {
          data: {
            _n0: { __typename: 'Species', id: 1 },
            _n1: { __typename: 'Species', id: 1 },
          },
          errors: [
            { message: 'evo failed initially', path: ['_n0'] },
            { message: 'lore failed initially', path: ['_n1'] },
          ],
        };
      }
      if (request.operationName.startsWith('SpeciesEvo_Refetch_Query')) {
        evoAttempts += 1;
        return {
          data: { species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' } },
        };
      }
      return { data: {} };
    };

    const client = createClient({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      throwOnError: false,
    });
    client.cache.registerFragment('SpeciesEvo', evoSelection);
    client.cache.registerFragment('SpeciesLore', loreSelection);

    const store = client.observe({ artifact: queryArtifact });
    const off = store.subscribe(() => undefined);
    await store.send();

    expect(store.state.hasNext).toBe(false);
    expect(store.state.deferred['evo']).toBe('pending');
    expect(store.state.deferred['lore']).toBe('pending');

    expect(client.canRetryQueryDeferred(queryArtifact, {}, 'evo')).toBe(true);
    expect(client.canRetryQueryDeferred(queryArtifact, {}, 'lore')).toBe(true);
    expect(client.canRetryQueryDeferred(queryArtifact, {}, 'inline')).toBe(false);
    expect(client.canRetryQueryDeferred(queryArtifact, {}, 'embedded')).toBe(false);
    expect(client.canRetryQueryDeferred(queryArtifact, {}, 'tags')).toBe(false);

    const beforeNoOpCount = requests.length;
    await client.retryQueryDeferred(store, queryArtifact, {}, 'inline');
    await client.retryQueryDeferred(store, queryArtifact, {}, 'embedded');
    await client.retryQueryDeferred(store, queryArtifact, {}, 'tags');
    expect(requests).toHaveLength(beforeNoOpCount);

    await client.retryQueryDeferred(store, queryArtifact, {}, 'evo');
    expect(requests.filter((r) => r.operationName === 'SpeciesWithMixedDefer')).toHaveLength(1);
    expect(store.state.deferred['evo']).toBe('ready');
    expect(store.state.deferred['lore']).toBe('failed');
    expect(store.state.hasNext).toBe(false);
    expect(store.state.errors).toEqual([{ message: 'lore failed initially', path: ['_n1'] }]);

    off();
    client.dispose();
  });

  it('refetches cached nullable failures with force, preserves stripped variables on query retry, and keeps sibling deferredOccurrence identity', async () => {
    const requests: TransportRequest[] = [];
    const localizedCompanion: Artifact<'query'> = {
      name: 'LocalizedBio_Refetch_Query',
      kind: 'query',
      hash: 'localized-bio-retry-hash',
      raw: 'query LocalizedBio_Refetch_Query($id: Int!, $locale: String = "en") { species(id: $id) { __typename id bio(locale: $locale) } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      refetchTarget: {
        field: 'species',
        keyField: 'id',
        argName: 'id',
        argType: 'Int!',
        targetType: 'Species',
        inlineFragment: false,
      },
      input: {
        fields: { id: 'Int!', locale: 'String' },
        types: {},
        defaults: { locale: 'en' },
        runtimeScalars: {},
      },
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
                bio: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'bio(locale:$locale)',
                  nullable: true,
                  visible: true,
                },
              },
            },
          },
        },
      },
    };

    const localizedQuery: Artifact<'query', { species?: Record<string, unknown> | null }> = {
      name: 'LocalizedSpeciesPage',
      kind: 'query',
      hash: 'localized-species-page-hash',
      raw: 'query LocalizedSpeciesPage($id: Int!) { species(id: $id) { __typename id name } }',
      rootType: 'Query',
      stripVariables: ['locale'],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      input: {
        fields: { id: 'Int!', locale: 'String' },
        types: {},
        defaults: { locale: 'en' },
        runtimeScalars: {},
      },
      deferred: [
        {
          label: 'bio',
          path: ['species'],
          kind: 'fragment',
          fragment: 'LocalizedBio',
          client: true,
        },
      ],
      clientDeferredArtifacts: { LocalizedBio: localizedCompanion },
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
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
              fragments: {
                LocalizedBio: {
                  arguments: { locale: { kind: 'Variable', name: 'locale' } },
                  defer: {
                    label: 'bio',
                    path: ['species'],
                    kind: 'fragment',
                    fragment: 'LocalizedBio',
                    client: true,
                  },
                },
                SiblingPanel: { arguments: {} },
              },
            },
          },
        },
      },
    };

    let bioCalls = 0;
    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.operationName === 'LocalizedSpeciesPage') {
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Bulbizarre' } },
        };
      }
      bioCalls += 1;
      if (bioCalls === 1) {
        return {
          data: { species: { __typename: 'Species', id: 1, bio: null } },
          errors: [{ message: 'bio failed with null' }],
        };
      }
      return {
        data: { species: { __typename: 'Species', id: 1, bio: 'Graine' } },
      };
    };

    const client = createClient({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      throwOnError: false,
    });
    const store = client.observe({
      artifact: localizedQuery,
      variables: { id: 1, locale: 'fr' },
    });
    const off = store.subscribe(() => undefined);
    await store.send({ variables: { id: 1, locale: 'fr' } });

    const beforeOccurrence = readFragmentRef(
      store.state.data?.species,
      'SiblingPanel',
    ).deferredOccurrence;
    expect(beforeOccurrence).toBeDefined();
    expect(store.state.deferred['bio']).toBe('pending');
    expect(store.state.hasNext).toBe(false);
    expect(client.canRetryQueryDeferred(localizedQuery, { id: 1, locale: 'fr' }, 'bio')).toBe(true);

    await client.retryQueryDeferred(store, localizedQuery, { id: 1, locale: 'fr' }, 'bio');

    expect(bioCalls).toBe(2);
    expect(requests.at(-1)?.variables).toEqual({ id: 1, locale: 'fr' });
    expect(client.cache.storage.resolve('Species:1', 'bio(locale:"fr")').value).toBe('Graine');
    expect(store.state.deferred['bio']).toBe('ready');
    expect(store.state.errors).toBeNull();
    expect(readFragmentRef(store.state.data?.species, 'SiblingPanel').deferredOccurrence).toEqual(
      beforeOccurrence,
    );

    off();
    client.dispose();
  });
});
