/**
 * `@defer` inside Vue fragments (FLM-130 Part 2 / FLM-164):
 *
 * - `useFragment().deferred` + `<Deferred :result="panel" label="flavor">` shows `#fallback` while
 *   streaming, `#default` once delivered, and `#error` when an occurrence fails without cached data.
 * - Two sibling components rendering the same entity at different paths receive distinct
 *   `deferredOccurrence` identities so a failure on one never bleeds into the other's `errors`.
 * - Under `defer: 'client'`, mounting the parent fragment triggers `fetchFragmentDeferred` even
 *   before `<Deferred>` mounts the deferred child.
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
} from '@flamme-graphql/runtime';

import { createFlamme, Deferred, useFragment, useQuery } from '../src/index.js';
import { waitFor } from './helpers.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const FLAVOR_DEFER = {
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
      defer: FLAVOR_DEFER,
    },
  },
};

const panelArtifact: Artifact<
  'fragment',
  { id: number; name: string; flavor_text?: string | null },
  unknown,
  Record<string, unknown>
> = {
  name: 'SpeciesPanel',
  kind: 'fragment',
  hash: 'vue-panel-hash',
  raw: 'fragment SpeciesPanel on Species { id name ... @defer(label: "flavor") { flavor_text } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  partial: false,
  deferred: [FLAVOR_DEFER],
  selection: panelSelection,
};

const pageArtifact: Artifact<
  'query',
  { first?: Record<string, unknown> | null; second?: Record<string, unknown> | null }
> = {
  name: 'DualSpeciesPage',
  kind: 'query',
  hash: 'vue-dual-page-hash',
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

describe('useFragment + <Deferred> inside fragments', () => {
  it('renders fallback, error, and ready states independently across sibling occurrences', async () => {
    const queue = createPatchQueue();
    const transport: TransportFn = async () => ({
      data: {
        first: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        second: { __typename: 'Species', id: 1, name: 'Bulbasaur' },
      },
      hasNext: true,
      patches: queue.patches,
    });
    const flamme = createFlamme({ fetch: transport });

    const Panel = defineComponent({
      props: {
        slotId: { type: String, required: true },
        species: { type: Object, required: true },
      },
      setup(props) {
        const panel = useFragment(() => props.species, panelArtifact);
        return () =>
          h('section', { 'data-slot': props.slotId }, [
            h('span', { class: 'name' }, panel.data.value?.name ?? ''),
            h('span', { class: 'errs' }, panel.errors.value?.map((e) => e.message).join(',') ?? ''),
            h(
              Deferred,
              { result: panel, label: 'flavor' },
              {
                fallback: ({ failed }: { pending: boolean; failed: boolean }) =>
                  failed
                    ? h('strong', { class: 'failed' }, 'flavor-failed')
                    : h('em', { class: 'fallback' }, 'loading-flavor'),
                default: () => h('p', { class: 'flavor' }, panel.data.value?.flavor_text ?? ''),
              },
            ),
          ]);
      },
    });

    const Page = defineComponent({
      setup() {
        const query = useQuery(pageArtifact);
        return () =>
          h('div', [
            query.data.value?.first
              ? h(Panel, { slotId: 'first', species: query.data.value.first })
              : null,
            query.data.value?.second
              ? h(Panel, { slotId: 'second', species: query.data.value.second })
              : null,
          ]);
      },
    });

    const wrapper = mount(Page, { global: { plugins: [flamme.plugin] } });
    await waitFor(
      () =>
        wrapper.find('[data-slot="first"] .fallback').exists() &&
        wrapper.find('[data-slot="second"] .fallback').exists(),
    );
    expect(wrapper.find('[data-slot="first"] .fallback').text()).toBe('loading-flavor');
    expect(wrapper.find('[data-slot="second"] .fallback').text()).toBe('loading-flavor');

    queue.push({
      path: ['first'],
      label: 'flavor',
      failed: true,
      errors: [{ message: 'first failed' }],
      hasNext: true,
    });
    await waitFor(() => wrapper.find('[data-slot="first"] .failed').exists());
    expect(wrapper.find('[data-slot="first"] .failed').text()).toBe('flavor-failed');
    expect(wrapper.find('[data-slot="first"] .errs').text()).toBe('first failed');
    expect(wrapper.find('[data-slot="second"] .fallback').text()).toBe('loading-flavor');
    expect(wrapper.find('[data-slot="second"] .errs').text()).toBe('');

    queue.push({
      path: ['second'],
      label: 'flavor',
      data: { flavor_text: 'Seed Pokémon' },
      hasNext: false,
    });
    queue.close();
    await waitFor(
      () =>
        wrapper.find('[data-slot="second"] .flavor').exists() &&
        wrapper.find('[data-slot="first"] .flavor').exists(),
    );
    expect(wrapper.find('[data-slot="second"] .flavor').text()).toBe('Seed Pokémon');
    expect(wrapper.find('[data-slot="second"] .errs').text()).toBe('');
    expect(wrapper.find('[data-slot="first"] .flavor').text()).toBe('Seed Pokémon');
    expect(wrapper.find('[data-slot="first"] .errs').text()).toBe('first failed');

    wrapper.unmount();
    flamme.dispose();
  });

  it('starts client-mode deferred fetches when the owning fragment mounts', async () => {
    const evoCompanion: Artifact<'query'> = {
      name: 'SpeciesEvo_Refetch_Query',
      kind: 'query',
      hash: 'evo-refetch-hash',
      raw: 'query SpeciesEvo_Refetch_Query($id: Int!) { species(id: $id) { __typename id evolution_label } }',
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
                evolution_label: {
                  type: 'String',
                  modifiers: 'String!',
                  keyRaw: 'evolution_label',
                  visible: true,
                },
              },
            },
          },
        },
      },
    };

    const evoChild: Artifact<
      'fragment',
      { evolution_label: string },
      unknown,
      Record<string, unknown>
    > = {
      name: 'SpeciesEvo',
      kind: 'fragment',
      hash: 'evo-child-hash',
      raw: 'fragment SpeciesEvo on Species { evolution_label }',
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
          evolution_label: {
            type: 'String',
            modifiers: 'String!',
            keyRaw: 'evolution_label',
            visible: true,
          },
        },
      },
    };

    const clientPanel: Artifact<
      'fragment',
      { id: number; name: string },
      unknown,
      Record<string, unknown>
    > = {
      name: 'ClientPanel',
      kind: 'fragment',
      hash: 'client-panel-hash',
      raw: 'fragment ClientPanel on Species { id name }',
      rootType: 'Species',
      stripVariables: [],
      pluginData: {},
      partial: false,
      deferred: [
        { label: 'evo', path: [], kind: 'fragment', fragment: 'SpeciesEvo', client: true },
      ],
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
            defer: {
              label: 'evo',
              path: [],
              kind: 'fragment',
              fragment: 'SpeciesEvo',
              client: true,
            },
          },
        },
      },
    };

    let companionCalls = 0;
    const transport: TransportFn = async (request) => {
      if (request.operationName.startsWith('SpeciesEvo_Refetch_Query')) {
        companionCalls += 1;
        return {
          data: {
            species: { __typename: 'Species', id: 1, evolution_label: 'Ivysaur' },
          },
        };
      }
      return { data: {} };
    };

    const flamme = createFlamme({ fetch: transport });
    flamme.client.cache.registerFragment('SpeciesEvo', evoChild.selection);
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

    const EvoView = defineComponent({
      props: { species: { type: Object, required: true } },
      setup(props) {
        const evo = useFragment(() => props.species, evoChild);
        return () => h('p', { class: 'evo' }, evo.data.value?.evolution_label ?? '');
      },
    });

    const parentRef = {
      ' $fragments': {
        ClientPanel: { parent: 'Species:1', variables: {} },
      },
    };

    const Host = defineComponent({
      setup() {
        const panel = useFragment(() => parentRef, clientPanel);
        return () =>
          h('div', [
            h('span', { class: 'name' }, panel.data.value?.name ?? ''),
            h(
              Deferred,
              { result: panel, label: 'evo' },
              {
                fallback: () => h('em', { class: 'fallback' }, 'loading-evo'),
                default: () =>
                  panel.data.value ? h(EvoView, { species: panel.data.value }) : null,
              },
            ),
          ]);
      },
    });

    const wrapper = mount(Host, { global: { plugins: [flamme.plugin] } });
    await waitFor(() => wrapper.find('.evo').exists());
    expect(companionCalls).toBe(1);
    expect(wrapper.find('.evo').text()).toBe('Ivysaur');
    wrapper.unmount();
    flamme.dispose();
  });
});
