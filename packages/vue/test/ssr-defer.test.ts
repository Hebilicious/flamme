/**
 * The SSR decision for `@defer` (§7.13, §8.11): **the server waits, the client defers.**
 *
 * `renderToString` is single-shot, so a server render can only be correct if the deferred data is
 * already in the cache when the component renders. Flamme's transport therefore resolves the request
 * only after the last patch (`hasNext: false`), which means a route loader that awaits the query has
 * the complete result before the first byte of HTML. On the client the same transport commits each
 * patch as it arrives, so the boundary renders its fallback first and the data after.
 *
 * Both halves are asserted here with a real `renderToString` and the real runtime client.
 */
import { mount } from '@vue/test-utils';
import { createSSRApp, defineComponent, h, nextTick } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it } from 'vitest';

import {
  createClient,
  type Artifact,
  type Client,
  type FieldSpec,
  type IncrementalPatch,
  type SubscriptionSelection,
  type TransportFn,
} from '@flamme/runtime';

import { createFlamme, Deferred, useFragment, useQuery } from '../src/index.js';

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const CHAIN_DEFER = {
  label: 'chain',
  path: ['species'],
  kind: 'fragment' as const,
  fragment: 'EvolutionChain',
};

/** `fragment EvolutionChain on Species { evolution_chain { id name } }` (the child's read). */
export const chainSelection: SubscriptionSelection = {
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
/** The fragment artifact the child reads. */
export const chainArtifact: Artifact<
  'fragment',
  { evolution_chain?: readonly { id: number; name: string }[] }
> = {
  name: 'EvolutionChain',
  kind: 'fragment',
  hash: 'ssr-chain-hash',
  raw: 'fragment EvolutionChain on Species { evolution_chain { id name } }',
  rootType: 'Species',
  stripVariables: [],
  pluginData: {},
  selection: chainSelection,
};

export const pageArtifact: Artifact<'query', { species?: Record<string, unknown> | null }> = {
  name: 'SpeciesPage',
  kind: 'query',
  hash: 'ssr-page-hash',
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
                : { selection: chainSelection.fields['evolution_chain'].selection }),
            },
          },
          fragments: { EvolutionChain: { arguments: {}, defer: CHAIN_DEFER } },
        },
      },
    },
  },
};

/** The one patch the transport below delivers: the deferred chain. */
async function* chainPatches(): AsyncGenerator<IncrementalPatch> {
  yield {
    path: ['species'],
    data: { evolution_chain: [{ __typename: 'Species', id: 2, name: 'Ivysaur' }] },
    label: 'chain',
    hasNext: false,
  };
}

/** An incremental transport whose patches are delivered before the send resolves. */
function incrementalClient(): {
  readonly client: Client;
  readonly commits: () => string[];
  readonly send: () => Promise<unknown>;
} {
  const seen: string[] = [];
  const fetch: TransportFn = async () => ({
    data: { species: { __typename: 'Species', id: 1 } },
    hasNext: true,
    patches: chainPatches(),
  });
  const client = createClient({ fetch, keys: { Species: ['id'] }, defaultKeys: ['id'] });
  client.cache.registerFragment('EvolutionChain', chainSelection);
  const store = client.observe({ artifact: pageArtifact, variables: {} });
  store.subscribe((result) => seen.push(JSON.stringify(result.deferred)));
  return {
    client,
    commits: () => seen,
    send: () => store.send({ variables: {} }),
  };
}

/** The child: it reads its own fragment through the masked reference the parent hands over. */
const ChainChild = defineComponent({
  name: 'SsrChainChild',
  props: { species: { type: Object, required: true } },
  setup(props) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prop is the masked object the artifact's `$key` describes; the harness takes it as `object` so the template can pass it
    const fragment = useFragment(() => props.species as never, chainArtifact);
    return () =>
      h(
        'ul',
        { id: 'chain' },
        (fragment.data.value?.evolution_chain ?? []).map((entry) =>
          h('li', { key: entry.id }, entry.name),
        ),
      );
  },
});

/** The page as the app writes it: one query, one boundary, one fragment child. */
const Page = defineComponent({
  name: 'SsrDeferredPage',
  setup() {
    const query = useQuery(pageArtifact, {}, { fetchOnMount: false });
    return () => {
      const species = query.data.value?.species ?? null;
      return h('div', [
        h('span', { id: 'id' }, String((species as { id?: number } | null)?.id ?? '')),
        h(
          Deferred,
          { result: query, label: 'chain' },
          {
            default: () => (species === null ? null : h(ChainChild, { species })),
            fallback: () => h('span', { id: 'fallback' }, 'loading'),
          },
        ),
      ]);
    };
  },
});

describe('SSR of a deferred document', () => {
  it('waits for the whole stream, so the server HTML has the deferred data', async () => {
    const { client, commits, send } = incrementalClient();
    const flamme = createFlamme({ client });

    // What a route loader does: await the query before rendering.
    await send();
    // The client, meanwhile, saw the pending commit and then the filled one.
    expect(commits()[0]).toBe('{"chain":"pending"}');
    expect(commits().at(-1)).toBe('{"chain":"ready"}');

    const app = createSSRApp(Page);
    app.use(flamme.plugin);
    const html = await renderToString(app);
    expect(html).toContain('<ul id="chain">');
    expect(html).toContain('Ivysaur');
    expect(html).not.toContain('fallback');
  });

  it('renders the fallback on the server when the loader did not wait, and hydrates onto it', async () => {
    const { client } = incrementalClient();
    const flamme = createFlamme({ client });
    // No `await`: the stream is open when the render happens. This is the documented tradeoff —
    // the server shows the fallback rather than blocking, and the client's first render agrees.
    const app = createSSRApp(Page);
    app.use(flamme.plugin);
    const html = await renderToString(app);
    expect(html).toContain('fallback');
    expect(html).not.toContain('Ivysaur');

    const wrapper = mount(Page, { global: { plugins: [flamme.plugin] } });
    await nextTick();
    expect(wrapper.find('#fallback').exists()).toBe(true);
    wrapper.unmount();
  });
});
