/**
 * Per-occurrence deferred tracking (FLM-130 Part 2 / FLM-164):
 *
 * - Warm cache missing deferred fields triggers a refetch (`fetchPartial: true`).
 * - Two occurrences of the same entity at different paths track independent outcomes: when
 *   occurrence 1 fails and occurrence 2 succeeds, the normalized sibling write marks cached fields
 *   `ready` while occurrence 1 still exposes its failure on `errors`.
 * - Early failure without cached fields reports `'failed'` and `hasNext: false`.
 * - Cancellation (`AbortError`) clears in-flight `'pending'` without marking `'failed'`.
 * - Pending occurrences survive SSR via `serializePendingDeferred` / `hydratePendingDeferred`.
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
} from '@flamme-graphql/runtime';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const FLAVOR_SPEC = {
  label: 'flavor',
  path: [] as readonly string[],
  kind: 'fragment' as const,
};

const panelSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
    name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
    flavor_text: {
      type: 'String',
      modifiers: 'String',
      keyRaw: 'flavor_text',
      nullable: true,
      visible: true,
      defer: FLAVOR_SPEC,
    },
  },
};

const panelArtifact: Artifact<
  'fragment',
  { id: number; name: string; flavor_text?: string | null }
> = {
  name: 'SpeciesPanel',
  kind: 'fragment',
  hash: 'panel-hash',
  raw: 'fragment SpeciesPanel on Species { id name ... @defer(label: "flavor") { flavor_text } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  partial: false,
  deferred: [FLAVOR_SPEC],
  selection: panelSelection,
};

const singleQueryArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
  name: 'SingleSpeciesPage',
  kind: 'query',
  hash: 'single-page-hash',
  raw: 'query SingleSpeciesPage { species { ...SpeciesPanel } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  partial: false,
  deferred: [{ label: 'flavor', path: ['species'], kind: 'fragment' }],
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
            id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
            name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: false },
            flavor_text: {
              type: 'String',
              modifiers: 'String',
              keyRaw: 'flavor_text',
              nullable: true,
              visible: false,
              defer: { label: 'flavor', path: ['species'], kind: 'fragment' },
            },
          },
          fragments: { SpeciesPanel: { arguments: {} } },
        },
      },
    },
  },
};

const dualQueryArtifact: Artifact<
  'query',
  { first?: Record<string, unknown> | null; second?: Record<string, unknown> | null }
> = {
  name: 'DualSpeciesPage',
  kind: 'query',
  hash: 'dual-page-hash',
  raw: 'query DualSpeciesPage { first: species(id: 1) { ...SpeciesPanel } second: species(id: 1) { ...SpeciesPanel } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'NetworkOnly',
  partial: false,
  deferred: [
    { label: 'flavor', path: ['first'], kind: 'fragment' },
    { label: 'flavor', path: ['second'], kind: 'fragment' },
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
            flavor_text: {
              type: 'String',
              modifiers: 'String',
              keyRaw: 'flavor_text',
              nullable: true,
              visible: false,
              defer: { label: 'flavor', path: ['first'], kind: 'fragment' },
            },
          },
          fragments: { SpeciesPanel: { arguments: {} } },
        },
      },
      second: {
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
            flavor_text: {
              type: 'String',
              modifiers: 'String',
              keyRaw: 'flavor_text',
              nullable: true,
              visible: false,
              defer: { label: 'flavor', path: ['second'], kind: 'fragment' },
            },
          },
          fragments: { SpeciesPanel: { arguments: {} } },
        },
      },
    },
  },
};

function createPatchQueue(): {
  readonly patches: AsyncIterable<IncrementalPatch>;
  readonly push: (patch: IncrementalPatch) => void;
  readonly close: () => void;
  readonly fail: (error: unknown) => void;
} {
  const buffered: IncrementalPatch[] = [];
  let waiting: ((value: IteratorResult<IncrementalPatch>) => void) | null = null;
  let rejectWaiting: ((reason: unknown) => void) | null = null;
  let done = false;
  let failure: unknown;
  let hasFailure = false;

  const patches: AsyncIterable<IncrementalPatch> = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (buffered.length > 0) {
            return Promise.resolve({ value: buffered.shift()!, done: false });
          }
          if (hasFailure) {
            return Promise.reject(failure);
          }
          if (done) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise<IteratorResult<IncrementalPatch>>((resolve, reject) => {
            waiting = resolve;
            rejectWaiting = reject;
          });
        },
      };
    },
  };

  return {
    patches,
    push(patch) {
      if (waiting !== null) {
        const resolve = waiting;
        waiting = null;
        rejectWaiting = null;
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
        rejectWaiting = null;
        resolve({ value: undefined, done: true });
      }
    },
    fail(error) {
      hasFailure = true;
      failure = error;
      if (rejectWaiting !== null) {
        const reject = rejectWaiting;
        waiting = null;
        rejectWaiting = null;
        reject(error);
      }
    },
  };
}

function propOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function panelRefOf(node: unknown): FragmentReference {
  const marker = propOf(node, fragmentKey);
  const entry = propOf(marker, 'SpeciesPanel');
  if (!isFragmentRef(entry)) {
    throw new Error('Expected SpeciesPanel fragment reference');
  }
  return entry;
}

describe('per-occurrence deferred tracking', () => {
  it('fetches from network when warm cache lacks deferred fields under CacheOrNetwork', async () => {
    let networkCalls = 0;
    const transport: TransportFn = async () => {
      networkCalls += 1;
      const queue = createPatchQueue();
      queue.push({
        path: ['species'],
        label: 'flavor',
        data: { flavor_text: 'A strange seed was planted on its back at birth.' },
        hasNext: false,
      });
      queue.close();
      return {
        data: {
          species: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        },
        hasNext: true,
        patches: queue.patches,
      };
    };

    const client = createClient({ fetch: transport });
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

    const result = await client.query(singleQueryArtifact, { policy: 'CacheOrNetwork' });
    expect(networkCalls).toBe(1);
    const ref = panelRefOf(result.data?.species);
    expect(client.readFragment(panelArtifact, ref).data?.flavor_text).toBe(
      'A strange seed was planted on its back at birth.',
    );
    expect(client.fragmentDeferredState(panelArtifact, ref)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: null,
    });
    client.dispose();
  });

  it('tracks sibling occurrences of the same entity independently across failure and normalized write', async () => {
    const queue = createPatchQueue();
    const transport: TransportFn = async () => ({
      data: {
        first: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        second: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      hasNext: true,
      patches: queue.patches,
    });

    const client = createClient({ fetch: transport });
    let resolveInitial!: (refs: { first: FragmentReference; second: FragmentReference }) => void;
    const initialReady = new Promise<{ first: FragmentReference; second: FragmentReference }>(
      (resolve) => {
        resolveInitial = resolve;
      },
    );
    const pending = client.query(dualQueryArtifact, {
      onFirstPayload(initial) {
        resolveInitial({
          first: panelRefOf(propOf(initial.data, 'first')),
          second: panelRefOf(propOf(initial.data, 'second')),
        });
      },
    });

    const { first: firstRef, second: secondRef } = await initialReady;
    expect(firstRef.parent).toBe('Species:1');
    expect(secondRef.parent).toBe('Species:1');
    expect(firstRef.deferredOccurrence?.path).toEqual(['first']);
    expect(secondRef.deferredOccurrence?.path).toEqual(['second']);

    expect(client.fragmentDeferredState(panelArtifact, firstRef).deferred).toEqual({
      flavor: 'pending',
    });
    expect(client.fragmentDeferredState(panelArtifact, secondRef).deferred).toEqual({
      flavor: 'pending',
    });

    const firstFailed = new Promise<void>((resolve) => {
      const stop = client.subscribeFragmentDeferred(panelArtifact, firstRef, (snap) => {
        if (snap.deferred['flavor'] === 'failed') {
          stop();
          resolve();
        }
      });
    });
    queue.push({
      path: ['first'],
      label: 'flavor',
      failed: true,
      errors: [{ message: 'first occurrence failed', path: ['first', 'flavor_text'] }],
      hasNext: true,
    });
    await firstFailed;

    expect(client.fragmentDeferredState(panelArtifact, firstRef)).toEqual({
      deferred: { flavor: 'failed' },
      hasNext: false,
      errors: [{ message: 'first occurrence failed', path: ['first', 'flavor_text'] }],
    });
    expect(client.fragmentDeferredState(panelArtifact, secondRef)).toEqual({
      deferred: { flavor: 'pending' },
      hasNext: true,
      errors: null,
    });

    queue.push({
      path: ['second'],
      label: 'flavor',
      data: { flavor_text: 'Sibling delivered!' },
      hasNext: false,
    });
    queue.close();
    await pending;

    expect(client.fragmentDeferredState(panelArtifact, firstRef)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: [{ message: 'first occurrence failed', path: ['first', 'flavor_text'] }],
    });
    expect(client.fragmentDeferredState(panelArtifact, secondRef)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: null,
    });
    client.dispose();
  });

  it('resets pending without marking failed on AbortError cancellation', async () => {
    const queue = createPatchQueue();
    const transport: TransportFn = async () => ({
      data: {
        species: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      hasNext: true,
      patches: queue.patches,
    });

    const client = createClient({ fetch: transport });
    const controller = new AbortController();
    let resolveInitial!: (ref: FragmentReference) => void;
    const initialReady = new Promise<FragmentReference>((resolve) => {
      resolveInitial = resolve;
    });
    const pending = client.query(singleQueryArtifact, {
      policy: 'NetworkOnly',
      signal: controller.signal,
      onFirstPayload(initial) {
        resolveInitial(panelRefOf(propOf(initial.data, 'species')));
      },
    });

    const ref = await initialReady;
    expect(client.fragmentDeferredState(panelArtifact, ref).deferred).toEqual({
      flavor: 'pending',
    });

    controller.abort();
    queue.push({
      path: ['species'],
      label: 'flavor',
      data: { flavor_text: 'late' },
      hasNext: false,
    });
    queue.close();
    await pending.catch(() => undefined);

    expect(client.fragmentDeferredState(panelArtifact, ref)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: null,
    });
    client.dispose();
  });

  it('preserves SSR-pending deferred occurrences across serializePendingDeferred / hydratePendingDeferred', async () => {
    const queue = createPatchQueue();
    const transport: TransportFn = async () => ({
      data: {
        species: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      hasNext: true,
      patches: queue.patches,
    });

    const serverClient = createClient({ fetch: transport });
    const controller = new AbortController();
    let resolveInitial!: () => void;
    const initialReady = new Promise<void>((resolve) => {
      resolveInitial = resolve;
    });
    const pending = serverClient.query(singleQueryArtifact, {
      policy: 'NetworkOnly',
      signal: controller.signal,
      onFirstPayload() {
        resolveInitial();
      },
    });
    await initialReady;

    const cacheSnapshot = serverClient.serialize();
    const pendingDeferred = serverClient.serializePendingDeferred();
    expect(pendingDeferred).toEqual([
      { recordId: 'Species:1', label: 'flavor', path: ['species'] },
    ]);

    controller.abort();
    queue.close();
    await pending.catch(() => undefined);
    serverClient.dispose();

    const browserClient = createClient({
      fetch: async () => ({ data: {} }),
    });
    browserClient.hydrate(cacheSnapshot);
    browserClient.hydratePendingDeferred(pendingDeferred);

    const ref: FragmentReference = { parent: 'Species:1', variables: {} };
    expect(browserClient.fragmentDeferredState(panelArtifact, ref)).toEqual({
      deferred: { flavor: 'pending' },
      hasNext: true,
      errors: null,
    });
    browserClient.cache.clearData();
    expect(browserClient.fragmentDeferredState(panelArtifact, ref)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: null,
    });
    browserClient.hydratePendingDeferred([]);
    browserClient.dispose();
  });

  it('marks undelivered targets failed on early EOF, respects @defer(if: false), and runs fetchFragmentDeferred', async () => {
    const eofQueue = createPatchQueue();
    let companionMode: 'ok' | 'errors' | 'throw' = 'ok';
    let companionCalls = 0;

    const evoCompanion: Artifact<'query'> = {
      name: 'EvoRefetch',
      kind: 'query',
      hash: 'evo-refetch',
      raw: 'query EvoRefetch($id: Int!) { species(id: $id) { __typename id evo_note } }',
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
                evo_note: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'evo_note',
                  visible: true,
                },
              },
            },
          },
        },
      },
    };

    const evoFragment: Artifact<'fragment', { evo_note?: string | null }> = {
      name: 'EvoChild',
      kind: 'fragment',
      hash: 'evo-child',
      raw: 'fragment EvoChild on Species { evo_note }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      refetchArtifact: evoCompanion,
      ...(evoCompanion.refetchTarget === undefined
        ? {}
        : { refetchTarget: evoCompanion.refetchTarget }),
      selection: {
        fields: {
          __typename: TYPENAME,
          evo_note: { type: 'String', modifiers: 'String', keyRaw: 'evo_note', visible: true },
        },
      },
    };

    const conditionalAndClientPanel: Artifact<'fragment'> = {
      name: 'ClientConditionalPanel',
      kind: 'fragment',
      hash: 'client-cond-panel',
      raw: 'fragment ClientConditionalPanel on Species { id }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      deferred: [
        {
          label: 'skipped',
          path: [],
          kind: 'fragment',
          if: { kind: 'BooleanValue', value: false },
        },
        { label: 'evo', path: [], kind: 'fragment', fragment: 'EvoChild', client: true },
      ],
      clientDeferredArtifacts: { EvoChild: evoCompanion },
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
        },
      },
    };

    const transport: TransportFn = async (request) => {
      if (request.operationName === 'SingleSpeciesPage') {
        eofQueue.close();
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
          hasNext: true,
          patches: eofQueue.patches,
        };
      }
      companionCalls += 1;
      if (companionMode === 'throw') {
        throw new Error('companion transport down');
      }
      if (companionMode === 'errors') {
        return {
          data: { species: null },
          errors: [{ message: 'evo graphql failure' }],
        };
      }
      return {
        data: { species: { __typename: 'Species', id: 1, evo_note: 'Evolves at 16' } },
      };
    };

    const client = createClient({ fetch: transport });
    client.cache.registerFragment('EvoChild', evoFragment.selection);

    const eofResult = await client.query(singleQueryArtifact, { policy: 'NetworkOnly' });
    const eofRef = panelRefOf(eofResult.data?.species);
    expect(client.fragmentDeferredState(panelArtifact, eofRef).deferred).toEqual({
      flavor: 'failed',
    });

    const plainRef: FragmentReference = { parent: 'Species:1', variables: {} };
    expect(client.fragmentDeferredState(conditionalAndClientPanel, null).deferred).toEqual({});

    const stop = client.subscribeFragmentDeferred(conditionalAndClientPanel, plainRef, () => {});
    stop();
    stop();

    companionMode = 'throw';
    await client.fetchFragmentDeferred(conditionalAndClientPanel, plainRef);
    expect(client.fragmentDeferredState(conditionalAndClientPanel, plainRef).deferred).toEqual({
      skipped: 'ready',
      evo: 'failed',
    });

    companionMode = 'errors';
    client.cache.clearData();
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
              },
            },
          },
        },
      },
      data: { species: { __typename: 'Species', id: 1 } },
      variables: {},
    });
    await client.fetchFragmentDeferred(conditionalAndClientPanel, plainRef);
    expect(
      client.fragmentDeferredState(conditionalAndClientPanel, plainRef).errors?.[0]?.message,
    ).toBe('evo graphql failure');

    companionMode = 'ok';
    client.cache.clearData();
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
              },
            },
          },
        },
      },
      data: { species: { __typename: 'Species', id: 1 } },
      variables: {},
    });
    await client.fetchFragmentDeferred(conditionalAndClientPanel, plainRef);
    expect(client.readFragment(evoFragment, plainRef).data?.evo_note).toBe('Evolves at 16');
    expect(client.fragmentDeferredState(conditionalAndClientPanel, plainRef)).toEqual({
      deferred: { skipped: 'ready', evo: 'ready' },
      hasNext: false,
      errors: null,
    });
    const callsBeforeWarm = companionCalls;
    await client.fetchFragmentDeferred(conditionalAndClientPanel, plainRef);
    expect(companionCalls).toBe(callsBeforeWarm);
    client.dispose();
  });

  it('keeps distinct fragments sharing a source label isolated on the same record and path, and preserves paths across SSR hydration', async () => {
    const panelA: Artifact<'fragment', { id: number; flavor_text?: string | null }> = {
      name: 'PanelA',
      kind: 'fragment',
      hash: 'panel-a',
      raw: 'fragment PanelA on Species { id ... @defer(label: "details") { flavor_text } }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      deferred: [{ label: 'details', path: [], kind: 'fragment' }],
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          flavor_text: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'flavor_text',
            nullable: true,
            visible: true,
            defer: { label: 'details', path: [], kind: 'fragment' },
          },
        },
      },
    };

    const panelB: Artifact<'fragment', { id: number; nickname?: string | null }> = {
      name: 'PanelB',
      kind: 'fragment',
      hash: 'panel-b',
      raw: 'fragment PanelB on Species { id ... @defer(label: "details") { nickname } }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      deferred: [{ label: 'details', path: [], kind: 'fragment' }],
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          nickname: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'nickname',
            nullable: true,
            visible: true,
            defer: { label: 'details', path: [], kind: 'fragment' },
          },
        },
      },
    };

    const collidingQuery: Artifact<'query', { species?: Record<string, unknown> | null }> = {
      name: 'CollidingPanels',
      kind: 'query',
      hash: 'colliding-panels',
      raw: 'query CollidingPanels { species { ...PanelA ...PanelB } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      deferred: [
        { label: 'details', path: ['species'], kind: 'fragment', ownerFragment: 'PanelA' },
        {
          label: 'details_2',
          sourceLabel: 'details',
          path: ['species'],
          kind: 'fragment',
          ownerFragment: 'PanelB',
        },
      ],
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
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
                flavor_text: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'flavor_text',
                  nullable: true,
                  visible: false,
                  defer: {
                    label: 'details',
                    path: ['species'],
                    kind: 'fragment',
                    ownerFragment: 'PanelA',
                  },
                },
                nickname: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'nickname',
                  nullable: true,
                  visible: false,
                  defer: {
                    label: 'details_2',
                    sourceLabel: 'details',
                    path: ['species'],
                    kind: 'fragment',
                    ownerFragment: 'PanelB',
                  },
                },
              },
              fragments: {
                PanelA: { arguments: {} },
                PanelB: { arguments: {} },
              },
            },
          },
        },
      },
    };

    const queue = createPatchQueue();
    const client = createClient({
      fetch: async () => ({
        data: { species: { __typename: 'Species', id: 1 } },
        hasNext: true,
        patches: queue.patches,
      }),
    });

    let resolveInitial!: (refs: { a: FragmentReference; b: FragmentReference }) => void;
    const initialReady = new Promise<{ a: FragmentReference; b: FragmentReference }>((resolve) => {
      resolveInitial = resolve;
    });
    const pending = client.query(collidingQuery, {
      onFirstPayload(initial) {
        const sp = propOf(initial.data, 'species');
        const marker = propOf(sp, fragmentKey);
        const a = propOf(marker, 'PanelA');
        const b = propOf(marker, 'PanelB');
        if (!isFragmentRef(a) || !isFragmentRef(b)) {
          throw new Error('Expected PanelA and PanelB references');
        }
        resolveInitial({ a, b });
      },
    });

    const { a, b } = await initialReady;
    queue.push({
      path: ['species'],
      label: 'details',
      failed: true,
      errors: [{ message: 'PanelA failed', path: ['species', 'flavor_text'] }],
      hasNext: true,
    });
    queue.push({
      path: ['species'],
      label: 'details_2',
      data: { nickname: 'Bulby' },
      hasNext: false,
    });
    queue.close();
    await pending;

    expect(client.fragmentDeferredState(panelA, a)).toEqual({
      deferred: { details: 'failed' },
      hasNext: false,
      errors: [{ message: 'PanelA failed', path: ['species', 'flavor_text'] }],
    });
    expect(client.fragmentDeferredState(panelB, b)).toEqual({
      deferred: { details: 'ready' },
      hasNext: false,
      errors: null,
    });
    client.dispose();

    const browser = createClient({ fetch: async () => ({ data: {} }) });
    browser.cache.write({
      selection: {
        fields: {
          first: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id' },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name' },
              },
            },
          },
          second: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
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
      data: {
        first: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        second: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      variables: {},
    });
    browser.hydratePendingDeferred([{ recordId: 'Species:1', label: 'flavor', path: ['first'] }]);
    const hydratedRead = browser.readQuery(dualQueryArtifact, {});
    const hydratedFirst = panelRefOf(hydratedRead.data?.first);
    const hydratedSecond = panelRefOf(hydratedRead.data?.second);
    expect(hydratedFirst.deferredOccurrence?.path).toEqual(['first']);
    expect(hydratedSecond.deferredOccurrence?.path).toEqual(['second']);
    expect(browser.fragmentDeferredState(panelArtifact, hydratedFirst).deferred).toEqual({
      flavor: 'pending',
    });
    expect(browser.fragmentDeferredState(panelArtifact, hydratedSecond).deferred).toEqual({
      flavor: 'ready',
    });

    const failingCompanion: Artifact<'query'> = {
      name: 'SpeciesPanel_flavor_client',
      kind: 'query',
      hash: 'species-panel-flavor-client',
      raw: 'query SpeciesPanel_flavor_client($id: Int!) { species(id: $id) { __typename id flavor_text } }',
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
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:$id)',
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                flavor_text: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'flavor_text',
                  nullable: true,
                  visible: true,
                },
              },
            },
          },
        },
      },
    };
    const clientPanelArtifact: Artifact<'fragment'> = {
      ...panelArtifact,
      deferred: [{ label: 'flavor', path: [], kind: 'fragment', client: true, fragment: 'Flavor' }],
      clientDeferredArtifacts: { Flavor: failingCompanion },
    };
    const failingBrowser = createClient({
      fetch: async () => ({
        data: null,
        errors: [{ message: 'companion failed' }],
      }),
    });
    failingBrowser.cache.write({
      selection: {
        fields: {
          first: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id' },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name' },
              },
            },
          },
          second: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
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
      data: {
        first: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        second: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      variables: {},
    });
    failingBrowser.hydratePendingDeferred([
      { recordId: 'Species:1', label: 'flavor', ownerFragment: 'SpeciesPanel', path: ['first'] },
    ]);
    const hydratedFailRead = failingBrowser.readQuery(dualQueryArtifact, {});
    const failRefFirst = panelRefOf(hydratedFailRead.data?.first);
    const failRefSecond = panelRefOf(hydratedFailRead.data?.second);
    expect(
      failingBrowser.fragmentDeferredState(clientPanelArtifact, failRefFirst).deferred,
    ).toEqual({
      flavor: 'pending',
    });
    await failingBrowser.fetchFragmentDeferred(clientPanelArtifact, failRefFirst);
    expect(failingBrowser.fragmentDeferredState(clientPanelArtifact, failRefFirst)).toEqual({
      deferred: { flavor: 'failed' },
      hasNext: false,
      errors: [{ message: 'companion failed' }],
    });
    expect(failingBrowser.fragmentDeferredState(clientPanelArtifact, failRefSecond)).toEqual({
      deferred: { flavor: 'pending' },
      hasNext: true,
      errors: null,
    });
    failingBrowser.dispose();
    browser.dispose();
  });

  it('evicts partially settled occurrences from cancelled streams past MAX_SETTLED_REQUESTS', async () => {
    const dualLabelPanel: Artifact<'fragment'> = {
      ...panelArtifact,
      name: 'DualLabelPanel',
      deferred: [
        { label: 'flavor', path: [], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
        { label: 'extra', path: [], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
      ],
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
          flavor_text: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'flavor_text',
            nullable: true,
            visible: true,
            defer: { label: 'flavor', path: [], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
          },
          extra_text: {
            type: 'String',
            modifiers: 'String',
            keyRaw: 'extra_text',
            nullable: true,
            visible: true,
            defer: { label: 'extra', path: [], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
          },
        },
      },
    };
    const dualLabelQuery: Artifact<'query'> = {
      name: 'DualLabelQuery',
      kind: 'query',
      hash: 'dual-label-query',
      raw: 'query DualLabelQuery($id: Int!) { species(id: $id) { ...DualLabelPanel } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      deferred: [
        { label: 'flavor', path: ['species'], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
        { label: 'extra', path: ['species'], kind: 'fragment', ownerFragment: 'DualLabelPanel' },
      ],
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:$id)',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: false },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: false },
                flavor_text: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'flavor_text',
                  nullable: true,
                  visible: false,
                  defer: {
                    label: 'flavor',
                    path: ['species'],
                    kind: 'fragment',
                    ownerFragment: 'DualLabelPanel',
                  },
                },
                extra_text: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'extra_text',
                  nullable: true,
                  visible: false,
                  defer: {
                    label: 'extra',
                    path: ['species'],
                    kind: 'fragment',
                    ownerFragment: 'DualLabelPanel',
                  },
                },
              },
              fragments: { DualLabelPanel: { arguments: {} } },
            },
          },
        },
      },
    };

    const queues: ReturnType<typeof createPatchQueue>[] = [];
    const client = createClient({
      fetch: async ({ variables }) => {
        const id = typeof variables?.['id'] === 'number' ? variables['id'] : 1;
        const queue = createPatchQueue();
        queues.push(queue);
        return {
          data: { species: { __typename: 'Species', id, name: `Species-${String(id)}` } },
          hasNext: true,
          patches: queue.patches,
        };
      },
    });

    const refs: FragmentReference[] = [];
    const runOne = async (index: number): Promise<void> => {
      const controller = new AbortController();
      let resolveInitial!: (ref: FragmentReference) => void;
      const initialReady = new Promise<FragmentReference>((resolve) => {
        resolveInitial = resolve;
      });
      const pending = client.query(dualLabelQuery, {
        variables: { id: index },
        signal: controller.signal,
        onFirstPayload(initial) {
          const sp = propOf(initial.data, 'species');
          const marker = propOf(sp, fragmentKey);
          const ref = propOf(marker, 'DualLabelPanel');
          if (!isFragmentRef(ref)) {
            throw new Error('Expected DualLabelPanel ref');
          }
          resolveInitial(ref);
        },
      });
      const ref = await initialReady;
      refs.push(ref);
      const queue = queues.at(-1)!;
      queue.push({
        path: ['species'],
        label: 'flavor',
        failed: true,
        errors: [{ message: `failed-${String(index)}` }],
        hasNext: true,
      });
      await Promise.resolve();
      await Promise.resolve();
      controller.abort();
      queue.push({
        path: ['species'],
        label: 'extra',
        data: { extra_text: 'after-abort' },
        hasNext: false,
      });
      queue.close();
      await pending.catch(() => {});
    };
    await Array.from({ length: 35 }, (_, i) => i + 1).reduce(
      (chain, index) => chain.then(() => runOne(index)),
      Promise.resolve(),
    );

    expect(client.fragmentDeferredState(dualLabelPanel, refs[0])).toEqual({
      deferred: { flavor: 'ready', extra: 'ready' },
      hasNext: false,
      errors: null,
    });
    expect(client.fragmentDeferredState(dualLabelPanel, refs[34])).toEqual({
      deferred: { flavor: 'failed', extra: 'ready' },
      hasNext: false,
      errors: [{ message: 'failed-35', path: ['species'] }],
    });
    client.dispose();
  });

  it('keeps retained references from an earlier request isolated from a later request at the same path', async () => {
    const queues: ReturnType<typeof createPatchQueue>[] = [];
    const client = createClient({
      fetch: async () => {
        const queue = createPatchQueue();
        queues.push(queue);
        return {
          data: { species: { __typename: 'Species', id: 1, name: 'Bulbasaur' } },
          hasNext: true,
          patches: queue.patches,
        };
      },
    });

    let resolveRefA!: (ref: FragmentReference) => void;
    const refAReady = new Promise<FragmentReference>((resolve) => {
      resolveRefA = resolve;
    });
    const reqA = client.query(singleQueryArtifact, {
      policy: 'NetworkOnly',
      onFirstPayload(initial) {
        resolveRefA(panelRefOf(propOf(initial.data, 'species')));
      },
    });
    const refA = await refAReady;
    queues[0]!.push({
      path: ['species'],
      label: 'flavor',
      data: { flavor_text: 'Seed Pokemon' },
      hasNext: false,
    });
    queues[0]!.close();
    await reqA;

    let resolveRefB!: (ref: FragmentReference) => void;
    const refBReady = new Promise<FragmentReference>((resolve) => {
      resolveRefB = resolve;
    });
    const reqB = client.query(singleQueryArtifact, {
      policy: 'NetworkOnly',
      onFirstPayload(initial) {
        resolveRefB(panelRefOf(propOf(initial.data, 'species')));
      },
    });
    const refB = await refBReady;
    queues[1]!.push({
      path: ['species'],
      label: 'flavor',
      failed: true,
      errors: [{ message: 'request B failed', path: ['species', 'flavor_text'] }],
      hasNext: false,
    });
    queues[1]!.close();
    await reqB;

    expect(refA.deferredOccurrence?.requestId).not.toBe(refB.deferredOccurrence?.requestId);
    expect(client.fragmentDeferredState(panelArtifact, refA)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: null,
    });
    expect(client.fragmentDeferredState(panelArtifact, refB)).toEqual({
      deferred: { flavor: 'ready' },
      hasNext: false,
      errors: [{ message: 'request B failed', path: ['species', 'flavor_text'] }],
    });
    client.dispose();
  });

  it('settles overlapping companion fetches for distinct parent occurrences at the same path', async () => {
    const companion: Artifact<'query'> = {
      name: 'OverlapFlavorCompanion',
      kind: 'query',
      hash: 'overlap-flavor-companion',
      raw: 'query OverlapFlavorCompanion($id: Int!) { species(id: $id) { __typename id flavor_text } }',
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
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:$id)',
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
                flavor_text: {
                  type: 'String',
                  modifiers: 'String',
                  keyRaw: 'flavor_text',
                  nullable: true,
                  visible: true,
                },
              },
            },
          },
        },
      },
    };
    const overlapPanel: Artifact<'fragment'> = {
      ...panelArtifact,
      deferred: [{ label: 'flavor', path: [], kind: 'fragment', client: true, fragment: 'Flavor' }],
      clientDeferredArtifacts: { Flavor: companion },
    };

    const resolvers: Array<() => void> = [];
    const client = createClient({
      fetch: async () =>
        new Promise((resolve) => {
          resolvers.push(() => {
            resolve({ data: null, errors: [{ message: 'companion failed' }] });
          });
        }),
    });
    client.cache.write({
      selection: {
        fields: {
          species: {
            type: 'Species',
            modifiers: 'Species',
            keyRaw: 'species(id:1)',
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

    const refA: FragmentReference = {
      parent: 'Species:1',
      variables: {},
      deferredOccurrence: { requestId: 10, path: ['species'] },
    };
    const refB: FragmentReference = {
      parent: 'Species:1',
      variables: {},
      deferredOccurrence: { requestId: 11, path: ['species'] },
    };

    const fetchA = client.fetchFragmentDeferred(overlapPanel, refA);
    const fetchB = client.fetchFragmentDeferred(overlapPanel, refB);
    await Promise.resolve();
    await Promise.resolve();
    for (const release of resolvers) {
      release();
    }
    await Promise.all([fetchA, fetchB]);

    expect(client.fragmentDeferredState(overlapPanel, refA)).toEqual({
      deferred: { flavor: 'failed' },
      hasNext: false,
      errors: [{ message: 'companion failed' }],
    });
    expect(client.fragmentDeferredState(overlapPanel, refB)).toEqual({
      deferred: { flavor: 'failed' },
      hasNext: false,
      errors: [{ message: 'companion failed' }],
    });
    client.dispose();
  });
});
