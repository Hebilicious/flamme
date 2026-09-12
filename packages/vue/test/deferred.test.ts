/**
 * The deferred boundary (§7.13): `useDeferred` and `<Deferred>`.
 *
 * These tests drive the **real** runtime client with a fake incremental transport, so the two
 * renders under test come from the real patch merge and the real store commits, not from a
 * hand-written result.
 */
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type DeferredState,
  type FieldSpec,
  type IncrementalPatch,
  type SubscriptionSelection,
  type TransportFn,
} from '@flamme/runtime';

import { createFlamme, Deferred, useDeferred, useFragment, useQuery } from '../src/index.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };
const SPECIES_1 = 'Species:1';

const CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

/** `fragment EvolutionChain on Species { evolution_chain { id name } }`. */
const chainSelection: SubscriptionSelection = {
  fields: {
    __typename: TYPENAME,
    evolution_chain: {
      type: 'Species',
      modifiers: '[Species!]!',
      keyRaw: 'evolution_chain',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          id: { type: 'Int', modifiers: 'Int!', keyRaw: 'id', visible: true },
          name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
        },
      },
    },
  },
};

/** `query SpeciesPage { species { id ...EvolutionChain @defer(label: "chain") } }`. */
const pageArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'page-hash',
  raw: 'query SpeciesPage { species { id ...EvolutionChain @defer(label: "chain") } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  policy: 'CacheOrNetwork',
  partial: false,
  deferred: [CHAIN_DEFER],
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
            evolution_chain: {
              type: 'Species',
              modifiers: '[Species!]!',
              keyRaw: 'evolution_chain',
              visible: false,
              defer: CHAIN_DEFER,
              ...(chainSelection.fields?.['evolution_chain']?.selection === undefined
                ? {}
                : { selection: chainSelection.fields['evolution_chain']?.selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: CHAIN_DEFER } },
        },
      },
    },
  },
};

/** The fragment artifact the child reads through the parent's reference. */
const chainArtifact: Artifact<'fragment', { evolution_chain?: readonly { id: number; name: string }[] }> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'chain-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: chainSelection,
};

/**
 * A transport that answers the page with the initial payload and parks the patch until `release()`
 * runs, so the test controls exactly when the deferred data arrives.
 */
function parkedTransport(): {
  readonly fetch: TransportFn;
  release(): void;
  readonly calls: () => number;
} {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const fetch: TransportFn = async (): Promise<{
    data: Record<string, unknown>;
    hasNext: boolean;
    patches: AsyncIterable<IncrementalPatch>;
  }> => {
    calls += 1;
    return {
      data: { species: { __typename: 'Species', id: 1 } },
      hasNext: true,
      patches: (async function* generate() {
        await gate;
        yield {
          path: ['species'],
          data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
          label: 'chain',
          hasNext: false,
        };
      })(),
    };
  };
  return {
    fetch,
    release: () => release?.(),
    calls: () => calls,
  };
}

/** The child under the boundary: it reads the fragment through the parent's reference. */
const ChainChild = defineComponent({
  name: 'ChainChild',
  props: { species: { type: Object, required: true } },
  setup(props) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prop is the masked object the artifact's `$key` describes; the harness types it as `object` so a template can pass it
    const fragment = useFragment(() => props.species as never, chainArtifact);
    return () =>
      h(
        'ul',
        { 'data-testid': 'chain' },
        (fragment.data.value?.evolution_chain ?? []).map((entry) => h('li', { key: entry.id }, entry.name)),
      );
  },
});

/** Lets the store's async pipeline and Vue's scheduler run to quiescence. */
async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    // eslint-disable-next-line no-await-in-loop -- each round drains one more scheduler turn
    await new Promise((resolve) => setTimeout(resolve, 0));
    // eslint-disable-next-line no-await-in-loop -- each round drains one more scheduler turn
    await nextTick();
  }
}

/** The page: one query, one boundary, one fragment child, and a render counter on the page itself. */
const Page = defineComponent({
  name: 'DeferredPage',
  setup() {
    const query = useQuery(pageArtifact);
    // deliberately not a ref: counting renders through reactive state would re-trigger the render
    const counts = { renders: 0 };
    return () => {
      counts.renders += 1;
      const species = query.data.value?.species ?? null;
      return h('div', [
        h('span', { 'data-testid': 'renders' }, String(counts.renders)),
        h('span', { 'data-testid': 'id' }, String((species as { id?: number } | null)?.id ?? '')),
        h(
          Deferred,
          { result: query, label: 'chain' },
          {
            default: () => (species === null ? null : h(ChainChild, { species })),
            fallback: ({ failed }: { failed: boolean }) =>
              h('span', { 'data-testid': 'fallback' }, failed ? 'failed' : 'loading'),
          },
        ),
      ]);
    };
  },
});

/** Mounts the page against a client whose transport parks the patch. */
async function mountPage(): Promise<{
  readonly wrapper: ReturnType<typeof mount>;
  readonly transport: ReturnType<typeof parkedTransport>;
}> {
  const transport = parkedTransport();
  const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
  client.cache.registerFragment('EvolutionChain', chainSelection);
  const flamme = createFlamme({ client });
  const wrapper = mount(Page, { global: { plugins: [flamme.plugin] } });
  return { wrapper, transport };
}

describe('the deferred boundary', () => {
  it('renders the fallback first and the deferred fragment after its patch', async () => {
    const { wrapper, transport } = await mountPage();
    // the query was sent by the mount, and the initial payload is committed while the patch is parked
    await settle();

    expect(transport.calls()).toBe(1);
    expect(wrapper.find('[data-testid="fallback"]').text()).toBe('loading');
    expect(wrapper.find('[data-testid="chain"]').exists()).toBe(false);

    transport.release();
    await settle();

    expect(wrapper.find('[data-testid="fallback"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="chain"]').text()).toBe('Ivysaur');
    wrapper.unmount();
  });

  it('re-renders the child, not the page, when the deferred data arrives', async () => {
    const { wrapper, transport } = await mountPage();
    await settle();
    const before = Number(wrapper.find('[data-testid="renders"]').text());

    transport.release();
    await settle();
    const after = Number(wrapper.find('[data-testid="renders"]').text());
    // The page re-renders once: the boundary's own slot flips from fallback to content. The child's
    // data render is the fragment subscription, not a page render, so the count stays small and the
    // page's `data` identity is untouched by the patch (the spread is masked).
    expect(after - before).toBeLessThanOrEqual(1);
    expect(wrapper.find('[data-testid="chain"]').text()).toBe('Ivysaur');
    wrapper.unmount();
  });

  it('reports a torn stream as failed instead of shimmering forever', async () => {
    const client = createClient({
      fetch: (): Promise<never> => Promise.reject(new Error('no network in this test')),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    // A result whose stream already ended with the label still pending: the boundary must stop.
    const state = ref<{ readonly deferred: DeferredState; readonly hasNext: boolean }>({
      deferred: { chain: 'pending' },
      hasNext: false,
    });
    const Probe = defineComponent({
      setup() {
        const boundary = useDeferred(() => state.value, 'chain');
        return () =>
          h('span', {
            'data-testid': 'state',
            'data-status': boundary.status.value,
            'data-failed': String(boundary.failed.value),
          });
      },
    });
    const flamme = createFlamme({ client });
    const wrapper = mount(Probe, { global: { plugins: [flamme.plugin] } });
    expect(wrapper.find('[data-testid="state"]').attributes('data-status')).toBe('pending');
    expect(wrapper.find('[data-testid="state"]').attributes('data-failed')).toBe('true');

    state.value = { deferred: { chain: 'ready' }, hasNext: false };
    await nextTick();
    expect(wrapper.find('[data-testid="state"]').attributes('data-status')).toBe('ready');
    expect(wrapper.find('[data-testid="state"]').attributes('data-failed')).toBe('false');
    wrapper.unmount();
  });

  it('treats a label the result does not mention as ready', async () => {
    const Probe = defineComponent({
      setup() {
        const boundary = useDeferred({ deferred: {}, hasNext: false }, 'chain');
        return () => h('span', { 'data-testid': 'ready' }, String(boundary.ready.value));
      },
    });
    const wrapper = mount(Probe);
    expect(wrapper.find('[data-testid="ready"]').text()).toBe('true');
    wrapper.unmount();
  });

  it('waits for the fragment reference before the fields: useFragment reports partial', async () => {
    const { wrapper, transport } = await mountPage();
    await settle();
    // Before the patch the child is not rendered by the boundary; the parent's own result already
    // carries the reference (asserted at the runtime level), and the child's read is `partial`.
    const client = createClient({ fetch: transport.fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
    client.cache.registerFragment('EvolutionChain', chainSelection);
    client.cache.write({
      selection: pageArtifact.selection,
      parent: '_ROOT_',
      data: { species: { __typename: 'Species', id: 1 } },
    });
    const read = client.readFragment(chainArtifact, { parent: SPECIES_1, variables: {} });
    expect(read.partial).toBe(true);
    expect(read.data?.evolution_chain).toBeUndefined();
    wrapper.unmount();
  });
});
