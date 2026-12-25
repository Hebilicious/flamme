/**
 * Targeted per-label `@defer` occurrence retry in standard Vue (`<Deferred>` and `useDeferred`, FLM-187).
 *
 * Pure Vue 3.6 Vapor (`createVaporApp`) coverage lives in `defer-occurrence-retry.vapor.test.ts`.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';

import {
  type Artifact,
  type FieldSpec,
  type IncrementalPatch,
  type SubscriptionSelection,
  type TransportFn,
  type TransportRequest,
} from '@flamme-graphql/runtime';

import { createFlamme, Deferred, useDeferred, useFragment, useQuery } from '../src/index.js';
import { waitFor } from './helpers.js';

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

const evoCompanion = makeCompanion('SpeciesEvo', 'evolution_label', 'vue-retry-evo-refetch-hash');
const loreCompanion = makeCompanion('SpeciesLore', 'lore_text', 'vue-retry-lore-refetch-hash');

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

const evoChildArtifact: Artifact<
  'fragment',
  { evolution_label: string },
  unknown,
  Record<string, unknown>
> = {
  name: 'SpeciesEvo',
  kind: 'fragment',
  hash: 'vue-retry-evo-child',
  raw: 'fragment SpeciesEvo on Species { evolution_label }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  partial: false,
  refetchArtifact: evoCompanion,
  ...(evoCompanion.refetchTarget === undefined
    ? {}
    : { refetchTarget: evoCompanion.refetchTarget }),
  selection: evoSelection,
};

const dualClientPanel: Artifact<
  'fragment',
  { id: number; name: string },
  unknown,
  Record<string, unknown>
> = {
  name: 'DualClientPanel',
  kind: 'fragment',
  hash: 'vue-dual-client-panel',
  raw: 'fragment DualClientPanel on Species { id name }',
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

describe('useDeferred and <Deferred> targeted per-label retry (FLM-187)', () => {
  it('exposes canRetry and retry() on <Deferred #fallback> for a failed fragment occurrence, recovers to ready, and preserves sibling errors', async () => {
    const requests: TransportRequest[] = [];
    let evoAttempts = 0;
    const retryGate: { release: (() => void) | null } = { release: null };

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
            { message: 'evo initial failure', path: ['_n0'] },
            { message: 'lore sibling failure', path: ['_n1'] },
          ],
        };
      }
      if (request.operationName.startsWith('SpeciesEvo_Refetch_Query')) {
        evoAttempts += 1;
        await new Promise<void>((resolve) => {
          retryGate.release = resolve;
        });
        return {
          data: { species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' } },
        };
      }
      return { data: {} };
    };

    const flamme = createFlamme({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    flamme.client.cache.registerFragment('SpeciesEvo', evoSelection);
    flamme.client.cache.registerFragment('SpeciesLore', loreSelection);
    flamme.client.cache.write({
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

    const EvoChild = defineComponent({
      props: { species: { type: Object, required: true } },
      setup(props) {
        const evo = useFragment(() => props.species, evoChildArtifact);
        return () => h('p', { class: 'evo-ready' }, evo.data.value?.evolution_label ?? '');
      },
    });

    const parentRef = {
      ' $fragments': {
        DualClientPanel: { parent: 'Species:1', variables: {} },
      },
    };

    const Host = defineComponent({
      setup() {
        const panel = useFragment(() => parentRef, dualClientPanel);
        return () =>
          h('div', [
            h(
              'span',
              { class: 'errors' },
              panel.errors.value?.map((e) => e.message).join('|') ?? '',
            ),
            h(
              Deferred,
              { result: panel, label: 'evo' },
              {
                fallback: ({
                  pending,
                  failed,
                  canRetry,
                  retry,
                }: {
                  pending: boolean;
                  failed: boolean;
                  canRetry: boolean;
                  retry: () => Promise<void>;
                }) =>
                  h(
                    'div',
                    {
                      class: 'evo-fallback',
                      'data-pending': String(pending),
                      'data-failed': String(failed),
                      'data-can-retry': String(canRetry),
                    },
                    [
                      canRetry
                        ? h(
                            'button',
                            { class: 'retry-evo', onClick: () => void retry() },
                            'Retry evo',
                          )
                        : h('span', { class: 'loading-evo' }, 'loading'),
                    ],
                  ),
                default: () =>
                  panel.data.value ? h(EvoChild, { species: panel.data.value }) : null,
              },
            ),
            h(
              Deferred,
              { result: panel, label: 'lore' },
              {
                fallback: ({
                  failed,
                  canRetry,
                }: {
                  pending: boolean;
                  failed: boolean;
                  canRetry: boolean;
                  retry: () => Promise<void>;
                }) =>
                  h(
                    'span',
                    {
                      class: 'lore-fallback',
                      'data-failed': String(failed),
                      'data-can-retry': String(canRetry),
                    },
                    failed ? 'lore-failed' : 'lore-loading',
                  ),
                default: () => h('p', { class: 'lore-ready' }, 'lore'),
              },
            ),
          ]);
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await waitFor(() => wrapper.find('.retry-evo').exists());

    expect(wrapper.find('.evo-fallback').attributes('data-failed')).toBe('true');
    expect(wrapper.find('.evo-fallback').attributes('data-can-retry')).toBe('true');
    expect(wrapper.find('.lore-fallback').attributes('data-failed')).toBe('true');
    expect(wrapper.find('.errors').text()).toBe('evo initial failure|lore sibling failure');

    await wrapper.find('.retry-evo').trigger('click');
    await waitFor(() => wrapper.find('.evo-fallback').attributes('data-pending') === 'true');
    expect(wrapper.find('.evo-fallback').attributes('data-failed')).toBe('false');
    expect(wrapper.find('.evo-fallback').attributes('data-can-retry')).toBe('false');
    expect(wrapper.find('.lore-fallback').attributes('data-failed')).toBe('true');

    retryGate.release?.();
    await waitFor(() => wrapper.find('.evo-ready').exists());

    expect(wrapper.find('.evo-ready').text()).toBe('Ivysaur');
    expect(wrapper.find('.lore-fallback').attributes('data-failed')).toBe('true');
    expect(wrapper.find('.errors').text()).toBe('lore sibling failure');
    expect(
      requests.filter((r) => r.operationName.startsWith('SpeciesEvo_Refetch_Query')),
    ).toHaveLength(2);
    expect(
      requests.filter((r) => r.operationName.startsWith('SpeciesLore_Refetch_Query')),
    ).toHaveLength(0);

    wrapper.unmount();
    flamme.dispose();
  });

  it('exposes canRetry: false in <Deferred #fallback> for non-refetchable targets without refetching the parent query', async () => {
    const requests: TransportRequest[] = [];
    const queue = createPatchQueue();

    const mixedQuery: Artifact<'query', Record<string, unknown>> = {
      name: 'StandardMixedDefer',
      kind: 'query',
      hash: 'standard-mixed-defer-hash',
      raw: 'query StandardMixedDefer { species { id ...SpeciesEvo @defer(label: "evo") ... @defer(label: "inline") { nickname } meta { ...EmbeddedMeta @defer(label: "embedded") } tags @stream(label: "tags", initialCount: 0) } }',
      rootType: 'Query',
      stripVariables: [],
      pluginData: {},
      policy: 'NetworkOnly',
      partial: false,
      deferred: [
        { label: 'evo', path: ['species'], kind: 'fragment', fragment: 'SpeciesEvo' },
        { label: 'inline', path: ['species'], kind: 'fragment' },
        {
          label: 'embedded',
          path: ['species', 'meta'],
          kind: 'fragment',
          fragment: 'EmbeddedMeta',
        },
        { label: 'tags', path: ['species', 'tags'], kind: 'list', initialCount: 0 },
      ],
      clientDeferredArtifacts: {
        SpeciesEvo: evoCompanion,
        EmbeddedMeta: makeCompanion('EmbeddedMeta', 'summary', 'standard-embedded-refetch-hash'),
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
      if (request.operationName === 'StandardMixedDefer') {
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              meta: { __typename: 'SpeciesMeta' },
              tags: [],
            },
          },
          hasNext: true,
          patches: queue.patches,
        };
      }
      return {
        data: { species: { __typename: 'Species', id: 1, evolution_label: 'Venusaur' } },
      };
    };

    const flamme = createFlamme({
      fetch: transport,
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    flamme.client.cache.registerFragment('SpeciesEvo', evoSelection);

    let inlineBoundary: ReturnType<typeof useDeferred> | undefined;
    let embeddedBoundary: ReturnType<typeof useDeferred> | undefined;
    let streamBoundary: ReturnType<typeof useDeferred> | undefined;

    const Page = defineComponent({
      setup() {
        const query = useQuery(mixedQuery);
        inlineBoundary = useDeferred(query, 'inline');
        embeddedBoundary = useDeferred(query, 'embedded');
        streamBoundary = useDeferred(query, 'tags');
        return () =>
          h('div', [
            h(
              Deferred,
              { result: query, label: 'evo' },
              {
                fallback: ({
                  canRetry,
                  retry,
                }: {
                  pending: boolean;
                  failed: boolean;
                  canRetry: boolean;
                  retry: () => Promise<void>;
                }) =>
                  h(
                    'button',
                    {
                      class: 'retry-evo',
                      'data-can-retry': String(canRetry),
                      onClick: () => void retry(),
                    },
                    'Retry evo',
                  ),
                default: () => h('p', { class: 'evo-ready' }, 'ready'),
              },
            ),
            h(
              Deferred,
              { result: query, label: 'inline' },
              {
                fallback: ({
                  failed,
                  canRetry,
                }: {
                  pending: boolean;
                  failed: boolean;
                  canRetry: boolean;
                  retry: () => Promise<void>;
                }) =>
                  h('span', {
                    class: 'inline-fallback',
                    'data-failed': String(failed),
                    'data-can-retry': String(canRetry),
                  }),
                default: () => h('p', 'inline-ready'),
              },
            ),
          ]);
      },
    });

    const wrapper = mount(Page, { global: { plugins: [flamme.plugin] } });

    queue.push({
      path: ['species'],
      label: 'evo',
      failed: true,
      errors: [{ message: 'evo stream failed' }],
      hasNext: true,
    });
    queue.push({
      path: ['species'],
      label: 'inline',
      failed: true,
      errors: [{ message: 'inline stream failed' }],
      hasNext: false,
    });
    queue.close();

    await waitFor(() => wrapper.find('.retry-evo').attributes('data-can-retry') === 'true');
    expect(wrapper.find('.inline-fallback').attributes('data-failed')).toBe('true');
    expect(wrapper.find('.inline-fallback').attributes('data-can-retry')).toBe('false');
    expect(embeddedBoundary?.canRetry.value).toBe(false);
    expect(streamBoundary?.canRetry.value).toBe(false);

    const beforeNoOp = requests.length;
    await inlineBoundary?.retry();
    await embeddedBoundary?.retry();
    await streamBoundary?.retry();
    expect(requests).toHaveLength(beforeNoOp);

    await wrapper.find('.retry-evo').trigger('click');
    await waitFor(() => wrapper.find('.evo-ready').exists());
    expect(requests.filter((r) => r.operationName === 'StandardMixedDefer')).toHaveLength(1);
    expect(wrapper.find('.inline-fallback').attributes('data-failed')).toBe('true');

    wrapper.unmount();
    flamme.dispose();
  });
});
