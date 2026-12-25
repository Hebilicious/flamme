/**
 * Pure Vue 3.6 Vapor (`createVaporApp`, zero VDOM, zero `vaporInteropPlugin`) verification of
 * `useDeferred` targeted per-label retry (FLM-187).
 */
import { createVaporApp, defineVaporComponent, nextTick, renderEffect, template } from 'vue';
import { describe, expect, it } from 'vitest';

import {
  type Artifact,
  type FieldSpec,
  type IncrementalPatch,
  type SubscriptionSelection,
  type TransportFn,
  type TransportRequest,
} from '@flamme-graphql/runtime';

import { createFlamme, useDeferred, useFragment, useQuery } from '../src/index.js';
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

const evoCompanion = makeCompanion('SpeciesEvo', 'evolution_label', 'vapor-retry-evo-refetch');
const loreCompanion = makeCompanion('SpeciesLore', 'lore_text', 'vapor-retry-lore-refetch');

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

describe('pure Vue 3.6 Vapor useDeferred targeted retry (FLM-187)', () => {
  it('retries keyed @defer targets in pure Vapor and reports canRetry: false for non-refetchable targets', async () => {
    const requests: TransportRequest[] = [];
    const queue = createPatchQueue();
    let evoRetryCalls = 0;

    const mixedQuery: Artifact<'query', Record<string, unknown>> = {
      name: 'VaporMixedDefer',
      kind: 'query',
      hash: 'vapor-mixed-defer-hash',
      raw: 'query VaporMixedDefer { species { id ...SpeciesEvo @defer(label: "evo") ... @defer(label: "inline") { nickname } meta { ...EmbeddedMeta @defer(label: "embedded") } tags @stream(label: "tags", initialCount: 0) } }',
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
        EmbeddedMeta: makeCompanion('EmbeddedMeta', 'summary', 'vapor-embedded-refetch-hash'),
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
      if (request.operationName === 'VaporMixedDefer') {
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
      evoRetryCalls += 1;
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

    const rootTemplate = template(
      '<div><span class="evo-status"></span><span class="flags"></span><button class="retry-btn">Retry</button></div>',
    );
    let inlineBoundary: ReturnType<typeof useDeferred> | undefined;
    let embeddedBoundary: ReturnType<typeof useDeferred> | undefined;
    let streamBoundary: ReturnType<typeof useDeferred> | undefined;
    let plainBoundary: ReturnType<typeof useDeferred> | undefined;
    let evoBoundary: ReturnType<typeof useDeferred> | undefined;

    const VaporPage = defineVaporComponent({
      name: 'VaporDeferRetryPage',
      setup() {
        const query = useQuery(mixedQuery);
        evoBoundary = useDeferred(query, 'evo');
        inlineBoundary = useDeferred(query, 'inline');
        embeddedBoundary = useDeferred(query, 'embedded');
        streamBoundary = useDeferred(query, 'tags');
        plainBoundary = useDeferred({ deferred: { evo: 'failed' }, hasNext: false }, 'evo');

        const root = rootTemplate();
        if (!(root instanceof HTMLElement)) {
          throw new Error('Expected HTMLElement from Vapor template');
        }
        const statusEl = root.querySelector('.evo-status')!;
        const flagsEl = root.querySelector('.flags')!;
        const button = root.querySelector<HTMLButtonElement>('.retry-btn')!;
        button.addEventListener('click', () => {
          void evoBoundary?.retry();
        });

        renderEffect(() => {
          statusEl.textContent = `${evoBoundary?.status.value}:${String(evoBoundary?.canRetry.value)}`;
          flagsEl.textContent = [
            `inline=${String(inlineBoundary?.canRetry.value)}`,
            `embedded=${String(embeddedBoundary?.canRetry.value)}`,
            `stream=${String(streamBoundary?.canRetry.value)}`,
            `plain=${String(plainBoundary?.canRetry.value)}`,
          ].join(',');
        });
        return root;
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createVaporApp(VaporPage);
    app.use(flamme.plugin);
    app.mount(host);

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

    await waitFor(() => host.querySelector('.evo-status')?.textContent === 'pending:true');
    expect(host.querySelector('.flags')?.textContent).toBe(
      'inline=false,embedded=false,stream=false,plain=false',
    );
    expect(inlineBoundary?.failed.value).toBe(true);
    expect(embeddedBoundary?.failed.value).toBe(true);
    expect(streamBoundary?.failed.value).toBe(true);
    expect(plainBoundary?.failed.value).toBe(true);

    const requestCountBeforeNoOp = requests.length;
    await inlineBoundary?.retry();
    await embeddedBoundary?.retry();
    await streamBoundary?.retry();
    await plainBoundary?.retry();
    expect(requests).toHaveLength(requestCountBeforeNoOp);

    host.querySelector<HTMLButtonElement>('.retry-btn')!.click();
    await waitFor(() => host.querySelector('.evo-status')?.textContent === 'ready:false');
    await nextTick();

    expect(evoRetryCalls).toBe(1);
    expect(requests.filter((r) => r.operationName === 'VaporMixedDefer')).toHaveLength(1);
    expect(inlineBoundary?.failed.value).toBe(true);
    expect(inlineBoundary?.canRetry.value).toBe(false);

    app.unmount();
    host.remove();
    flamme.dispose();
  });

  it('retries a fragment-owned @defer occurrence in pure Vapor while preserving sibling label errors', async () => {
    const dualPanel: Artifact<
      'fragment',
      { id: number; name: string },
      unknown,
      Record<string, unknown>
    > = {
      name: 'VaporDualPanel',
      kind: 'fragment',
      hash: 'vapor-dual-panel-hash',
      raw: 'fragment VaporDualPanel on Species { id name }',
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
            defer: {
              label: 'evo',
              path: [],
              kind: 'fragment',
              fragment: 'SpeciesEvo',
              client: true,
            },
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

    const requests: TransportRequest[] = [];
    const transport: TransportFn = async (request) => {
      requests.push(request);
      if (request.query.includes('_n0:') && request.query.includes('_n1:')) {
        return {
          data: {
            _n0: { __typename: 'Species', id: 1 },
            _n1: { __typename: 'Species', id: 1 },
          },
          errors: [
            { message: 'evo failed', path: ['_n0'] },
            { message: 'lore failed', path: ['_n1'] },
          ],
        };
      }
      return {
        data: { species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' } },
      };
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

    const parentRef = {
      ' $fragments': {
        VaporDualPanel: { parent: 'Species:1', variables: {} },
      },
    };

    const tpl = template(
      '<div><span class="state"></span><span class="errs"></span><button class="retry">Retry</button></div>',
    );
    const VaporFragmentHost = defineVaporComponent({
      name: 'VaporFragmentHost',
      setup() {
        const panel = useFragment(() => parentRef, dualPanel);
        const evo = useDeferred(panel, 'evo');
        const lore = useDeferred(panel, 'lore');
        const root = tpl();
        if (!(root instanceof HTMLElement)) {
          throw new Error('Expected HTMLElement from Vapor template');
        }
        const stateEl = root.querySelector('.state')!;
        const errsEl = root.querySelector('.errs')!;
        root.querySelector<HTMLButtonElement>('.retry')!.addEventListener('click', () => {
          void evo.retry();
        });
        renderEffect(() => {
          stateEl.textContent = `evo=${evo.status.value}:${String(evo.canRetry.value)},lore=${lore.status.value}:${String(lore.canRetry.value)}`;
          errsEl.textContent = panel.errors.value?.map((e) => e.message).join('|') ?? '';
        });
        return root;
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createVaporApp(VaporFragmentHost);
    app.use(flamme.plugin);
    app.mount(host);

    await waitFor(
      () => host.querySelector('.state')?.textContent === 'evo=failed:true,lore=failed:true',
    );
    expect(host.querySelector('.errs')?.textContent).toBe('evo failed|lore failed');

    host.querySelector<HTMLButtonElement>('.retry')!.click();
    await waitFor(
      () => host.querySelector('.state')?.textContent === 'evo=ready:false,lore=failed:true',
    );
    expect(host.querySelector('.errs')?.textContent).toBe('lore failed');
    expect(requests).toHaveLength(2);

    app.unmount();
    host.remove();
    flamme.dispose();
  });
});
